// ADR-230 v2 — one open Server-Sent Events stream, start to finish.
//
// Wire format (text/event-stream):
//   event: ready\ndata: {}\n\n          once, when the stream is listening
//   data: {"changes":[…]}\n\n           per published batch
//   : ping\n\n                         every LIVE_PING_INTERVAL_MS after ready (a
//                                      comment; the browser ignores it but its
//                                      watchdog sees bytes, proxies see traffic)
//   event: bye\ndata: {}\n\n            last, when the server shuts down (deploy):
//                                      the browser redials at once, quietly
//
// "ready" is sent only AFTER the hub listener is attached AND the hub confirmed
// it can hear the company (Redis mode: the SUBSCRIBE was acknowledged), so the
// browser's "connected → re-read every screen" can never land before a change
// that the stream would then miss. A SUBSCRIBE that fails ends the stream
// instead — the browser shows "paused" and redials, and the redial asks Redis
// again. Pings start with ready, so a SUBSCRIBE that hangs leaves the line
// silent and the browser's 60 s watchdog redials it.

import type { LiveChange } from '@innovic/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  LIVE_MAX_BUFFERED_BYTES,
  LIVE_MAX_CHANGES_PER_MESSAGE,
  LIVE_MAX_STREAMS_PER_USER,
  LIVE_PING_INTERVAL_MS,
} from './constants';
import type { LiveHub } from './hub';

export type StreamLog = Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;

export const SSE_READY_FRAME = 'event: ready\ndata: {}\n\n';
export const SSE_PING_FRAME = ': ping\n\n';
export const SSE_BYE_FRAME = 'event: bye\ndata: {}\n\n';

/** One or more `data:` frames for a batch, split at the per-message cap. */
export function changeFrames(changes: readonly LiveChange[]): string[] {
  const frames: string[] = [];
  for (let i = 0; i < changes.length; i += LIVE_MAX_CHANGES_PER_MESSAGE) {
    const slice = changes.slice(i, i + LIVE_MAX_CHANGES_PER_MESSAGE);
    frames.push(`data: ${JSON.stringify({ changes: slice })}\n\n`);
  }
  return frames;
}

/** Open streams per user on this replica, plus a way to end them all on shutdown. */
export class StreamRegistry {
  private readonly perUser = new Map<string, number>();
  private readonly closers = new Set<() => void>();

  readonly maxPerUser: number;
  readonly pingIntervalMs: number;

  /** Options exist for tests; production uses the constants. */
  constructor(opts: { maxPerUser?: number; pingIntervalMs?: number } = {}) {
    this.maxPerUser = opts.maxPerUser ?? LIVE_MAX_STREAMS_PER_USER;
    this.pingIntervalMs = opts.pingIntervalMs ?? LIVE_PING_INTERVAL_MS;
  }

  /** Reserve a slot; false when the user is at the cap. */
  tryReserve(userId: string): boolean {
    const n = this.perUser.get(userId) ?? 0;
    if (n >= this.maxPerUser) return false;
    this.perUser.set(userId, n + 1);
    return true;
  }

  release(userId: string): void {
    const n = (this.perUser.get(userId) ?? 0) - 1;
    if (n <= 0) this.perUser.delete(userId);
    else this.perUser.set(userId, n);
  }

  track(close: () => void): () => void {
    this.closers.add(close);
    return () => this.closers.delete(close);
  }

  countFor(userId: string): number {
    return this.perUser.get(userId) ?? 0;
  }

  /** End every open stream (server shutdown), so close() is not held open. */
  closeAll(): void {
    for (const close of [...this.closers]) close();
  }
}

export interface StreamSession {
  req: IncomingMessage;
  res: ServerResponse;
  hub: LiveHub;
  registry: StreamRegistry;
  companyId: string;
  userId: string;
  log: StreamLog;
}

/**
 * Attach a hijacked response to the hub. The headers are already written by
 * the route. The caller has reserved the user's slot; this releases it on
 * close. Never throws; resolves once `ready` is sent or the stream is gone.
 */
export async function runStream(session: StreamSession): Promise<void> {
  const { req, res, hub, registry, companyId, userId, log } = session;
  let closed = false;
  let live = false;
  let ping: ReturnType<typeof setInterval> | undefined = undefined;

  const write = (frame: string): void => {
    if (closed || res.writableEnded || res.destroyed) return;
    res.write(frame);
    // A client that stopped reading: cut it rather than buffer without end.
    if (res.writableLength > LIVE_MAX_BUFFERED_BYTES) {
      log.warn({ userId, buffered: res.writableLength }, 'live-updates: slow stream cut');
      res.destroy();
    }
  };

  // Before `ready` a change is dropped, not queued: the browser re-reads every
  // screen on `ready`, which already includes it.
  const subscription = hub.subscribe(companyId, (changes) => {
    if (!live) return;
    for (const frame of changeFrames(changes)) write(frame);
  });

  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    subscription.unsubscribe();
    untrack();
    registry.release(userId);
  };
  const untrack = registry.track(() => {
    cleanup();
    if (!res.writableEnded && !res.destroyed) res.end(SSE_BYE_FRAME);
  });

  // Either side's 'close' ends the stream: the request's when the socket goes
  // away (tab closed, network lost, proxy cut), the response's when it is ended
  // or destroyed (shutdown, slow-client cut). Both fire on a disconnect
  // (verified on Node 20); cleanup is idempotent.
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', (err: unknown) => {
    log.warn({ err, userId }, 'live-updates: stream write error');
    cleanup();
  });

  // The client may have gone while the async auth hook ran: its 'close' then
  // fired before the listeners above existed and will never fire again, so
  // without this the slot, the hub listener and the Redis channel would leak
  // (ten such aborts = a permanent 429 for the user).
  if (req.destroyed || res.destroyed || res.writableEnded) {
    cleanup();
    return;
  }

  try {
    await subscription.ready;
  } catch (err) {
    log.error({ err, userId, companyId }, 'live-updates: could not listen to the company');
    cleanup();
    res.destroy();
    return;
  }
  if (closed) return;

  live = true;
  write(SSE_READY_FRAME);
  ping = setInterval(() => write(SSE_PING_FRAME), registry.pingIntervalMs);
}
