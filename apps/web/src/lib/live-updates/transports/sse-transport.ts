// ADR-230 v2 — hear changes over the API's Server-Sent Events stream.
//
//   GET /live/stream (Authorization: Bearer <fresh token on every connect>)
//     event: ready        → sink.connected()   (core re-reads every screen)
//     data: {"changes":…} → sink.changes()     (validated item by item)
//     : ping              → nothing, but it feeds the silence watchdog
//   event: bye          → the server is shutting down (deploy); the end is on purpose
//   end / error / non-200 → sink.disconnected(reason) and reconnect with backoff
//
// A NORMAL end of a stream that had been up ≥ SSE_STABLE_AFTER_MS (Railway's
// HTTP duration cap) or that said `bye` first (a deploy) is not a drop: the
// transport redials once, at once, and says nothing. Only if that redial fails
// or does not reach `ready` within the silence watchdog is sink.disconnected
// called — before this, every such cut showed "paused" and sent a Sentry
// warning per tab, then re-read every screen. The quiet redial's `ready` calls
// nothing either (the core is still "live"). A change published in the gap —
// about one round trip; the server says `bye` only as it stops — is missed and
// the 60 s safety refresh picks it up. A redial after `bye` is quiet only once
// in a row unless that stream became stable, so a server that says `bye` and
// hangs up on every connect falls back to the normal backoff.
//
// fetch() streaming, not EventSource: EventSource cannot send a header, and a
// token in the URL would land in proxy and access logs. A 401 needs no special
// case — the next attempt asks Supabase for the session again, which refreshes
// an expired token.
//
// The silence watchdog exists because a dead connection is not always an
// error: a laptop that slept, or a proxy that dropped the route, can leave the
// read pending forever. The server pings every 25 s; 60 s of no bytes at all
// means the line is dead, so it is cut and redialled.

import { isLiveTable, type LiveChange } from '@innovic/shared';
import { env } from '@/lib/env';
import { supabase } from '@/lib/supabase';
import type { LiveSink, LiveTransport } from '../transport';
import { SseParser, type SseEvent } from './sse-parser';

/** Wait before reconnect attempt n (the last entry repeats). */
export const SSE_MAX_RETRY_DELAY_MS = 30_000;
export const SSE_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, SSE_MAX_RETRY_DELAY_MS] as const;
/** Up to this fraction of the delay is added at random, so every PC on the
 *  shop floor does not redial the same second after an API restart. */
export const SSE_RETRY_JITTER_RATIO = 0.2;
/** No bytes (not even a ping) for this long → the connection is dead. */
export const SSE_SILENCE_TIMEOUT_MS = 60_000;
/** A connection that stayed up this long resets the backoff. One that drops
 *  sooner keeps climbing it — a proxy that cuts every stream right after
 *  `ready` must not cause a reconnect (and a full screen re-read) every second. */
export const SSE_STABLE_AFTER_MS = 30_000;

const SSE_EVENT_READY = 'ready';
const SSE_EVENT_BYE = 'bye';
const SSE_REASON_STREAM_CLOSED = 'stream_closed';

export interface SseTransportDeps {
  /** The stream URL, read on every connect. */
  url: () => string;
  /** The current access token, or null when signed out. */
  getAccessToken: () => Promise<string | null>;
  fetch: typeof fetch;
  /** 0 ≤ n < 1, for jitter. */
  random: () => number;
}

export function retryDelayMs(attempt: number, random: () => number): number {
  const base =
    SSE_RETRY_DELAYS_MS[Math.min(attempt, SSE_RETRY_DELAYS_MS.length - 1)] ??
    SSE_MAX_RETRY_DELAY_MS;
  return Math.round(base + random() * base * SSE_RETRY_JITTER_RATIO);
}

/** The valid changes in one `data:` payload; `bad` counts what was dropped. */
export function readChanges(data: string): { changes: LiveChange[]; bad: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return { changes: [], bad: 1 };
  }
  const list = (parsed as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(list)) return { changes: [], bad: 1 };
  const changes: LiveChange[] = [];
  let bad = 0;
  for (const item of list as unknown[]) {
    const c = item as { table?: unknown; id?: unknown } | null;
    const table = c?.table;
    const id = c?.id;
    if (
      typeof table === 'string' &&
      isLiveTable(table) &&
      (typeof id === 'string' || id === null)
    ) {
      changes.push({ table, id });
    } else {
      bad++;
    }
  }
  return { changes, bad };
}

interface Failure {
  reason: string;
  error?: unknown;
}

export function createSseTransport(deps: SseTransportDeps): LiveTransport {
  return {
    name: 'sse',
    start({ sink }: { sink: LiveSink }) {
      let stopped = false;
      let attempt = 0;
      let controller: AbortController | null = null;
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      let wakeRetry: (() => void) | null = null;
      let warnedGarbage = false;
      let readyAt: number | null = null;
      /** This attempt is a quiet redial that has not reached `ready` yet. */
      let quiet = false;
      /** The current stream itself came from a quiet redial. */
      let streamWasQuiet = false;
      /** The current stream said `bye` before it ended. */
      let sawBye = false;

      const handle = (event: SseEvent): void => {
        if (event.event === SSE_EVENT_READY) {
          readyAt = Date.now();
          streamWasQuiet = quiet;
          if (quiet) {
            quiet = false; // still "live" as far as the core knows
            return;
          }
          sink.connected();
          return;
        }
        if (event.event === SSE_EVENT_BYE) {
          sawBye = true;
          return;
        }
        if (event.event !== 'message') return;
        const { changes, bad } = readChanges(event.data);
        if (bad > 0 && !warnedGarbage) {
          warnedGarbage = true; // once per start, not once per message
          console.warn('[live-updates] sse: ignored malformed change message', { bad });
        }
        if (changes.length > 0) sink.changes(changes);
      };

      const connectOnce = async (): Promise<Failure | null> => {
        const ctrl = new AbortController();
        controller = ctrl;
        sawBye = false;
        let silenced = false;
        const arm = (): void => {
          clearTimeout(watchdog);
          watchdog = setTimeout(() => {
            silenced = true;
            ctrl.abort();
          }, SSE_SILENCE_TIMEOUT_MS);
        };
        try {
          const token = await deps.getAccessToken();
          if (stopped) return null;
          if (!token) return { reason: 'no_session' };
          arm(); // also bounds a connect whose headers never arrive
          const res = await deps.fetch(deps.url(), {
            headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
            cache: 'no-store',
            signal: ctrl.signal,
          });
          if (!res.ok || !res.body) {
            void res.body?.cancel().catch(() => undefined);
            return { reason: `http_${res.status}` };
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          const parser = new SseParser();
          for (;;) {
            const { value, done } = await reader.read();
            if (stopped) return null;
            if (done) return { reason: SSE_REASON_STREAM_CLOSED };
            arm();
            for (const event of parser.feed(decoder.decode(value, { stream: true }))) handle(event);
          }
        } catch (error) {
          if (stopped) return null;
          return silenced ? { reason: 'heartbeat_timeout' } : { reason: 'network', error };
        } finally {
          clearTimeout(watchdog);
        }
      };

      const loop = async (): Promise<void> => {
        while (!stopped) {
          const failure = await connectOnce();
          if (stopped || !failure) return;
          const stable = readyAt !== null && Date.now() - readyAt >= SSE_STABLE_AFTER_MS;
          const byeAfterReady = sawBye && readyAt !== null && !streamWasQuiet;
          readyAt = null;
          if (!quiet && failure.reason === SSE_REASON_STREAM_CLOSED && (stable || byeAfterReady)) {
            quiet = true;
            attempt = 0;
            continue; // redial now, report nothing
          }
          quiet = false;
          sink.disconnected(failure.reason, failure.error);
          if (stable) attempt = 0;
          const delay = retryDelayMs(attempt, deps.random);
          attempt++;
          await new Promise<void>((resolve) => {
            wakeRetry = resolve;
            retryTimer = setTimeout(resolve, delay);
          });
          wakeRetry = null;
        }
      };

      void loop();

      return () => {
        stopped = true;
        controller?.abort();
        clearTimeout(watchdog);
        clearTimeout(retryTimer);
        wakeRetry?.(); // let the loop see `stopped` and finish
      };
    },
  };
}

export const sseTransport: LiveTransport = createSseTransport({
  url: () => new URL('/live/stream', env.VITE_API_URL).toString(),
  getAccessToken: async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  },
  fetch: (input, init) => fetch(input, init),
  random: Math.random,
});
