// ADR-230 v2 — what one write request changed, remembered until it succeeds.
//
// Every write already calls emitActivityLog(tx, { entity, entityId, … }) inside
// its transaction (ADR-197). That one call site is the cheapest honest place to
// learn "which document did this request touch" without touching ~240 services:
// emitActivityLog records { entity, entityId } here, and the live-writes plugin
// (plugins/live-writes.ts) announces the lot only once the response is 2xx —
// i.e. after the transaction committed. A rolled-back or refused write is never
// announced, because the collector dies with the request.
//
// AsyncLocalStorage carries the collector from the plugin's onRequest hook into
// the service code without threading a parameter through every signature. A GET
// (or anything outside a request, e.g. a script) has no collector and
// recordLiveWrite is a no-op.

import { AsyncLocalStorage } from 'node:async_hooks';

export interface LiveWriteRecord {
  /** activity_log.entity — the DOCUMENT type (`JobCard`, `PurchaseOrder`, …). */
  entity: string;
  /** activity_log.entity_id — the document's header uuid, when the caller gave it. */
  entityId: string | null;
}

export interface LiveWriteCollector {
  records: LiveWriteRecord[];
}

const storage = new AsyncLocalStorage<LiveWriteCollector>();

/** Run `fn` (the rest of the request) with a fresh collector. */
export function runWithLiveCollector<T>(collector: LiveWriteCollector, fn: () => T): T {
  return storage.run(collector, fn);
}

/** Called from emitActivityLog. Never throws — bookkeeping must not break a write. */
export function recordLiveWrite(entity: string, entityId: string | null | undefined): void {
  const collector = storage.getStore();
  if (!collector) return;
  collector.records.push({ entity, entityId: entityId ?? null });
}
