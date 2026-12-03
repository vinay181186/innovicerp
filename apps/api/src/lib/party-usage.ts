// Where a Customer or Vendor is used (owner plan 2026-12-03) — one count per
// document type. Read by GET /clients/:id/usage, /vendors/:id/usage and by the
// Delete guard (a party in use is refused; set Status Inactive instead).
//
// Counted: documents not in Trash (deleted_at IS NULL) linked by the party FK,
// one per document (an operation counts its Route Card / Job Card / Plan once).
// `cancelled` = the part of `count` whose status is cancelled; null where the
// document has no cancelled state, or its cancel also moves it to Trash (GRN,
// Party GRN — already outside the count). Tables / columns checked on TEST
// 2026-12-03. Contract: packages/shared/src/schemas/party-usage.ts.

import { sql } from 'drizzle-orm';
import type { PartyUsage, PartyUsageRow } from '@innovic/shared';
import type { DbTransaction } from '../db/with-user-context';

export type PartyKind = 'client' | 'vendor';

interface UsageSource {
  /** Document label as the menu names it. */
  doc: string;
  table: string;
  /** Column holding the party id. */
  fk: string;
  /** SQL true for a cancelled document, or null. Columns of `t`. */
  cancelled: string | null;
  /** true = keeps the name it was issued with (legal copy, 0186 / 0271). */
  keepsIssuedCopy: boolean;
  /** Count DISTINCT this parent column instead of rows (operations). */
  perParent?: string;
  /** The party is reached through the Sales Order (`t.sales_order_id`). */
  viaSalesOrder?: boolean;
}

// All identifiers below are constants of this file — never user input.
const CLIENT_SOURCES: readonly UsageSource[] = [
  {
    doc: 'Sales Order',
    table: 'sales_orders',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Job Work Order',
    table: 'job_work_orders',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Tax Invoice',
    table: 'invoices',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: true,
  },
  {
    doc: 'JW Invoice',
    table: 'jw_invoices',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: true,
  },
  {
    doc: 'JW Return',
    table: 'jw_return_challans',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: true,
  },
  {
    doc: 'Customer Dispatch',
    table: 'customer_dispatches',
    fk: 'sales_order_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: true,
    viaSalesOrder: true,
  },
  {
    doc: 'Party GRN',
    table: 'party_grn',
    fk: 'client_id',
    cancelled: null,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Customer RM',
    table: 'party_materials',
    fk: 'client_id',
    cancelled: null,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Customer Material Return',
    table: 'customer_material_returns',
    fk: 'client_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Design Project',
    table: 'design_projects',
    fk: 'client_id',
    cancelled: null,
    keepsIssuedCopy: false,
  },
];

const VENDOR_SOURCES: readonly UsageSource[] = [
  {
    doc: 'Purchase Request',
    table: 'purchase_requests',
    fk: 'vendor_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Purchase Order',
    table: 'purchase_orders',
    fk: 'vendor_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'GRN',
    table: 'goods_receipt_notes',
    fk: 'vendor_id',
    cancelled: null,
    keepsIssuedCopy: false,
  },
  {
    doc: 'OSP Delivery Challan',
    table: 'delivery_challans',
    fk: 'vendor_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'JW DC Outward',
    table: 'jw_dc_outward',
    fk: 'vendor_id',
    cancelled: null,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Service PO',
    table: 'service_pos',
    fk: 'vendor_id',
    cancelled: `t.status = 'cancelled'`,
    keepsIssuedCopy: false,
  },
  {
    doc: 'Route Card',
    table: 'route_card_ops',
    fk: 'osp_vendor_id',
    cancelled: null,
    keepsIssuedCopy: false,
    perParent: 'route_card_id',
  },
  {
    doc: 'Job Card',
    table: 'jc_ops',
    fk: 'outsource_vendor_id',
    cancelled: null,
    keepsIssuedCopy: false,
    perParent: 'job_card_id',
  },
  {
    doc: 'Plan',
    table: 'plan_ops',
    fk: 'outsource_vendor_id',
    cancelled: null,
    keepsIssuedCopy: false,
    perParent: 'plan_id',
  },
];

export const PARTY_USAGE_SOURCES: Record<PartyKind, readonly UsageSource[]> = {
  client: CLIENT_SOURCES,
  vendor: VENDOR_SOURCES,
};

function sourceQuery(s: UsageSource, i: number, partyId: string, companyId: string) {
  const counted = s.perParent ? `DISTINCT t.${s.perParent}` : '*';
  const cancelled = s.cancelled
    ? s.perParent
      ? `count(DISTINCT t.${s.perParent}) FILTER (WHERE ${s.cancelled})`
      : `count(*) FILTER (WHERE ${s.cancelled})`
    : '0';
  const link = s.viaSalesOrder
    ? sql`t.sales_order_id IN (SELECT so.id FROM public.sales_orders so
            WHERE so.company_id = ${companyId}::uuid AND so.client_id = ${partyId}::uuid)`
    : sql`t.${sql.raw(s.fk)} = ${partyId}::uuid`;
  return sql`SELECT ${i}::int AS i, count(${sql.raw(counted)})::int AS n, (${sql.raw(cancelled)})::int AS c
    FROM public.${sql.raw(s.table)} t
    WHERE t.company_id = ${companyId}::uuid AND t.deleted_at IS NULL AND ${link}`;
}

/** Counts per document type for one party — one round trip. */
export async function getPartyUsage(
  tx: DbTransaction,
  kind: PartyKind,
  partyId: string,
  companyId: string,
): Promise<PartyUsage> {
  const sources = PARTY_USAGE_SOURCES[kind];
  const parts = sources.map((s, i) => sourceQuery(s, i, partyId, companyId));
  const rows = (await tx.execute(sql.join(parts, sql` UNION ALL `))) as unknown as Array<{
    i: number;
    n: number;
    c: number;
  }>;
  return usageFromCounts(sources, rows);
}

/** Pure: raw counts → the contract shape (only count > 0, in menu order). */
export function usageFromCounts(
  sources: readonly Pick<UsageSource, 'doc' | 'keepsIssuedCopy'>[],
  rows: ReadonlyArray<{ i: number; n: number; c: number }>,
): PartyUsage {
  const byIndex = new Map(rows.map((r) => [Number(r.i), r]));
  const out: PartyUsageRow[] = [];
  sources.forEach((s, i) => {
    const r = byIndex.get(i);
    const count = Number(r?.n ?? 0);
    if (count > 0) {
      out.push({
        doc: s.doc,
        count,
        cancelled: Number(r?.c ?? 0),
        keepsIssuedCopy: s.keepsIssuedCopy,
      });
    }
  });
  return { rows: out, total: out.reduce((a, r) => a + r.count, 0) };
}

/** "Used on 4 Sales Order, 2 Purchase Order — set Status Inactive instead." */
export function partyInUseMessage(usage: PartyUsage): string {
  const list = usage.rows.map((r) => `${r.count} ${r.doc}`).join(', ');
  return `Used on ${list} — set Status Inactive instead.`;
}

/**
 * How many document names a rename will update — the same rows the 0271
 * trigger rewrites (any document with the party FK, Trash included, whose copy
 * differs). Run BEFORE the master UPDATE, inside the same transaction, so the
 * Edit log line can say "name updated on 3 Sales Order".
 */
export async function countNameFollowers(
  tx: DbTransaction,
  kind: PartyKind,
  partyId: string,
  companyId: string,
  newName: string,
): Promise<string> {
  const rows = (await tx.execute(
    kind === 'client'
      ? sql`SELECT
          (SELECT count(*)::int FROM public.sales_orders WHERE company_id = ${companyId}::uuid
             AND client_id = ${partyId}::uuid AND customer_name IS DISTINCT FROM ${newName}) AS a,
          (SELECT count(*)::int FROM public.job_work_orders WHERE company_id = ${companyId}::uuid
             AND client_id = ${partyId}::uuid AND customer_name IS DISTINCT FROM ${newName}) AS b`
      : sql`SELECT
          (SELECT count(*)::int FROM public.jw_dc_outward WHERE company_id = ${companyId}::uuid
             AND vendor_id = ${partyId}::uuid AND vendor_name_text IS DISTINCT FROM ${newName}) AS a,
          0 AS b`,
  )) as unknown as Array<{ a: number; b: number }>;
  const a = Number(rows[0]?.a ?? 0);
  const b = Number(rows[0]?.b ?? 0);
  return kind === 'client'
    ? `name updated on ${a} Sales Order, ${b} Job Work Order`
    : `name updated on ${a} JW DC Outward`;
}

/** §20.4 — PATCH /clients/:id and /vendors/:id refuse a save that does not say
 *  which version the edit page opened (400). */
export const EXPECTED_VERSION_MISSING =
  'This save did not say which version you opened. Reload the page and save again.';

// ── Tax split lock (owner D2, 2026-12-03) ─────────────────────────────────────
// An order's CGST + SGST / IGST split follows its customer's State on save only
// until the first legal document is made from it; after that the stored split
// stays, so the order agrees with what was issued.
//   SO   — a Tax Invoice (invoices.sales_order_id) not cancelled, not in Trash
//   JWSO — a JW Invoice (jw_invoices.job_work_order_id) not cancelled, not in Trash
// (A PO already keeps its split once goods moved — poGoodsMovementDoc, ADR-246.)

export type TaxLockDoc = 'so' | 'jwso';

/** true = the order already has a live Tax Invoice / JW Invoice. */
export async function taxSplitLocked(
  tx: DbTransaction,
  doc: TaxLockDoc,
  docId: string,
  companyId: string,
): Promise<boolean> {
  const q =
    doc === 'so'
      ? sql`SELECT 1 FROM public.invoices WHERE company_id = ${companyId}::uuid
            AND sales_order_id = ${docId}::uuid AND deleted_at IS NULL AND status <> 'cancelled' LIMIT 1`
      : sql`SELECT 1 FROM public.jw_invoices WHERE company_id = ${companyId}::uuid
            AND job_work_order_id = ${docId}::uuid AND deleted_at IS NULL
            AND COALESCE(status, '') <> 'cancelled' LIMIT 1`;
  const rows = (await tx.execute(q)) as unknown as unknown[];
  return rows.length > 0;
}

/** The split an order saves with: the stored one once locked (and known),
 *  otherwise re-decided from the live customer. `decide` is not called when kept. */
export async function taxOnSave<T extends { taxType: string | null }>(
  locked: boolean,
  stored: T,
  decide: () => Promise<T>,
): Promise<T> {
  if (locked && stored.taxType !== null) return stored;
  return decide();
}
