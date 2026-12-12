// Where an Item is used (ADR-335, owner 2026-12-12) — one count per document
// type. Read by the Item Master Delete guard: an item on ANY document, stock row
// or master is refused (409) — it can never be moved to Trash.
//
// Sources = every column with a foreign key to items.id (checked on TEST
// 2026-12-12 against pg_constraint, 48 columns). Left out on purpose: the
// item's own data (item_revisions, rev_substitutions). Stock balances count only
// while stock is on hand (on_hand_qty <> 0). Cancelled documents STILL count —
// a cancelled document is history and keeps pointing at the item. Rows in Trash
// (deleted_at) are not counted where the table has that column.
// Level: one per document (a line table counts its header once); the same label
// over several tables adds up. Contract: PartyUsage (packages/shared
// party-usage.ts); keepsIssuedCopy is always false for items.

import { sql } from 'drizzle-orm';
import type { PartyUsage, PartyUsageRow } from '@innovic/shared';
import type { DbTransaction } from '../db/with-user-context';

interface ItemUsageSource {
  /** Document label as the menu names it. Several sources may share one. */
  doc: string;
  table: string;
  /** Columns holding the item id — the row counts if ANY of them matches. */
  fks: readonly string[];
  /** Count DISTINCT this parent column instead of rows (lines → document). */
  perParent?: string;
  /** false = the table has no deleted_at column. Default true. */
  softDelete?: boolean;
  /** true = the table has a status column; its 'cancelled' rows are reported. */
  hasStatus?: boolean;
  /** Extra SQL condition on `t` (constant, never user input). */
  where?: string;
  /** The items table itself: never count the item's own row. */
  notSelf?: boolean;
}

// All identifiers below are constants of this file — never user input.
export const ITEM_USAGE_SOURCES: readonly ItemUsageSource[] = [
  // Sales
  {
    doc: 'Sales Order',
    table: 'sales_order_lines',
    fks: ['item_id'],
    perParent: 'sales_order_id',
    hasStatus: true,
  },
  {
    doc: 'Job Work Order',
    table: 'job_work_order_lines',
    fks: ['item_id', 'rm_item_id'],
    perParent: 'job_work_order_id',
    hasStatus: true,
  },
  {
    doc: 'Customer Dispatch',
    table: 'customer_dispatch_lines',
    fks: ['item_id'],
    perParent: 'customer_dispatch_id',
  },
  { doc: 'Tax Invoice', table: 'invoice_lines', fks: ['item_id'], perParent: 'invoice_id' },
  // Planning / production
  { doc: 'Route Card', table: 'route_cards', fks: ['item_id', 'raw_material_item_id'] },
  { doc: 'Plan', table: 'plans', fks: ['item_id', 'raw_material_item_id'] },
  { doc: 'Production Order', table: 'production_orders', fks: ['item_id'], hasStatus: true },
  { doc: 'Job Card', table: 'job_cards', fks: ['item_id', 'raw_material_item_id'] },
  { doc: 'BOM', table: 'bom_masters', fks: ['parent_item_id'], hasStatus: true },
  { doc: 'BOM', table: 'bom_master_lines', fks: ['child_item_id'], perParent: 'bom_master_id' },
  { doc: 'Multi-Level BOM', table: 'ml_boms', fks: ['item_id'] },
  { doc: 'Multi-Level BOM', table: 'ml_bom_lines', fks: ['child_item_id'], perParent: 'ml_bom_id' },
  { doc: 'Multi-Level Plan', table: 'ml_plans', fks: ['item_id'], hasStatus: true },
  { doc: 'Multi-Level Plan', table: 'ml_plan_nodes', fks: ['item_id'], perParent: 'ml_plan_id' },
  {
    doc: 'Assembly Tracker',
    table: 'assembly_tracking',
    fks: ['child_item_id'],
    perParent: 'sales_order_id',
  },
  {
    doc: 'Assembly Tracker',
    table: 'assembly_part_reservations',
    fks: ['item_id'],
    perParent: 'sales_order_id',
    hasStatus: true,
  },
  {
    doc: 'Assembly Tracker',
    table: 'assembly_unit_consumptions',
    fks: ['item_id'],
    perParent: 'sales_order_id',
  },
  {
    doc: 'Stock Reservation',
    table: 'so_stock_reservations',
    fks: ['item_id'],
    perParent: 'so_line_id',
    hasStatus: true,
  },
  // Purchase
  { doc: 'Purchase Request', table: 'purchase_requests', fks: ['item_id'], hasStatus: true },
  {
    doc: 'Purchase Order',
    table: 'purchase_order_lines',
    fks: ['item_id'],
    perParent: 'purchase_order_id',
  },
  {
    doc: 'Service PO',
    table: 'service_po_lines',
    fks: ['item_id'],
    perParent: 'service_po_id',
    softDelete: false,
  },
  {
    doc: 'GRN',
    table: 'goods_receipt_note_lines',
    fks: ['item_id'],
    perParent: 'goods_receipt_note_id',
  },
  {
    doc: 'OSP Delivery Challan',
    table: 'delivery_challan_lines',
    fks: ['item_id'],
    perParent: 'delivery_challan_id',
  },
  {
    doc: 'JW DC Outward',
    table: 'jw_dc_outward_lines',
    fks: ['item_id'],
    perParent: 'jw_dc_outward_id',
  },
  {
    doc: 'JW DC Inward',
    table: 'jw_dc_inward_lines',
    fks: ['item_id'],
    perParent: 'jw_dc_inward_id',
  },
  // Store
  { doc: 'Store Issue', table: 'store_issues', fks: ['item_id'] },
  { doc: 'Store Issue', table: 'store_issue_lines', fks: ['item_id'], perParent: 'issue_id' },
  { doc: 'Tool Issue', table: 'tool_issues', fks: ['item_id'] },
  { doc: 'Tool Write-off', table: 'tool_writeoffs', fks: ['item_id'], hasStatus: true },
  { doc: 'Stock Count', table: 'stock_count_lines', fks: ['item_id'], perParent: 'stock_count_id' },
  { doc: 'Stock Ledger', table: 'store_transactions', fks: ['item_id'], softDelete: false },
  { doc: 'Stock Ledger', table: 'stock_out_parts', fks: ['item_id'] },
  {
    doc: 'Stock in Store',
    table: 'item_stock_balances',
    fks: ['item_id'],
    softDelete: false,
    where: 't.on_hand_qty <> 0',
  },
  {
    doc: 'Stock in Store',
    table: 'item_rev_stock_balances',
    fks: ['item_id'],
    softDelete: false,
    where: 't.on_hand_qty <> 0',
  },
  { doc: 'Customer RM', table: 'party_materials', fks: ['item_id'] },
  // Quality / engineering / masters
  { doc: 'NC', table: 'nc_register', fks: ['item_id'], hasStatus: true },
  { doc: 'Instrument', table: 'instruments', fks: ['item_id'], hasStatus: true },
  { doc: 'Design Tracker', table: 'design_tracker', fks: ['item_id'], hasStatus: true },
  {
    doc: 'Engineering Change',
    table: 'engineering_changes',
    fks: ['item_id', 'replacement_item_id'],
    hasStatus: true,
  },
  { doc: 'Item', table: 'items', fks: ['parent_item_id', 'replacement_item_id'], notSelf: true },
];

function sourceQuery(s: ItemUsageSource, i: number, itemId: string, companyId: string) {
  const counted = s.perParent ? `DISTINCT t.${s.perParent}` : '*';
  const isCancelled = `t.status::text = 'cancelled'`;
  const cancelled = s.hasStatus
    ? s.perParent
      ? `count(DISTINCT t.${s.perParent}) FILTER (WHERE ${isCancelled})`
      : `count(*) FILTER (WHERE ${isCancelled})`
    : '0';
  const link = sql.join(
    s.fks.map((c) => sql`t.${sql.raw(c)} = ${itemId}::uuid`),
    sql` OR `,
  );
  const notDeleted = s.softDelete === false ? sql`` : sql` AND t.deleted_at IS NULL`;
  const extra = s.where ? sql` AND ${sql.raw(s.where)}` : sql``;
  const notSelf = s.notSelf ? sql` AND t.id <> ${itemId}::uuid` : sql``;
  return sql`SELECT ${i}::int AS i, count(${sql.raw(counted)})::int AS n, (${sql.raw(cancelled)})::int AS c
    FROM public.${sql.raw(s.table)} t
    WHERE t.company_id = ${companyId}::uuid AND (${link})${notDeleted}${extra}${notSelf}`;
}

/** Counts per document type for one item — one round trip. */
export async function getItemUsage(
  tx: DbTransaction,
  itemId: string,
  companyId: string,
): Promise<PartyUsage> {
  const parts = ITEM_USAGE_SOURCES.map((s, i) => sourceQuery(s, i, itemId, companyId));
  const rows = (await tx.execute(sql.join(parts, sql` UNION ALL `))) as unknown as Array<{
    i: number;
    n: number;
    c: number;
  }>;
  return itemUsageFromCounts(ITEM_USAGE_SOURCES, rows);
}

/** Pure: raw counts → the contract shape. Sources with the same label add up;
 *  only labels with count > 0, in the order they first appear. */
export function itemUsageFromCounts(
  sources: readonly Pick<ItemUsageSource, 'doc'>[],
  rows: ReadonlyArray<{ i: number; n: number; c: number }>,
): PartyUsage {
  const byIndex = new Map(rows.map((r) => [Number(r.i), r]));
  const byDoc = new Map<string, PartyUsageRow>();
  sources.forEach((s, i) => {
    const r = byIndex.get(i);
    const count = Number(r?.n ?? 0);
    if (count <= 0) return;
    const prev = byDoc.get(s.doc);
    if (prev) {
      prev.count += count;
      prev.cancelled += Number(r?.c ?? 0);
    } else {
      byDoc.set(s.doc, { doc: s.doc, count, cancelled: Number(r?.c ?? 0), keepsIssuedCopy: false });
    }
  });
  const out = [...byDoc.values()];
  return { rows: out, total: out.reduce((a, r) => a + r.count, 0) };
}

/** "Used on 4 Sales Order, 2 Purchase Order — cannot delete. Cancel or close
 *  those documents instead." */
export function itemInUseMessage(usage: PartyUsage): string {
  const list = usage.rows.map((r) => `${r.count} ${r.doc}`).join(', ');
  return `Used on ${list} — cannot delete. Cancel or close those documents instead.`;
}
