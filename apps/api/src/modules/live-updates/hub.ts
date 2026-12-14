// ADR-230 v2 — who is listening, per company, and how a change reaches them.
//
//   write request (any replica) ──publish(companyId)──▶ hub ──▶ every open
//   /live/stream of THAT company on every replica
//
// In-process: a Map<companyId, Set<listener>>. A company's changes only ever
// reach that company's set — the isolation is the map key, the same company_id
// the request's own user row carries.
//
// With REDIS_URL: publish goes to the Redis channel `live:<companyId>` and each
// replica delivers what its OWN subscription hears, so a save on replica A
// reaches a browser connected to replica B. The local set is never fed
// directly in this mode (it would deliver twice). The subscriber is a
// DEDICATED connection — a connection in subscribe mode cannot run any other
// command — built the way lib/queue.ts builds BullMQ's. Channels are joined
// when a company's first listener arrives here and left with its last.
//
// Losing Redis loses messages, never correctness: the browser re-reads every
// screen when it reconnects and the 60 s safety refresh covers the rest.

import type { LiveChange } from '@innovic/shared';
import type { FastifyBaseLogger } from 'fastify';
import IORedis, { type RedisOptions } from 'ioredis';
import { LIVE_REDIS_CHANNEL_PREFIX } from './constants';
import { parseLiveMessage } from './schema';

export type LiveListener = (changes: readonly LiveChange[]) => void;
export type HubLog = Pick<FastifyBaseLogger, 'info' | 'warn'>;

/** One listener's hold on a company (see LiveHub.subscribe). */
export interface LiveSubscription {
  /** Settles when the company can be heard; rejects if the bus refused. */
  ready: Promise<void>;
  unsubscribe(): void;
}

/** The cross-replica wire. Redis in production; a fake in tests. */
export interface LiveBus {
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string): Promise<void>;
  unsubscribe(channel: string): Promise<void>;
  onMessage(handler: (channel: string, message: string) => void): void;
  close(): Promise<void>;
}

export const liveChannel = (companyId: string): string =>
  `${LIVE_REDIS_CHANNEL_PREFIX}${companyId}`;

export class LiveHub {
  private readonly listeners = new Map<string, Set<LiveListener>>();
  /** Redis mode: the SUBSCRIBE per company, pending or acknowledged. */
  private readonly joins = new Map<string, Promise<void>>();
  /** Redis mode: the last PUBLISH failed (an outage is logged once). */
  private publishDown = false;
  readonly mode: 'redis' | 'in-process';

  constructor(
    private readonly bus: LiveBus | null,
    private readonly log: HubLog,
  ) {
    this.mode = bus ? 'redis' : 'in-process';
    bus?.onMessage((channel, message) => {
      if (!channel.startsWith(LIVE_REDIS_CHANNEL_PREFIX)) return;
      const changes = parseLiveMessage(message);
      if (!changes) {
        this.log.warn({ channel }, 'live-updates: dropped a malformed bus message');
        return;
      }
      this.deliver(channel.slice(LIVE_REDIS_CHANNEL_PREFIX.length), changes);
    });
  }

  /**
   * Listen to one company. `ready` settles once this replica can actually hear
   * the company: at once in-process, and only after Redis acknowledged the
   * SUBSCRIBE in Redis mode — a stream must not say `ready` before that, or a
   * save in the gap is lost while the browser believes it is live. It rejects
   * when the SUBSCRIBE failed; the next listener for the company tries again.
   */
  subscribe(companyId: string, listener: LiveListener): LiveSubscription {
    let set = this.listeners.get(companyId);
    if (!set) {
      set = new Set();
      this.listeners.set(companyId, set);
    }
    set.add(listener);
    const ready = this.join(companyId);
    return {
      ready,
      unsubscribe: () => {
        const current = this.listeners.get(companyId);
        if (!current?.delete(listener) || current.size > 0) return;
        this.listeners.delete(companyId);
        if (!this.bus) return;
        this.joins.delete(companyId);
        this.bus.unsubscribe(liveChannel(companyId)).catch((err: unknown) => {
          this.log.warn({ err, companyId }, 'live-updates: redis unsubscribe failed');
        });
      },
    };
  }

  /** Announce changes to one company. Fire-and-forget: never throws, never
   *  delays the request that caused it. */
  publish(companyId: string, changes: readonly LiveChange[]): void {
    if (changes.length === 0) return;
    if (!this.bus) {
      this.deliver(companyId, changes);
      return;
    }
    this.bus.publish(liveChannel(companyId), JSON.stringify({ changes })).then(
      () => {
        if (!this.publishDown) return;
        this.publishDown = false;
        this.log.info('live-updates: redis publish working again');
      },
      (err: unknown) => {
        // Redis is down: at least this replica's own listeners hear it. Logged
        // once per outage — every save would otherwise add a line.
        if (!this.publishDown) {
          this.publishDown = true;
          this.log.warn({ err, companyId }, 'live-updates: redis publish failed — local only');
        }
        this.deliver(companyId, changes);
      },
    );
  }

  /** Open listeners — for one company, or all. */
  listenerCount(companyId?: string): number {
    if (companyId !== undefined) return this.listeners.get(companyId)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  async close(): Promise<void> {
    this.listeners.clear();
    this.joins.clear();
    await this.bus?.close();
  }

  /** The company's channel join, shared by every listener that arrives while
   *  it is pending or done. A failed join is forgotten so the next one retries. */
  private join(companyId: string): Promise<void> {
    if (!this.bus) return Promise.resolve();
    const existing = this.joins.get(companyId);
    if (existing) return existing;
    const joined = this.bus.subscribe(liveChannel(companyId));
    this.joins.set(companyId, joined);
    joined.catch(() => {
      if (this.joins.get(companyId) === joined) this.joins.delete(companyId);
    });
    return joined;
  }

  private deliver(companyId: string, changes: readonly LiveChange[]): void {
    const set = this.listeners.get(companyId);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        listener(changes);
      } catch (err) {
        this.log.warn({ err, companyId }, 'live-updates: a stream listener threw');
      }
    }
  }
}

/** Same options as lib/queue.ts: no per-command retry cap, so a command
 *  issued during a reconnect waits for it instead of failing. */
export const LIVE_SUBSCRIBER_REDIS_OPTIONS: RedisOptions = {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
};

/** The publisher must NOT wait: with an offline queue a PUBLISH during an
 *  outage hangs until Redis is back (the queue growing with every save), so
 *  the local-only fallback in LiveHub.publish never runs. Without it the
 *  PUBLISH rejects at once and this replica's own listeners still hear. */
export const LIVE_PUBLISHER_REDIS_OPTIONS: RedisOptions = {
  ...LIVE_SUBSCRIBER_REDIS_OPTIONS,
  enableOfflineQueue: false,
};

/** Two connections: one in subscribe mode, one for PUBLISH. ioredis re-joins
 *  every channel on its own after a reconnect (autoResubscribe). */
export function createRedisBus(url: string, log: HubLog): LiveBus {
  const pub = new IORedis(url, LIVE_PUBLISHER_REDIS_OPTIONS);
  const sub = new IORedis(url, LIVE_SUBSCRIBER_REDIS_OPTIONS);
  // An unhandled 'error' event would crash the process; log the first one of
  // each outage only, ioredis emits one per retry.
  for (const [role, conn] of [
    ['publisher', pub],
    ['subscriber', sub],
  ] as const) {
    let down = false;
    conn.on('error', (err: unknown) => {
      if (down) return;
      down = true;
      log.warn({ err, role }, 'live-updates: redis connection error');
    });
    conn.on('ready', () => {
      if (down) log.info({ role }, 'live-updates: redis connection back');
      down = false;
    });
  }
  return {
    publish: async (channel, message) => {
      await pub.publish(channel, message);
    },
    subscribe: async (channel) => {
      await sub.subscribe(channel);
    },
    unsubscribe: async (channel) => {
      await sub.unsubscribe(channel);
    },
    onMessage: (handler) => {
      sub.on('message', handler);
    },
    close: async () => {
      await Promise.allSettled([pub.quit(), sub.quit()]);
    },
  };
}

/** The hub for this process. Logs once at boot which mode it runs in. */
export function createLiveHub(opts: { redisUrl: string | undefined; log: HubLog }): LiveHub {
  const bus = opts.redisUrl ? createRedisBus(opts.redisUrl, opts.log) : null;
  const hub = new LiveHub(bus, opts.log);
  if (bus) {
    opts.log.info('live-updates: hub fans out through Redis (multi-replica safe)');
  } else {
    opts.log.warn(
      'live-updates: REDIS_URL not set — hub is in-process only; with more than one API replica a browser hears only saves made on its own replica',
    );
  }
  return hub;
}
