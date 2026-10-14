// ADR-230 v3 — each tab asks the API "anything changed since my cursor?".
//
// No socket, no publication: one small GET every few seconds while the tab is
// on screen, through the same apiFetch every screen uses (same token refresh,
// same error shapes). The server owns the cursor — its database clock — so a
// PC with a wrong clock can neither skip nor repeat a window.
//
// A hidden tab does not ask. When it comes back it asks at once with the
// cursor it held: the server lists what changed meanwhile, or (gap too long)
// answers `resync` and every live screen re-reads.

import {
  isLiveTable,
  LIVE_TABLES,
  type LiveChange,
  type LiveChangesResponse,
} from '@innovic/shared';
import { ApiError, apiFetch } from '@/lib/api';
import type { LiveTransport } from '../transport';

/** How often a visible tab asks. */
export const POLL_INTERVAL_MS = 5_000;
/** First retry after a failure; doubles each further failure (5, 10, 20 …). */
export const POLL_BACKOFF_BASE_MS = 5_000;
/** …but never waits longer than this between retries. */
export const POLL_BACKOFF_MAX_MS = 30_000;
/** A poll that has not answered by now is a failure. Far below apiFetch's 60 s
 *  default, so one hung request cannot leave the tab deaf for a minute. */
export const POLL_REQUEST_TIMEOUT_MS = 15_000;

const CHANGES_PATH = '/live/changes';

function backoffMs(failures: number): number {
  return Math.min(POLL_BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1), POLL_BACKOFF_MAX_MS);
}

function failureReason(error: unknown): string {
  if (error instanceof ApiError && error.status > 0) return `http_${error.status}`;
  return 'network';
}

/** Keep only well-formed changes for tables this build knows. The answer is
 *  only a doorbell, but a doorbell for an unknown table must not throw. */
function knownChanges(raw: unknown): LiveChange[] {
  if (!Array.isArray(raw)) return [];
  const out: LiveChange[] = [];
  for (const c of raw as Array<{ table?: unknown; id?: unknown }>) {
    if (typeof c?.table !== 'string' || !isLiveTable(c.table)) continue;
    out.push({ table: c.table, id: typeof c.id === 'string' ? c.id : null });
  }
  return out;
}

const isVisible = (): boolean => document.visibilityState === 'visible';

const ALL_TABLES: readonly LiveChange[] = LIVE_TABLES.map((table) => ({ table, id: null }));

export const pollTransport: LiveTransport = {
  name: 'poll',
  start({ sink }) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight: AbortController | null = null;
    let cursor: string | null = null;
    let healthy = false;
    let failures = 0;

    const clearTimer = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const schedule = (delayMs: number): void => {
      clearTimer();
      // A hidden tab schedules nothing; the visibility listener restarts it.
      if (stopped || !isVisible()) return;
      timer = setTimeout(() => void poll(), delayMs);
    };

    const poll = async (): Promise<void> => {
      timer = null;
      // Never two requests at once: a tick that finds one pending is skipped,
      // and the pending one schedules the next when it finishes.
      if (stopped || inFlight) return;
      const controller = new AbortController();
      inFlight = controller;
      const sentCursor = cursor;
      const path = sentCursor
        ? `${CHANGES_PATH}?since=${encodeURIComponent(sentCursor)}`
        : CHANGES_PATH;
      try {
        const res = await apiFetch<LiveChangesResponse | null>(path, {
          signal: controller.signal,
          timeoutMs: POLL_REQUEST_TIMEOUT_MS,
        });
        if (stopped) return;
        if (!res || typeof res.cursor !== 'string') throw new Error('malformed change answer');
        cursor = res.cursor;
        failures = 0;
        if (!healthy) {
          healthy = true;
          // The core re-reads every screen on this transition, so a resync on
          // the same answer adds nothing — and the very first answer is always
          // a resync (no cursor yet), which must not tell every open edit
          // screen "someone else changed this".
          sink.connected();
          const changes = res.resync ? [] : knownChanges(res.changes);
          if (changes.length > 0) sink.changes(changes);
        } else if (res.resync) {
          sink.changes(ALL_TABLES);
        } else {
          const changes = knownChanges(res.changes);
          if (changes.length > 0) sink.changes(changes);
        }
      } catch (error) {
        if (stopped) return; // aborted by stop(): nobody is listening
        failures += 1;
        healthy = false;
        sink.disconnected(failureReason(error), error);
      } finally {
        if (inFlight === controller) inFlight = null;
      }
      schedule(failures > 0 ? backoffMs(failures) : POLL_INTERVAL_MS);
    };

    const onVisibility = (): void => {
      if (stopped) return;
      if (isVisible()) {
        // Back on screen: ask now, whatever the timer (or a backoff) said.
        clearTimer();
        void poll();
      } else {
        clearTimer();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    // The first ask happens even in a background tab (one request): it fetches
    // the cursor and reports "connected", so a tab opened behind another one is
    // not reported as down by the core's connect timeout.
    void poll();

    return () => {
      stopped = true;
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibility);
      inFlight?.abort();
      inFlight = null;
    };
  },
};
