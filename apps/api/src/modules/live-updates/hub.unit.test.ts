// ADR-230 v2 — the hub: per-company fan-out, in-process and through a bus
// shared by two "replicas". No Redis, no database.

import type { LiveChange } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';
import { type HubLog, type LiveBus, LiveHub, liveChannel } from './hub';

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const PO: LiveChange[] = [{ table: 'purchase_orders', id: 'po-1' }];

const silentLog = (): HubLog & { warn: ReturnType<typeof vi.fn> } =>
  ({ info: vi.fn(), warn: vi.fn() }) as unknown as HubLog & { warn: ReturnType<typeof vi.fn> };

/** One in-memory "Redis": every bus attached to it hears every publish on a
 *  channel that bus subscribed to — like two API replicas on one Redis. */
function fakeRedis() {
  const buses: { channels: Set<string>; handler: ((c: string, m: string) => void) | null }[] = [];
  let failPublish = false;
  return {
    failPublish: (v: boolean) => {
      failPublish = v;
    },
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
        subscribe: async (channel) => {
          state.channels.add(channel);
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
    const off = hub.subscribe(A, a1);
    off();
    off(); // twice is harmless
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
    const off1 = hub.subscribe(A, vi.fn());
    const off2 = hub.subscribe(A, vi.fn());
    await flush();
    expect([...bus.channels]).toEqual([liveChannel(A)]);
    off1();
    await flush();
    expect(bus.channels.size).toBe(1);
    off2();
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
