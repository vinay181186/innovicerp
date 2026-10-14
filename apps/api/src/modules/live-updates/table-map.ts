// ADR-230 v2 — from "what this request wrote" to "which live tables changed".
//
// Two sources, and the request announces the UNION of both:
//
// 1. The activity-log entity (collector.ts). It is the only source that can
//    name the ROW: `PurchaseOrder` + entityId → purchase_orders:<id>, which is
//    what an open PO / SO edit screen listens for ("someone else just changed
//    this"). But an activity row names the DOCUMENT, not every table the write
//    touched — a GRN posting also moves the PO's received qty, an op entry can
//    close the SO line — and a few writes log nothing at all.
//
// 2. The route the request came in on (`req.routeOptions.url`, first segment).
//    It names the tables that module's services and cascades are known to write
//    (traced 2026-10-14 by grepping every insert/update/delete on a LIVE_TABLE
//    and every importer of those services). It cannot name the row, so it
//    always announces `id: null`.
//
// Why route changes never name `sales_orders` / `purchase_orders`: a null id on
// a table means "any row" and fires EVERY open edit screen's "changed by someone
// else" notice for that table — a GRN on PO-7 would warn the person editing
// PO-3. The `_lines` tables refresh exactly the same screens (web
// table-keys.ts maps header and lines to the same views) and nobody watches a
// line by id, so the cascade is announced on the lines table instead. The
// header id still arrives from source 1 whenever the write logged its document.
//
// A doorbell, never data: an extra table here costs one extra refetch of a
// screen already on display; a missing one costs a wait for the 60 s safety
// refresh. When in doubt, a table is listed.

import type { LiveChange, LiveTable } from '@innovic/shared';

interface EntityRule {
  /** The table whose row id IS activity_log.entity_id. */
  header?: LiveTable;
  /** Child tables the same write moves; announced without an id. */
  also?: readonly LiveTable[];
}

const OPS: readonly LiveTable[] = ['jc_ops', 'op_log'];
const PLANNING: readonly LiveTable[] = ['job_cards', 'jc_ops', 'purchase_requests'];

/** Keyed by activity_log.entity exactly as the services write it
 *  (ACTIVITY_ENTITIES in packages/shared plus the legacy free-text names). */
export const ENTITY_LIVE_TABLES: Readonly<Record<string, EntityRule>> = {
  JobCard: { header: 'job_cards', also: OPS },
  JcOp: { also: ['job_cards', ...OPS] },
  'JC Operation': { also: ['job_cards', 'jc_ops'] },
  NonConformance: { also: ['job_cards', ...OPS] },
  SalesOrder: { header: 'sales_orders', also: ['sales_order_lines'] },
  PurchaseOrder: { header: 'purchase_orders', also: ['purchase_order_lines'] },
  PurchaseOrderLine: { also: ['purchase_order_lines'] },
  PurchaseRequest: { header: 'purchase_requests' },
  GoodsReceiptNote: { header: 'goods_receipt_notes', also: ['purchase_order_lines'] },
  Plan: { also: PLANNING },
  ProductionOrder: { also: PLANNING },
  MlPlan: { also: PLANNING },
};

/** GRN, incoming QC, NC, DC and JW DC all run the same receipt / NC cascades
 *  (goods-receipt-notes/cascades, nc-register/cascades + recovery,
 *  op-entry/sales-cascade, delivery-challans/receipt-cascades). */
const RECEIPT_AND_NC_CHAIN: readonly LiveTable[] = [
  'goods_receipt_notes',
  'purchase_order_lines',
  'job_cards',
  'jc_ops',
  'op_log',
  'sales_order_lines',
];

/** Every live table except the two headers that have record watchers. */
const ALL_WITHOUT_WATCHED_HEADERS: readonly LiveTable[] = [
  'job_cards',
  'jc_ops',
  'op_log',
  'sales_order_lines',
  'purchase_order_lines',
  'purchase_requests',
  'goods_receipt_notes',
  'document_edit_requests',
];

/** Keyed by the first path segment of the matched route (`/op-entry/:id/log`
 *  → `op-entry`). Only write requests reach this map. */
export const ROUTE_LIVE_TABLES: Readonly<Record<string, readonly LiveTable[]>> = {
  'job-cards': [...PLANNING, 'op_log', 'purchase_order_lines'],
  'jc-ops': [...PLANNING, 'purchase_order_lines'],
  'op-entry': [...PLANNING, 'op_log', 'sales_order_lines', 'purchase_order_lines'],
  'job-queue': ['job_cards', 'jc_ops'],
  'production-schedule': ['job_cards', 'jc_ops'],
  plans: PLANNING,
  'production-orders': PLANNING,
  'ml-plans': PLANNING,
  'so-planning': PLANNING,
  'sales-orders': ['sales_order_lines', ...PLANNING],
  'sales-order-lines': ['sales_order_lines', ...PLANNING],
  'job-work-orders': PLANNING,
  'job-work-order-lines': PLANNING,
  'purchase-requests': ['purchase_requests', 'jc_ops', 'purchase_order_lines'],
  'purchase-orders': ['purchase_order_lines', 'purchase_requests', 'jc_ops', 'goods_receipt_notes'],
  'goods-receipt-notes': RECEIPT_AND_NC_CHAIN,
  'incoming-qc': RECEIPT_AND_NC_CHAIN,
  'nc-register': RECEIPT_AND_NC_CHAIN,
  'delivery-challans': RECEIPT_AND_NC_CHAIN,
  'jw-dc': RECEIPT_AND_NC_CHAIN,
  assemblies: ['sales_order_lines'],
  'customer-dispatches': ['sales_order_lines'],
  'store-inventory': ['purchase_requests'],
  'document-edits': [
    'document_edit_requests',
    'purchase_order_lines',
    'purchase_requests',
    'sales_order_lines',
    'job_cards',
    'jc_ops',
  ],
  trash: ALL_WITHOUT_WATCHED_HEADERS,
};

/** `/op-entry/:id/log` → `op-entry`; undefined when no route matched (404). */
export function routeSegment(routeUrl: string | undefined): string | null {
  if (!routeUrl) return null;
  const first = routeUrl.split('/').find((part) => part.length > 0);
  return first ?? null;
}

/**
 * The changes one successful write request announces. Deduplicated; a table
 * named with an id is not repeated without one (the id is the better doorbell).
 */
export function resolveLiveChanges(
  records: readonly { entity: string; entityId: string | null }[],
  routeUrl: string | undefined,
): LiveChange[] {
  const withId = new Map<string, LiveChange>();
  const withoutId = new Set<LiveTable>();

  for (const record of records) {
    const rule = ENTITY_LIVE_TABLES[record.entity];
    if (!rule) continue;
    if (rule.header) {
      if (record.entityId) {
        withId.set(`${rule.header}:${record.entityId}`, {
          table: rule.header,
          id: record.entityId,
        });
      } else if (rule.header !== 'sales_orders' && rule.header !== 'purchase_orders') {
        withoutId.add(rule.header);
      }
    }
    for (const table of rule.also ?? []) withoutId.add(table);
  }

  const segment = routeSegment(routeUrl);
  for (const table of (segment && ROUTE_LIVE_TABLES[segment]) || []) withoutId.add(table);

  const changes = [...withId.values()];
  const tablesWithId = new Set(changes.map((c) => c.table));
  for (const table of withoutId) {
    if (!tablesWithId.has(table)) changes.push({ table, id: null });
  }
  return changes;
}
