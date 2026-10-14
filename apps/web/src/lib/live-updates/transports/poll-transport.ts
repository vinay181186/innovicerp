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
  LIVE_LOOKBACK_MS,
  liveChangesResponseSchema,
  type LiveChange,
  type LivePolledChange,
} from '@innovic/shared';
import { ApiError, apiFetch } from '@/lib/api';
import type { LiveTransport } from '../transport';

/** How often a visible tab asks. */
export const POLL_INTERVAL_MS = 5_000;
/** First retry after a failure; doubles each further failure (5, 10, 20 …). */
export const POLL_BACKOFF_BASE_MS = 5_000;
/** …but never waits longer than this between retries. */
export const POLL_BACKOFF_MAX_MS = 30_000;
/** A poll that has not answered by now is a failure. Must stay BELOW the core's
 *  LIVE_CONNECT_TIMEOUT_MS (10 s): the first poll is what reports "connected",
 *  so a slow-but-fine first answer must land (or fail and retry) before the
 *  core gives up and shows "paused". The transport runs its own timer for it
 *  (see boundedRequest) — apiFetch's timer starts only after the token is read. */
export const POLL_REQUEST_TIMEOUT_MS = 8_000;
/** How long a forwarded row is remembered after it was last reported. The
 *  server re-reports a row on every poll whose look-back still covers it, so
 *  the memory must outlive the look-back plus a poll or two of slack. */
export const POLL_SEEN_TTL_MS = LIVE_LOOKBACK_MS + 2 * POLL_INTERVAL_MS;

const CHANGES_PATH = '/live/changes';

/** A failure this transport detected itself; `reason` goes to sink.disconnected. */
class PollFailure extends Error {
  constructor(
    readonly reason: 'timeout' | 'aborted' | 'malformed_response',
    message: string,
  ) {
    super(message);
    this.name = 'PollFailure';
  }
}

function backoffMs(failures: number): number {
  return Math.min(POLL_BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1), POLL_BACKOFF_MAX_MS);
}

function failureReason(error: unknown): string {
  if (error instanceof PollFailure) return error.reason;
  if (error instanceof ApiError) return error.status > 0 ? `http_${error.status}` : error.code;
  return 'network';
}

/**
 * Run one request under the transport's own clock. apiFetch awaits the auth
 * session (a token refresh) BEFORE its own timeout starts, so a hung refresh
 * would leave the poll pending for ever with the marker still saying "live".
 * This timer covers the whole call: on expiry it aborts and fails `timeout`.
 * Aborting the controller (stop) also settles it at once.
 */
function boundedRequest<T>(
  controller: AbortController,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const { signal } = controller;
    const timer = setTimeout(() => {
      // Reject first, so the abort below cannot report the expiry as `aborted`.
      reject(new PollFailure('timeout', 'change poll timed out'));
      controller.abort();
    }, POLL_REQUEST_TIMEOUT_MS);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new PollFailure('aborted', 'change poll aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void run(signal)
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      });
  });
}

const isVisible = (): boolean => document.visibilityState === 'visible';

export const pollTransport: LiveTransport = {
  name: 'poll',
  start({ sink }) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight: AbortController | null = null;
    let cursor: string | null = null;
    let healthy = false;
    let failures = 0;
    /** `${table}:${id}` → the stamp last forwarded, and when it was last reported. */
    const seen = new Map<string, { changedAt: string; reportedAt: number }>();

    /** The rows not forwarded before (or re-stamped since), for tables this
     *  build knows. The look-back makes the server repeat each row on ~3
     *  polls; forwarding it each time would re-read every screen 3 times and
     *  stretch the own-save echo to the whole look-back. */
    const freshChanges = (raw: readonly LivePolledChange[]): LiveChange[] => {
      const now = Date.now();
      for (const [key, entry] of seen) {
        if (now - entry.reportedAt > POLL_SEEN_TTL_MS) seen.delete(key);
      }
      const out: LiveChange[] = [];
      for (const c of raw) {
        if (!isLiveTable(c.table)) continue;
        const key = `${c.table}:${c.id ?? ''}`;
        const known = seen.get(key);
        seen.set(key, { changedAt: c.changedAt, reportedAt: now });
        if (known?.changedAt === c.changedAt) continue;
        out.push({ table: c.table, id: c.id });
      }
      return out;
    };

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
        const raw = await boundedRequest(controller, (signal) =>
          apiFetch<unknown>(path, { signal, timeoutMs: POLL_REQUEST_TIMEOUT_MS }),
        );
        if (stopped) return;
        // A malformed answer is a failure: the cursor does NOT move (the next
        // poll asks for the same window again) and the retry backs off.
        const parsed = liveChangesResponseSchema.safeParse(raw);
        if (!parsed.success) {
          throw new PollFailure('malformed_response', parsed.error.message);
        }
        const res = parsed.data;
        cursor = res.cursor;
        failures = 0;
        if (!healthy) {
          healthy = true;
          // The core re-reads every screen on this transition, so a resync on
          // the same answer adds nothing — and the very first answer is always
          // a resync (no cursor yet), which must not tell every open edit
          // screen "someone else changed this".
          sink.connected();
          const changes = res.resync ? [] : freshChanges(res.changes);
          if (changes.length > 0) sink.changes(changes);
        } else if (res.resync) {
          // Something changed but the server cannot say what (cursor too old
          // after lunch, too many rows): re-read every screen WITHOUT telling
          // open edit screens "someone else changed this record".
          sink.resync();
        } else {
          const changes = freshChanges(res.changes);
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
