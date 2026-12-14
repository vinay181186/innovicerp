// ADR-230 v2 — the hub: per-company fan-out, in-process and through a bus
// shared by two "replicas". No Redis, no database.

import type { LiveChange } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';
import { type HubLog, type LiveBus, LiveHub, createRedisBus, liveChannel } from './hub';

// Records the options each connection is built with; never connects.
const redisBuilt = vi.hoisted(() => [] as { options: Record<string, unknown> }[]);
vi.mock('ioredis', () => ({
  default: class {
    constructor(_url: string, options: Record<string, unknown>) {
      redisBuilt.push({ options });
    }
    on(): void {}
  },
}));

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const PO: LiveChange[] = [{ table: 'purchase_orders', id: 'po-1' }];

type SpyLog = HubLog & { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };
const silentLog = (): SpyLog => ({ info: vi.fn(), warn: vi.fn() }) as unknown as SpyLog;

/** One in-memory "Redis": every bus attached to it hears every publish on a
 *  channel that bus subscribed to — like two API replicas on one Redis. */
function fakeRedis() {
  const buses: { channels: Set<string>; handler: ((c: string, m: string) => void) | null }[] = [];
  let failPublish = false;
  // Each SUBSCRIBE waits for the test to acknowledge (or fail) it when held.
  let holdSubscribe = false;
  const pendingSubscribes: { ack: () => void; fail: (err: Error) => void }[] = [];
  return {
    failPublish: (v: boolean) => {
      failPublish = v;
    },
    holdSubscribe: (v: boolean) => {
      holdSubscribe = v;
    },
    pendingSubscribes,
    bus(): LiveBus & { channels: Set<string> } {
      const state = {
        channels: new Set<string>(),
        handler: null as ((c: string, m: string) => void) | null,
      };
      buses.push(state);
      return {
        channels: state.channels,
        publish: async (channel, message) => {
          if (failPublish) throw new Error('redis down');
          for (const b of buses) if (b.channels.has(channel)) b.handler?.(channel, message);
        },
        subscribe: (channel) => {
          if (!holdSubscribe) {
            state.channels.add(channel);
            return Promise.resolve();
          }
          return new Promise<void>((resolve, reject) => {
            pendingSubscribes.push({
              ack: () => {
                state.channels.add(channel);
                resolve();
              },
              fail: reject,
            });
          });
        },
        unsubscribe: async (channel) => {
          state.channels.delete(channel);
        },
        onMessage: (handler) => {
          state.handler = handler;
        },
        close: async () => undefined,
      };
    },
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('LiveHub — in-process', () => {
  it('delivers to every listener of the company, and never to another company', () => {
    const hub = new LiveHub(null, silentLog());
    const a1 = vi.fn();
    const a2 = vi.fn();
    const b1 = vi.fn();
    hub.subscribe(A, a1);
    hub.subscribe(A, a2);
    hub.subscribe(B, b1);

    hub.publish(A, PO);

    expect(a1).toHaveBeenCalledWith(PO);
    expect(a2).toHaveBeenCalledWith(PO);
    expect(b1).not.toHaveBeenCalled();
    expect(hub.mode).toBe('in-process');
  });

  it('stops delivering after unsubscribe and forgets the empty company', () => {
    const hub = new LiveHub(null, silentLog());
    const a1 = vi.fn();
    const sub = hub.subscribe(A, a1);
    sub.unsubscribe();
    sub.unsubscribe(); // twice is harmless
    hub.publish(A, PO);
    expect(a1).not.toHaveBeenCalled();
    expect(hub.listenerCount()).toBe(0);
  });

  it('one listener throwing does not stop the others', () => {
    const log = silentLog();
    const hub = new LiveHub(null, log);
    const ok = vi.fn();
    hub.subscribe(A, () => {
      throw new Error('boom');
    });
    hub.subscribe(A, ok);
    hub.publish(A, PO);
    expect(ok).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it('an empty batch is not published', () => {
    const hub = new LiveHub(null, silentLog());
    const a1 = vi.fn();
    hub.subscribe(A, a1);
    hub.publish(A, []);
    expect(a1).not.toHaveBeenCalled();
  });

  it('is ready at once (nothing to join)', async () => {
    const hub = new LiveHub(null, silentLog());
    await expect(hub.subscribe(A, vi.fn()).ready).resolves.toBeUndefined();
  });
});

describe('LiveHub — through a shared bus (two replicas)', () => {
  it('a save on replica 1 reaches a listener on replica 2, same company only', async () => {
    const redis = fakeRedis();
    const r1 = new LiveHub(redis.bus(), silentLog());
    const r2 = new LiveHub(redis.bus(), silentLog());
    const onR2A = vi.fn();
    const onR2B = vi.fn();
    const onR1A = vi.fn();
    r2.subscribe(A, onR2A);
    r2.subscribe(B, onR2B);
    r1.subscribe(A, onR1A);
    await flush();

    r1.publish(A, PO);
    await flush();

    expect(onR2A).toHaveBeenCalledWith(PO);
    expect(onR1A).toHaveBeenCalledOnce(); // via its own subscription — not twice
    expect(onR2B).not.toHaveBeenCalled();
    expect(r1.mode).toBe('redis');
  });

  it('joins a channel with the first listener and leaves it with the last', async () => {
    const redis = fakeRedis();
    const bus = redis.bus();
    const hub = new LiveHub(bus, silentLog());
    const sub1 = hub.subscribe(A, vi.fn());
    const sub2 = hub.subscribe(A, vi.fn());
    await flush();
    expect([...bus.channels]).toEqual([liveChannel(A)]);
    sub1.unsubscribe();
    await flush();
    expect(bus.channels.size).toBe(1);
    sub2.unsubscribe();
    await flush();
    expect(bus.channels.size).toBe(0);
  });

  it('when Redis publish fails, this replica still hears its own save', async () => {
    const redis = fakeRedis();
    const log = silentLog();
    const hub = new LiveHub(redis.bus(), log);
    const onA = vi.fn();
    hub.subscribe(A, onA);
    await flush();
    redis.failPublish(true);

    hub.publish(A, PO);
    await flush();

    expect(onA).toHaveBeenCalledWith(PO);
    expect(log.warn).toHaveBeenCalled();
  });

  it('a Redis outage is logged once, not once per publish, and its end is logged', async () => {
    const redis = fakeRedis();
    const log = silentLog();
    const hub = new LiveHub(redis.bus(), log);
    const onA = vi.fn();
    hub.subscribe(A, onA);
    await flush();
    redis.failPublish(true);

    hub.publish(A, PO);
    hub.publish(A, PO);
    hub.publish(A, PO);
    await flush();
    expect(onA).toHaveBeenCalledTimes(3); // each one still heard locally
    expect(log.warn).toHaveBeenCalledOnce();

    redis.failPublish(false);
    hub.publish(A, PO);
    await flush();
    expect(log.info).toHaveBeenCalledOnce();
    redis.failPublish(true);
    hub.publish(A, PO);
    await flush();
    expect(log.warn).toHaveBeenCalledTimes(2); // a new outage is logged again
  });

  it('ready waits for the SUBSCRIBE acknowledgement, shared by the company', async () => {
    const redis = fakeRedis();
    redis.holdSubscribe(true);
    const hub = new LiveHub(redis.bus(), silentLog());
    let ready1 = false;
    let ready2 = false;
    void hub.subscribe(A, vi.fn()).ready.then(() => (ready1 = true));
    void hub.subscribe(A, vi.fn()).ready.then(() => (ready2 = true));
    await flush();
    expect(ready1 || ready2).toBe(false);
    expect(redis.pendingSubscribes).toHaveLength(1); // one SUBSCRIBE per company

    redis.pendingSubscribes[0]!.ack();
    await flush();
    expect(ready1 && ready2).toBe(true);
  });

  it('a failed SUBSCRIBE rejects ready, and the next listener asks Redis again', async () => {
    const redis = fakeRedis();
    redis.holdSubscribe(true);
    const bus = redis.bus();
    const hub = new LiveHub(bus, silentLog());
    const first = hub.subscribe(A, vi.fn());
    redis.pendingSubscribes[0]!.fail(new Error('redis down'));
    await expect(first.ready).rejects.toThrow('redis down');
    first.unsubscribe();

    const second = hub.subscribe(A, vi.fn());
    expect(redis.pendingSubscribes).toHaveLength(2);
    redis.pendingSubscribes[1]!.ack();
    await expect(second.ready).resolves.toBeUndefined();
    expect([...bus.channels]).toEqual([liveChannel(A)]);
  });

  it('retries a failed SUBSCRIBE even while an earlier listener is still attached', async () => {
    const redis = fakeRedis();
    redis.holdSubscribe(true);
    const hub = new LiveHub(redis.bus(), silentLog());
    const first = hub.subscribe(A, vi.fn());
    redis.pendingSubscribes[0]!.fail(new Error('redis down'));
    await expect(first.ready).rejects.toThrow();

    hub.subscribe(A, vi.fn()); // `first` not yet unsubscribed
    expect(redis.pendingSubscribes).toHaveLength(2);
  });

  it('drops a malformed bus message instead of forwarding it', async () => {
    const redis = fakeRedis();
    const log = silentLog();
    const bus = redis.bus();
    const hub = new LiveHub(bus, log);
    const onA = vi.fn();
    hub.subscribe(A, onA);
    await flush();

    await bus.publish(liveChannel(A), JSON.stringify({ changes: [{ table: 'users', id: 'x' }] }));
    await bus.publish(liveChannel(A), 'not json');

    expect(onA).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(2);
  });
});

describe('createRedisBus', () => {
  it('the publisher fails fast in an outage (no offline queue); the subscriber waits', () => {
    redisBuilt.length = 0;
    createRedisBus('redis://test', silentLog());
    const [pub, sub] = redisBuilt;
    expect(pub?.options.enableOfflineQueue).toBe(false);
    expect(sub?.options.enableOfflineQueue).toBeUndefined();
    expect(sub?.options.maxRetriesPerRequest).toBeNull();
  });
});
