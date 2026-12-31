---
id: ADR-004
topic: 'Live updates'
subject: 'Realtime on four screens only'
rev: R0
status: Replaced
decided: 29-04-2026
replaces:
partly_replaces:
replaced_by: ADR-230
partly_replaced_by: ADR-226
checked: '29-12-2026, live version 28f13d72: packages/shared/src/lib/live-tables.ts:14; apps/web/src/main.tsx:24'
---

> **Replaced.** The text below is old. Do not follow it. Live updates now cover every table in one shared list, and there is no default 30 or 60 second polling.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-004: Selective Realtime, not Realtime everywhere

**Date:** 2026-04-29
**Status:** Accepted

### Decision

Realtime ONLY on Op Entry, Live Operations Board, Machine Status, Task Allocation. Everything else uses TanStack Query polling (30s lists, 60s detail).

### Rationale

WebSocket connections cost server memory (~50 KB each). 100 users × 5 tabs = 500 connections. Polling scales linearly with simple HTTP, easier to debug, no reconnect logic on most screens.

### Superseded (note added 2026-10-29)

**Superseded by ADR-230 (2026-10-14).** Realtime is no longer limited to four screens, and there is no default 30 s / 60 s polling. Live tables are listed once in `LIVE_TABLES`; other screens refresh on open/focus or set `refetchInterval`. How to apply it to a new page: CLAUDE.md §22.

---
