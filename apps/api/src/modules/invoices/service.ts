// Invoices service (migration 0050). Full tax-invoice + payment tracking.
// Create is gated on dispatched − invoiced qty per SO line. Mirror of legacy
// renderInvoices / _createInvoice / _addPayment.

import type {
  AddPaymentInput,
  CancelBlocker,
  CreateInvoiceInput,
  DocumentTraceability,
  InvoiceDetail,
  InvoiceLineRow,
  InvoicePaymentRow,
  InvoiceRow,
  InvoiceableLine,
  InvoiceableSoResponse,
  ListInvoicesQuery,
  ListInvoicesResponse,
} from '@innovic/shared';
import { ActivityAction, computeGstTotals } from '@innovic/shared';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { drawingRevOf } from '../../lib/drawing-rev';
import { z } from 'zod';
import {
  clients,
  invoiceLines,
  invoicePayments,
  invoices,
  items,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice, requireFormAccess } from '../../lib/access';
import { assertActiveParty } from '../../lib/active-party';
import { invoiceBalanceSql, invoiceOverdueSql } from '../../lib/invoice-overdue';
import { loadRelatedItems } from '../../lib/related-items';
import { buildTimeline, itemSection, section, toIsoDate } from '../../lib/traceability';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { changedByOtherError } from '../../lib/row-lock';
import { liftLineFilters, likeEscape, readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { INVOICE_LINE_LIFT, INVOICE_SF_COLUMNS } from './sf-columns';
import { readInvoiceListExtras } from './list-extras';
import { emitActivityLog } from '../activity-log/service';
import { blockerRefusal } from '../cancel-requests/messages';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { assertSoAcceptsWork } from '../../lib/so-accepts-work';
import { newestFirst } from '../../lib/list-order';
import { DEFAULT_PAYMENT_TERMS_DAYS } from './constants';
import {
  assertTaxTypeMatches,
  clientCopyValues,
  decideSupply,
  dueDateFrom,
  loadClientForCopy,
} from '../../lib/party-copy';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

const n = (s: string | number | null): number => Number(s ?? 0) || 0;

// ADR-202 Phase 3 — cancel an invoice. The reason is mandatory and logged.
// Module-local (the shared invoice schema is frozen); mirrors the JW invoice's
// cancel input shape.
export const cancelInvoiceInputSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
export type CancelInvoiceInput = z.infer<typeof cancelInvoiceInputSchema>;

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function isOverdue(status: string, dueDate: string | null): boolean {
  // A paid OR cancelled invoice is never overdue — a cancelled invoice carries
  // no outstanding amount (ADR-202 Phase 3).
  return status !== 'paid' && status !== 'cancelled' && !!dueDate && dueDate < todayStr();
}

// Place of Supply + tax type + the customer's legal copy come from
// lib/party-copy (plan v3 Steps 3 + 4, migration 0186). There is no home-state
// default: an unknown Place of Supply warns (warn mode) or refuses (enforce).

function rowToInvoice(r: typeof invoices.$inferSelect): InvoiceRow {
  const grandTotal = n(r.grandTotal);
  const totalPaid = n(r.totalPaid);
  const totalTds = n(r.totalTds);
  return {
    id: r.id,
    code: r.code,
    invoiceDate: r.invoiceDate,
    salesOrderId: r.salesOrderId,
    soCode: r.soCodeText,
    clientName: r.clientNameText,
    subtotal: n(r.subtotal),
    gstPercent: n(r.gstPercent),
    gstAmount: n(r.gstAmount),
    grandTotal,
    // ADR-248 (0214): NULL stored = issued before 0214 — stays null.
    roundOff: r.roundOff === null ? null : n(r.roundOff),
    totalPaid,
    totalTds,
    // Outstanding Amount — TDS / short amounts count toward settling.
    balance: grandTotal - totalPaid - totalTds,
    status: r.status,
    dueDate: r.dueDate,
    overdue: isOverdue(r.status, r.dueDate),
  };
}

// Money-hiding for L1 Viewers ("Can See Price"). Invoices ride the Sales
// department's price permission (so_create): a viewer who can't see SO prices
// can't see the money on the invoices raised from them.
function hideInvoiceRowMoney<
  T extends {
    subtotal: number | null;
    gstPercent: number | null;
    gstAmount: number | null;
    grandTotal: number | null;
    roundOff: number | null;
    totalPaid: number | null;
    totalTds: number | null;
    balance: number | null;
  },
>(r: T): T {
  return {
    ...r,
    subtotal: null,
    gstPercent: null,
    gstAmount: null,
    grandTotal: null,
    roundOff: null,
    totalPaid: null,
    totalTds: null,
    balance: null,
  };
}

function hideInvoiceDetailMoney(d: InvoiceDetail): InvoiceDetail {
  return {
    ...hideInvoiceRowMoney(d),
    // Also STATE it: the reader must not have to infer 'hidden' from the null.
    priceVisible: false,
    lines: d.lines.map((l) => ({ ...l, rate: null, lineAmount: null })),
    payments: d.payments.map((p) => ({ ...p, amount: null, tdsAmount: null })),
  };
}

export async function listInvoices(
  input: ListInvoicesQuery,
  user: AuthContext,
): Promise<ListInvoicesResponse> {
  const companyId = requireCompany(user);
  const showMoney = await canSeeFormPrice(user, 'invoice_create');
  // ADR-201: search + Sort & Filter run here over EVERY invoice; the screen
  // asks for one 25-row page. No `limit` → every invoice (as before).
  const sfAll = readSf(input.sf);
  const sfOpts = { canSeePrice: showMoney };
  // ADR-303 — SO No. / Internal SO No.: the invoice's own SO OR any live line's
  // (one row per invoice).
  const { docSf: sfq, lineFrag: soFrag } = liftLineFilters(sfAll, INVOICE_LINE_LIFT, sfOpts);
  const term = input.search?.trim();
  const pat = term ? `%${likeEscape(term)}%` : null;
  const where = and(
    eq(invoices.companyId, companyId),
    isNull(invoices.deletedAt),
    pat
      ? sql`(${invoices.code} ILIKE ${pat} ESCAPE '\\'
          OR COALESCE(${invoices.soCodeText}, '') ILIKE ${pat} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM public.sales_orders iso
            WHERE iso.id = ${invoices.salesOrderId}
              AND iso.internal_so_no ILIKE ${pat} ESCAPE '\\'
          )
          OR COALESCE(${invoices.clientNameText}, '') ILIKE ${pat} ESCAPE '\\'
          -- ADR-303 — an item code / name on ANY live line finds the invoice.
          OR EXISTS (
            SELECT 1 FROM public.invoice_lines il_q
            WHERE il_q.invoice_id = ${invoices.id} AND il_q.deleted_at IS NULL
              AND (COALESCE(il_q.item_code_text, '') ILIKE ${pat} ESCAPE '\\'
                OR il_q.item_name ILIKE ${pat} ESCAPE '\\')
          ))`
      : undefined,
    sql`TRUE ${sfWhere(INVOICE_SF_COLUMNS, sfq, sfOpts)} ${soFrag}`,
  );
  // ADR-318 — newest created first; ends on id so a page never skips / repeats an invoice.
  const order = sfOrderBy(INVOICE_SF_COLUMNS, sfAll, sql`${newestFirst('invoices')}`, sfOpts);
  const today = todayStr();
  return withUserContext(user, async (tx) => {
    const base = tx
      .select()
      .from(invoices)
      .where(where)
      .orderBy(order)
      .offset(input.offset ?? 0);
    const rows = input.limit !== undefined ? await base.limit(input.limit) : await base;
    // ADR-207 — each listed invoice's SO Internal SO No., read live off the SO.
    const soIds = [...new Set(rows.map((r) => r.salesOrderId))];
    const internalRows = soIds.length
      ? await tx
          .select({ id: salesOrders.id, internal: salesOrders.internalSoNo })
          .from(salesOrders)
          .where(inArray(salesOrders.id, soIds))
      : [];
    const internalBySo = new Map(internalRows.map((r) => [r.id, r.internal]));
    // ADR-303 — Lines / Created By / "+n" other SOs, one read for the page.
    const extras = await readInvoiceListExtras(
      tx,
      rows.map((r) => r.id),
    );
    const list = rows.map((r) => {
      const x = extras.get(r.id);
      return {
        ...rowToInvoice(r),
        soInternalNo: internalBySo.get(r.salesOrderId) ?? null,
        lineCount: x?.lineCount ?? 0,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
        createdByName: x?.createdByName ?? null,
        extraSoCount: x?.extraSoCount ?? 0,
      };
    });

    // The strip and the total — one query over every matching invoice, with
    // the same rules as rowToInvoice (overdue = not paid and past due).
    // TDS / short amounts settle invoices without being money received, so
    // they come off Outstanding Amount but are not added to Total Received.
    // The ONE overdue / balance rule (lib/invoice-overdue.ts) — the home's
    // Finance check reads the same fragments.
    const overdue = invoiceOverdueSql(sql`${today}`);
    const [agg] = await tx
      .select({
        total: sql<number>`count(*)::int`,
        totalInvoiced: sql<string>`COALESCE(sum(${invoices.grandTotal}), 0)`,
        totalReceived: sql<string>`COALESCE(sum(${invoices.totalPaid}), 0)`,
        totalTds: sql<string>`COALESCE(sum(${invoices.totalTds}), 0)`,
        overdueAmount: sql<string>`COALESCE(sum(CASE WHEN ${overdue} THEN ${invoiceBalanceSql()} ELSE 0 END), 0)`,
        overdueCount: sql<number>`count(*) FILTER (WHERE ${overdue})::int`,
        unpaidCount: sql<number>`count(*) FILTER (WHERE ${invoices.status} = 'unpaid')::int`,
        partialCount: sql<number>`count(*) FILTER (WHERE ${invoices.status} = 'partial')::int`,
        paidCount: sql<number>`count(*) FILTER (WHERE ${invoices.status} = 'paid')::int`,
      })
      .from(invoices)
      .where(where);
    const summary = {
      totalInvoiced: n(agg?.totalInvoiced ?? 0),
      totalReceived: n(agg?.totalReceived ?? 0),
      outstanding: n(agg?.totalInvoiced ?? 0) - n(agg?.totalReceived ?? 0) - n(agg?.totalTds ?? 0),
      overdueAmount: n(agg?.overdueAmount ?? 0),
      overdueCount: Number(agg?.overdueCount ?? 0),
      unpaidCount: Number(agg?.unpaidCount ?? 0),
      partialCount: Number(agg?.partialCount ?? 0),
      paidCount: Number(agg?.paidCount ?? 0),
    };
    const total = Number(agg?.total ?? 0);

    if (!showMoney) {
      return {
        priceVisible: false,
        invoices: list.map(hideInvoiceRowMoney),
        total,
        summary: {
          ...summary,
          totalInvoiced: null,
          totalReceived: null,
          outstanding: null,
          overdueAmount: null,
        },
      };
    }
    return { invoices: list, total, summary, priceVisible: true };
  });
}

async function getInvoiceInternal(
  tx: DbTransaction,
  id: string,
  companyId: string,
): Promise<InvoiceDetail> {
  const rows = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.companyId, companyId), isNull(invoices.deletedAt)))
    .limit(1);
  const inv = rows[0];
  if (!inv) throw new NotFoundError('Invoice not found. Refresh the page.');

  // An invoice is a legal document: line code/name are FROZEN at invoice time
  // in the snapshot columns (item_code_text / item_name). We read them directly
  // and do NOT join the live items master — a later rename/edit of the master
  // must never mutate an already-issued invoice.
  const lineRows = await tx
    .select({
      id: invoiceLines.id,
      lineNo: invoiceLines.lineNo,
      itemCodeText: invoiceLines.itemCodeText,
      itemNameText: invoiceLines.itemName,
      qty: invoiceLines.qty,
      rate: invoiceLines.rate,
      lineAmount: invoiceLines.lineAmount,
      // The customer's drawing revision, off the SO line this invoice line was
      // raised against. The one exception to the freeze rule above, and not a
      // choice: no snapshot column for it exists, so the SO line is the only
      // place it can be read. It is NOT items.revision, which describes the
      // item master and would print a different, plausible-looking number.
      //
      // Cast to text on purpose. The contract types it as a string, and the
      // column is only text on a database that has had migration 0119; on one
      // that has not it is still the old integer, and a bare select would hand
      // the UI a number wearing a string type. The cast is a no-op once 0119 is
      // in.
      // ADR-289 — the Rev STORED on the invoice line first; the live SO line
      // text only for a line made before 0247 that the backfill left NULL.
      itemRevision: sql<string | null>`COALESCE(
        ${drawingRevOf(invoiceLines.itemRevisionId)},
        ${salesOrderLines.revision}::text)`,
      // POL — the line number printed on the CUSTOMER's own purchase order,
      // off the SAME SO line as the revision above. Not our SO line number.
      // Null when this invoice line has no SO line behind it.
      clientPoLineNo: salesOrderLines.clientPoLineNo,
      // Unit for the printed UOM column: the SO line's (what the customer
      // ordered in), else the item master's. Display only, not frozen.
      uom: sql<string | null>`COALESCE(${salesOrderLines.uom}::text, ${items.uom}::text)`,
      // HSN off the item master for the tax-invoice print (A4). Display only.
      hsnCode: items.hsnCode,
      // The item master's name NOW — screen only ("Master: …" when it
      // differs from the invoice's own frozen name). Never printed.
      masterItemName: items.name,
    })
    .from(invoiceLines)
    // LEFT, never inner: invoice_lines.sales_order_line_id is nullable, and a
    // line with no SO behind it must still come back — with a null revision.
    .leftJoin(salesOrderLines, eq(salesOrderLines.id, invoiceLines.salesOrderLineId))
    .leftJoin(items, eq(items.id, invoiceLines.itemId))
    .where(and(eq(invoiceLines.invoiceId, id), isNull(invoiceLines.deletedAt)))
    .orderBy(asc(invoiceLines.lineNo));
  const lines: InvoiceLineRow[] = lineRows.map((l) => ({
    id: l.id,
    lineNo: l.lineNo,
    itemCode: l.itemCodeText,
    itemRevision: l.itemRevision ?? null,
    clientPoLineNo: l.clientPoLineNo ?? null,
    uom: l.uom ?? null,
    hsnCode: l.hsnCode ?? null,
    itemCodeText: l.itemCodeText,
    itemName: l.itemNameText,
    masterItemName: l.masterItemName ?? null,
    qty: l.qty,
    rate: n(l.rate),
    lineAmount: n(l.lineAmount),
  }));

  const payRows = await tx
    .select()
    .from(invoicePayments)
    .where(and(eq(invoicePayments.invoiceId, id), isNull(invoicePayments.deletedAt)))
    .orderBy(asc(invoicePayments.paymentDate));
  const payments: InvoicePaymentRow[] = payRows.map((p) => ({
    id: p.id,
    paymentDate: p.paymentDate,
    amount: n(p.amount),
    tdsAmount: n(p.tdsAmount),
    mode: p.mode,
    refNo: p.refNo,
    notes: p.notes,
  }));

  // The customer's PO number off the SO this invoice bills, for the print.
  const soRows = await tx
    .select({ clientPoNo: salesOrders.clientPoNo, internalSoNo: salesOrders.internalSoNo })
    .from(salesOrders)
    .where(eq(salesOrders.id, inv.salesOrderId))
    .limit(1);

  // The customer's billing address for the print (A1): the invoice's own
  // legal copy (0186, plan D7). Only an invoice with no copy (clientCopyAt
  // NULL — raised by code older than 0186) reads the live customer master.
  const addrRows =
    !inv.clientCopyAt && inv.clientId
      ? await tx
          .select({
            addressLine1: clients.addressLine1,
            city: clients.city,
            state: clients.state,
            stateCode: clients.stateCode,
            pincode: clients.pincode,
          })
          .from(clients)
          .where(and(eq(clients.id, inv.clientId), eq(clients.companyId, companyId)))
          .limit(1)
      : [];
  const addr = inv.clientCopyAt
    ? {
        addressLine1: inv.clientAddressLine1,
        city: inv.clientCity,
        state: inv.clientState,
        stateCode: inv.clientStateCode,
        pincode: inv.clientPincode,
      }
    : addrRows[0];

  // ADR-202 Phase 3 — the canceller's name for the cancelled banner.
  const cancellerRows = inv.cancelledBy
    ? await tx
        .select({ name: users.fullName })
        .from(users)
        .where(eq(users.id, inv.cancelledBy))
        .limit(1)
    : [];

  return {
    ...rowToInvoice(inv),
    soInternalNo: soRows[0]?.internalSoNo ?? null,
    cancelledAt: inv.cancelledAt ? new Date(inv.cancelledAt).toISOString() : null,
    cancelledBy: cancellerRows[0]?.name ?? null,
    cancelReason: inv.cancelReason ?? null,
    clientCode: inv.clientCodeText,
    clientGst: inv.clientGstText,
    clientAddressLine1: addr?.addressLine1 ?? null,
    clientCity: addr?.city ?? null,
    clientState: addr?.state ?? null,
    clientStateCode: addr?.stateCode ?? null,
    clientPincode: addr?.pincode ?? null,
    placeOfSupply: inv.placeOfSupply ?? null,
    paymentTermsDays: inv.paymentTermsDays,
    taxType: inv.taxType === 'sgst_cgst' || inv.taxType === 'igst' ? inv.taxType : null,
    remarks: inv.remarks,
    clientPoNo: soRows[0]?.clientPoNo ?? null,
    lines,
    payments,
  };
}

export async function getInvoice(id: string, user: AuthContext): Promise<InvoiceDetail> {
  const companyId = requireCompany(user);
  const showMoney = await canSeeFormPrice(user, 'invoice_create');
  return withUserContext(user, async (tx) => {
    const detail = await getInvoiceInternal(tx, id, companyId);
    return showMoney ? detail : hideInvoiceDetailMoney(detail);
  });
}

/**
 * Read-only document-traceability for an invoice. An invoice is a leaf document
 * (nothing is generated FROM it), so downstream is always empty. Upstream links:
 *   - invoices.sales_order_id → sales_orders (the SO the invoice bills against)
 *   - invoices.client_id      → clients (the billed customer) [MASTER]
 * Both FKs are nullable; a null FK omits that row. Company-scoped + soft-delete
 * filtered inside a single withUserContext tx (RLS company isolation applied).
 */
export async function getInvoiceRelated(
  id: string,
  user: AuthContext,
): Promise<DocumentTraceability> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const headers = await tx
      .select({
        id: invoices.id,
        code: invoices.code,
        invoiceDate: invoices.invoiceDate,
        status: invoices.status,
        salesOrderId: invoices.salesOrderId,
        clientId: invoices.clientId,
      })
      .from(invoices)
      .where(
        and(eq(invoices.id, id), eq(invoices.companyId, companyId), isNull(invoices.deletedAt)),
      )
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('Invoice not found. Refresh the page.');

    // ── Upstream: sales order this invoice bills against ────────────────────
    const soRows = header.salesOrderId
      ? await tx
          .select({
            id: salesOrders.id,
            // ADR-207: "IN-SO-x · SO-y" (just the SO No. when no Internal SO No.).
            code: sql<string>`${salesOrders.code} || COALESCE(' · ' || ${salesOrders.internalSoNo}, '')`,
            status: salesOrders.status,
            date: salesOrders.soDate,
          })
          .from(salesOrders)
          .where(
            and(
              eq(salesOrders.id, header.salesOrderId),
              eq(salesOrders.companyId, companyId),
              isNull(salesOrders.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const so = soRows[0] ?? null;

    // ── Upstream: billed client (master) ────────────────────────────────────
    const clientRows = header.clientId
      ? await tx
          .select({ id: clients.id, code: clients.code, name: clients.name })
          .from(clients)
          .where(
            and(
              eq(clients.id, header.clientId),
              eq(clients.companyId, companyId),
              isNull(clients.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const client = clientRows[0] ?? null;

    // The SO row names the SO lines this invoice bills, not the whole order.
    const billedLines = await tx
      .select({ id: invoiceLines.salesOrderLineId })
      .from(invoiceLines)
      .where(
        and(
          eq(invoiceLines.invoiceId, id),
          eq(invoiceLines.companyId, companyId),
          isNull(invoiceLines.deletedAt),
        ),
      );
    const soItems = await loadRelatedItems(
      tx,
      'so',
      soRows.map((r) => r.id),
      { column: 'id', ids: billedLines.map((r) => r.id) },
    );
    const invoiceItems = (await loadRelatedItems(tx, 'invoice', [id])).get(id) ?? [];

    const soSection = section(
      'sales-order',
      'Sales Order',
      '📄',
      'sales-order',
      so
        ? [
            {
              id: so.id,
              code: so.code,
              status: so.status,
              date: toIsoDate(so.date),
              linkId: null,
              label: null,
            },
          ]
        : [],
      { items: soItems },
    );
    const clientSection = section(
      'client',
      'Client',
      '👤',
      'client',
      client
        ? [
            {
              id: client.id,
              code: client.code,
              status: null,
              date: null,
              linkId: null,
              label: client.name,
            },
          ]
        : [],
      { noItems: 'party', codeHeading: 'Customer Code', labelHeading: 'Customer' },
    );

    const upstream = [soSection, clientSection, itemSection('item', 'Items', '📦', invoiceItems)];
    const downstream: DocumentTraceability['downstream'] = [];
    return {
      self: { module: 'invoices', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: toIsoDate(header.invoiceDate),
          label: 'Invoice created',
          code: header.code,
          routeKind: 'invoice',
          linkId: id,
          items: invoiceItems,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}

type InvLineRow = {
  so_line_id: string;
  line_no: number;
  item_code: string | null;
  item_revision: string | null;
  client_po_line_no: string | null;
  item_name: string;
  order_qty: string | number;
  dispatched_qty: string | number;
  rate: string | number;
  invoiced_qty: string | number;
};

async function loadInvoiceableLines(
  tx: DbTransaction,
  companyId: string,
  soId: string,
): Promise<InvoiceableLine[]> {
  const cid = `'${companyId}'::uuid`;
  const sid = `'${soId}'::uuid`;
  const res = await tx.execute(
    sql.raw(`
        SELECT sol.id AS so_line_id, sol.line_no,
          COALESCE(i.code, sol.item_code_text) AS item_code,
          -- The customer's drawing revision, typed on this SO line itself. Cast
          -- to text because the contract types it as a string and the column is
          -- only text on a database that has had migration 0119 — without the
          -- cast a pre-0119 database hands the UI a number. Never i.revision:
          -- that is a different column, about the item rather than the order.
          sol.revision::text AS item_revision,
          -- POL — the line number on the CUSTOMER's own purchase order for this
          -- SO line. Never sol.line_no, which is OUR line number.
          sol.client_po_line_no AS client_po_line_no,
          sol.part_name AS item_name, sol.order_qty, sol.dispatched_qty, sol.rate,
          COALESCE((
            SELECT SUM(il.qty) FROM invoice_lines il
            JOIN invoices inv ON inv.id = il.invoice_id
            -- A cancelled invoice (ADR-202 Phase 3) no longer bills its qty, so
            -- the To Invoice figure frees it for the reissue (cancel-and-reissue).
            WHERE il.sales_order_line_id = sol.id AND inv.deleted_at IS NULL
              AND inv.status <> 'cancelled' AND il.deleted_at IS NULL
          ), 0) AS invoiced_qty
        FROM sales_order_lines sol
        LEFT JOIN items i ON i.id = sol.item_id AND i.deleted_at IS NULL
        WHERE sol.sales_order_id = ${sid} AND sol.company_id = ${cid} AND sol.deleted_at IS NULL
        ORDER BY sol.line_no
      `),
  );
  return (res as unknown as InvLineRow[]).map((r) => {
    const dispatched = Math.round(n(r.dispatched_qty));
    const invoiced = Math.round(n(r.invoiced_qty));
    return {
      salesOrderLineId: r.so_line_id,
      lineNo: Number(r.line_no) || 0,
      itemCode: r.item_code,
      itemRevision: r.item_revision ?? null,
      clientPoLineNo: r.client_po_line_no ?? null,
      itemName: r.item_name,
      orderQty: Math.round(n(r.order_qty)),
      dispatchedQty: dispatched,
      invoicedQty: invoiced,
      availableQty: Math.max(0, dispatched - invoiced),
      rate: n(r.rate),
    };
  });
}

export async function getInvoiceableSo(
  soId: string,
  user: AuthContext,
): Promise<InvoiceableSoResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const soRows = await tx
      .select({
        id: salesOrders.id,
        code: salesOrders.code,
        internalSoNo: salesOrders.internalSoNo,
        customer: salesOrders.customerName,
        clientId: salesOrders.clientId,
        clientGst: clients.gstNumber,
        gstPercent: salesOrders.gstPercent,
        paymentDays: clients.paymentDays,
      })
      .from(salesOrders)
      .leftJoin(clients, eq(clients.id, salesOrders.clientId))
      .where(
        and(
          eq(salesOrders.id, soId),
          eq(salesOrders.companyId, companyId),
          isNull(salesOrders.deletedAt),
        ),
      )
      .limit(1);
    const so = soRows[0];
    if (!so) throw new NotFoundError('SO not found. Refresh the page.');
    const lines = await loadInvoiceableLines(tx, companyId, soId);
    // Preview only (never refuses): the save re-decides and, in enforce mode,
    // refuses an unknown Place of Supply.
    const supply = await decideSupply(
      tx,
      companyId,
      await loadClientForCopy(tx, so.clientId, companyId),
      { forSave: false },
    );
    return {
      salesOrderId: so.id,
      soCode: so.code,
      soInternalNo: so.internalSoNo,
      customer: so.customer,
      // The SO's customer — the create screen reads GSTIN + Address from it.
      clientId: so.clientId ?? null,
      clientGst: so.clientGst ?? null,
      // ADR-188: the invoice form's defaults come from upstream — GST % from
      // the SO, Payment Terms from the customer's Payment Days.
      gstPercent: n(so.gstPercent),
      paymentDays: so.paymentDays ?? null,
      taxType: supply.taxType,
      placeOfSupply: supply.placeOfSupply,
      lines,
    };
  });
}

async function nextInvoiceCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering this series (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'invoices');
  const rows = await tx
    .select({ code: invoices.code })
    .from(invoices)
    .where(eq(invoices.companyId, companyId));
  let max = 0;
  for (const r of rows) {
    const m = Number((r.code || '').replace(/\D/g, '')) || 0;
    if (m > max) max = m;
  }
  return `INV-${String(max + 1).padStart(4, '0')}`;
}

export async function getNextInvoiceCode(user: AuthContext): Promise<{ code: string }> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => ({ code: await nextInvoiceCode(tx, companyId) }));
}

export async function createInvoice(
  input: CreateInvoiceInput,
  user: AuthContext,
): Promise<InvoiceDetail> {
  // Phase-2 gap fix: Invoices now carries its own Finance form key. Raising an
  // invoice is `invoice_create` entry.
  await requireFormAccess(user, 'invoice_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const soRows = await tx
      .select({
        id: salesOrders.id,
        code: salesOrders.code,
        status: salesOrders.status,
        customer: salesOrders.customerName,
        clientId: salesOrders.clientId,
        clientCode: clients.code,
        clientName: clients.name,
        clientGst: clients.gstNumber,
        soGstPercent: salesOrders.gstPercent,
        clientPaymentDays: clients.paymentDays,
      })
      .from(salesOrders)
      .leftJoin(clients, eq(clients.id, salesOrders.clientId))
      .where(
        and(
          eq(salesOrders.id, input.salesOrderId),
          eq(salesOrders.companyId, companyId),
          isNull(salesOrders.deletedAt),
        ),
      )
      .limit(1);
    const so = soRows[0];
    if (!so) throw new NotFoundError('SO not found. Refresh the page.');
    // ADR-185 — a draft or cancelled order is not billed.
    assertSoAcceptsWork(so.status, so.code, 'it cannot be invoiced');
    // A new invoice to a customer switched off in the master is refused
    // (A10 inactive-master rule — 409 "Customer X is disabled", as in ERPNext).
    if (so.clientId) await assertActiveParty(tx, 'customer', so.clientId, companyId);
    // One invoice lists an SO line once: the To Invoice check below is per
    // line, so a repeated line would bill the same pieces twice.
    const seenLines = new Set<string>();
    for (const l of input.lines) {
      if (seenLines.has(l.salesOrderLineId)) {
        throw new ValidationError(
          'The same SO line is listed twice on this invoice. List it once.',
        );
      }
      seenLines.add(l.salesOrderLineId);
    }

    // ADR-185 — lock the SO lines being billed BEFORE reading what is left to
    // invoice (the dispatch path locks the same rows), so two invoices raised
    // at once cannot both pass the check and bill the same pieces twice. The
    // same read gives each line's item (stored on the invoice line) and the
    // SO rate the invoice must bill at.
    const lockedLines = (await tx.execute(sql`
      SELECT id, item_id, rate FROM public.sales_order_lines
      WHERE sales_order_id = ${so.id}::uuid AND company_id = ${companyId}::uuid
        AND deleted_at IS NULL
        AND id IN (${sql.join(
          input.lines.map((l) => sql`${l.salesOrderLineId}::uuid`),
          sql`, `,
        )})
      ORDER BY id
      FOR UPDATE
    `)) as unknown as Array<{ id: string; item_id: string | null; rate: string | number | null }>;
    const lockedById = new Map(lockedLines.map((r) => [r.id, r]));
    // ADR-235 — the status above was read before the line locks. The SO
    // cancel flips the header while it still holds these lines, so a fresh
    // read now (no header lock: that would invert line → header) sees a
    // cancel that won the race.
    const fresh = await tx
      .select({ status: salesOrders.status })
      .from(salesOrders)
      .where(and(eq(salesOrders.id, so.id), eq(salesOrders.companyId, companyId)))
      .limit(1);
    if (fresh[0]) assertSoAcceptsWork(fresh[0].status, so.code, 'it cannot be invoiced');

    // Validate qty <= available (dispatched − invoiced) per line, in-tx.
    const availLines = await loadInvoiceableLines(tx, companyId, input.salesOrderId);
    const byLine = new Map(availLines.map((l) => [l.salesOrderLineId, l]));
    for (const l of input.lines) {
      const a = byLine.get(l.salesOrderLineId);
      if (!a) throw new ValidationError(`This line is not on SO ${so.code}. Please reload the SO.`);
      if (l.qty > a.availableQty) {
        throw new ConflictError(
          `Ln ${a.lineNo} (${a.itemCode ?? a.itemName}): Qty (${l.qty}) cannot be more than To Invoice (${a.availableQty}).`,
        );
      }
      // ADR-185 — the invoice bills at the SO rate. A different price is a
      // change to the order, made (and logged) on the Sales Order first.
      const soRate = n(lockedById.get(l.salesOrderLineId)?.rate ?? null);
      if (soRate > 0 && Math.abs(l.rate - soRate) > 0.005) {
        throw new ValidationError(
          `Ln ${a.lineNo} (${a.itemCode ?? a.itemName}): Rate (${l.rate}) must be the SO rate (${soRate}). Change it on the Sales Order first.`,
        );
      }
    }

    // Defaults are decided here, not in the browser (CLAUDE.md rule 1): GST %
    // from the SO, Payment Terms from the client's Payment Days (ADR-188).
    const gstPercent = input.gstPercent ?? n(so.soGstPercent);
    const paymentTermsDays =
      input.paymentTermsDays ?? so.clientPaymentDays ?? DEFAULT_PAYMENT_TERMS_DAYS;
    // Place of Supply → Tax Type (plan D2): the customer's State (else its
    // GSTIN prefix) against the company's State; SEZ / Overseas → IGST.
    // Unknown → warn mode bills same-state (amber note on the screen),
    // enforce mode refuses. A contradicting choice is refused.
    const client = await loadClientForCopy(tx, so.clientId, companyId);
    const supply = await decideSupply(tx, companyId, client, { forSave: true });
    const taxType = assertTaxTypeMatches(input.taxType, supply);
    // Legal copy of the customer (plan D7) — the print reads it from now on.
    const copy = clientCopyValues(client);

    const lineAmounts = input.lines.map((l) => l.qty * l.rate);
    // ADR-248 — the ONE money roll-up (same as SO / JWSO / PO): paise maths,
    // CGST = GST / 2 rounded, SGST the rest, Grand Total to the rupee with a
    // stored Round-off.
    const totals = computeGstTotals({
      subtotal: lineAmounts.reduce((s, v) => s + v, 0),
      gstPercent,
      taxType,
    });
    const grand = totals.grandTotal;

    const dueDate = dueDateFrom(input.invoiceDate, paymentTermsDays);

    const code = await nextInvoiceCode(tx, companyId);
    const inserted = await tx
      .insert(invoices)
      .values({
        companyId,
        code,
        invoiceDate: input.invoiceDate,
        salesOrderId: so.id,
        soCodeText: so.code,
        clientId: so.clientId ?? null,
        clientNameText: so.clientName ?? so.customer,
        clientCodeText: so.clientCode ?? null,
        clientGstText: copy.clientGstText,
        clientAddressLine1: copy.clientAddressLine1,
        clientCity: copy.clientCity,
        clientState: copy.clientState,
        clientStateCode: copy.clientStateCode,
        clientPincode: copy.clientPincode,
        placeOfSupply: supply.placeOfSupply,
        clientCopyAt: copy.clientCopyAt,
        subtotal: String(totals.subtotal),
        gstPercent: String(gstPercent),
        gstAmount: String(totals.gstTotal),
        grandTotal: String(grand),
        roundOff: String(totals.roundOff),
        totalPaid: '0',
        taxType,
        paymentTermsDays,
        dueDate,
        status: 'unpaid',
        remarks: input.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = inserted[0]!;

    let lineNo = 1;
    for (let i = 0; i < input.lines.length; i++) {
      const l = input.lines[i]!;
      const a = byLine.get(l.salesOrderLineId)!;
      await tx.insert(invoiceLines).values({
        companyId,
        invoiceId: header.id,
        lineNo: lineNo++,
        // ADR-185 — the item is stored (it was always null), read off the SO line.
        itemId: lockedById.get(l.salesOrderLineId)?.item_id ?? null,
        itemCodeText: a.itemCode,
        itemName: a.itemName,
        qty: l.qty,
        rate: String(l.rate),
        lineAmount: String(lineAmounts[i] ?? 0),
        salesOrderLineId: l.salesOrderLineId,
        // ADR-289 — the Rev invoiced, kept on the line. An invoice line names no
        // dispatch line, so it covers the SO line's dispatched pieces in
        // dispatch order (first in, first billed): the window from what live
        // invoices already billed (a.invoicedQty) up to that + this qty. The
        // Rev those dispatch lines shipped when they are ONE Rev; otherwise
        // NULL (same rule as the 0247 backfill) — never the SO line's Rev now.
        itemRevisionId: sql<string | null>`(
          SELECT CASE WHEN COUNT(*) > 0
                       AND COUNT(*) FILTER (WHERE w.item_revision_id IS NULL) = 0
                       AND COUNT(DISTINCT w.item_revision_id) = 1
                      THEN MIN(w.item_revision_id::text)::uuid END
            FROM (
              SELECT cdl.item_revision_id,
                     SUM(cdl.qty) OVER (ORDER BY cd.dispatch_date, cd.created_at, cd.code,
                                                 cdl.line_no, cdl.id) AS upto,
                     cdl.qty
                FROM public.customer_dispatch_lines cdl
                JOIN public.customer_dispatches cd
                  ON cd.id = cdl.customer_dispatch_id AND cd.deleted_at IS NULL
               WHERE cdl.company_id = ${companyId}::uuid
                 AND cdl.sales_order_line_id = ${l.salesOrderLineId}::uuid
                 AND cdl.deleted_at IS NULL) w
           WHERE w.upto > ${a.invoicedQty}
             AND w.upto - w.qty < ${a.invoicedQty + l.qty})`,
        createdBy: user.id,
        updatedBy: user.id,
      });
    }

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'Invoice',
        entityId: header.id,
        refId: code,
        qty: input.lines.reduce((sum, l) => sum + l.qty, 0),
        detail: `${code} — ${so.code} ₹${grand.toFixed(0)}`,
      },
      companyId,
      user,
    );

    return getInvoiceInternal(tx, header.id, companyId);
  });
}

export async function addPayment(
  invoiceId: string,
  input: AddPaymentInput,
  user: AuthContext,
): Promise<InvoiceDetail> {
  // Recording a payment is a Finance data-entry action against the invoice.
  await requireFormAccess(user, 'invoice_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const rows = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, invoiceId),
          eq(invoices.companyId, companyId),
          isNull(invoices.deletedAt),
        ),
      )
      .limit(1)
      // ADR-185 — lock the invoice: two payments entered at once must not both
      // read the same balance and over-pay it.
      .for('update');
    const inv = rows[0];
    if (!inv) throw new NotFoundError('Invoice not found. Refresh the page.');
    // ADR-235 — a payment would turn a pending cancel into one that can't run.
    await assertNoPendingCancel(tx, 'invoice', inv.id);

    const grand = n(inv.grandTotal);
    const paid = n(inv.totalPaid);
    const tds = n(inv.totalTds);
    const balance = grand - paid - tds;
    const tdsAmount = input.tdsAmount ?? 0;
    if (input.amount <= 0 && tdsAmount <= 0) {
      throw new ValidationError('Enter an Amount or a TDS / Short Amount.');
    }
    const settles = input.amount + tdsAmount;
    if (settles > balance + 0.01) {
      throw new ConflictError(
        tdsAmount > 0
          ? `Amount (₹${input.amount}) + TDS / Short Amount (₹${tdsAmount}) cannot be more than Outstanding Amount (₹${balance.toFixed(2)}).`
          : `Amount (₹${input.amount}) cannot be more than Outstanding Amount (₹${balance.toFixed(2)}).`,
      );
    }

    await tx.insert(invoicePayments).values({
      companyId,
      invoiceId,
      paymentDate: input.paymentDate,
      amount: String(input.amount),
      tdsAmount: String(tdsAmount),
      mode: input.mode,
      refNo: input.refNo ?? null,
      notes: input.notes ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    });

    const newPaid = paid + input.amount;
    const newTds = tds + tdsAmount;
    // Paid once money received + TDS / short amount cover the invoice.
    const settled = newPaid + newTds;
    const newStatus = settled >= grand - 0.01 ? 'paid' : settled > 0 ? 'partial' : 'unpaid';
    await tx
      .update(invoices)
      .set({
        totalPaid: String(newPaid),
        totalTds: String(newTds),
        status: newStatus,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, invoiceId));

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Payment,
        entity: 'Invoice',
        entityId: inv.id,
        detail:
          `${inv.code} — ₹${input.amount.toFixed(0)} via ${input.mode}` +
          (tdsAmount > 0 ? ` + TDS / short ₹${tdsAmount.toFixed(0)}` : ''),
        refId: inv.code,
      },
      companyId,
      user,
    );

    return getInvoiceInternal(tx, invoiceId, companyId);
  });
}

// ADR-202 Phase 3 — cancel an invoice (cancel-and-reissue).
//
// An invoice is a statutory GST document, so a correction is NOT an edit: it is
// a reason-logged CANCEL, mirroring the JW invoice (ADR-194, cancelJwInvoiceTx).
// The INV-#### series is NEVER renumbered or deleted — the cancelled row is kept
// so the number series stays intact. No stock moves (an invoice moves no stock).
// ADR-235: the only way in is an approved Cancel Request
// (modules/cancel-requests) — the Edit tick requests, the Approve tick approves.
// Refused if a payment has been recorded (reverse the receipts first) and
// refused on a double-cancel.

/** Read the invoice row; `forUpdate` locks it (request / approve), the preview
 *  reads without a lock. */
export async function lockInvoiceForCancel(
  tx: DbTransaction,
  companyId: string,
  id: string,
  forUpdate: boolean,
): Promise<typeof invoices.$inferSelect | null> {
  const q = tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.companyId, companyId), isNull(invoices.deletedAt)))
    .limit(1);
  const rows = forUpdate ? await q.for('update') : await q;
  return rows[0] ?? null;
}

/**
 * THE invoice cancel refusal rule (one place — the worker and the Cancel
 * preview both call it): any payment row, or a Paid amount, blocks. A payment
 * row with only TDS / short amount (amount 0) counts too.
 */
export async function invoiceCancelBlockers(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<CancelBlocker[]> {
  const rows = (await tx.execute(sql`
    SELECT inv.code, COALESCE(inv.total_paid, 0)::float AS paid,
      p.id AS "paymentId", p.payment_date::text AS "paymentDate", p.mode, p.ref_no AS "refNo"
    FROM public.invoices inv
    LEFT JOIN public.invoice_payments p ON p.invoice_id = inv.id AND p.deleted_at IS NULL
    WHERE inv.id = ${id}::uuid AND inv.company_id = ${companyId}::uuid
    ORDER BY p.payment_date, p.created_at
  `)) as unknown as Array<{
    code: string;
    paid: number;
    paymentId: string | null;
    paymentDate: string | null;
    mode: string | null;
    refNo: string | null;
  }>;
  const href = `/invoices/${id}`;
  const out: CancelBlocker[] = rows
    .filter((r) => r.paymentId)
    .map((r) => ({
      docLabel: 'Payment',
      docNo: r.refNo?.trim() || (r.paymentDate ?? ''),
      href,
      reason: `received ${r.paymentDate ?? ''}${r.mode ? ` (${r.mode})` : ''} — reverse the receipt first`,
    }));
  const head = rows[0];
  if (out.length === 0 && head && Number(head.paid) > 0) {
    out.push({
      docLabel: 'Invoice',
      docNo: head.code,
      href,
      reason: 'shows a Paid amount — reverse the receipts first',
    });
  }
  return out;
}

/**
 * The ONE invoice cancel writer, run only by an approved Cancel Request
 * (ADR-235). In-tx body, no rights check — the Cancel Request checks the ticks.
 * Row lock first, refusal rule, conditional status write, activity log.
 */
export async function cancelInvoiceTx(
  tx: DbTransaction,
  companyId: string,
  id: string,
  rawReason: string,
  user: AuthContext,
): Promise<void> {
  const userId = user.id;
  const reason = rawReason.trim();
  if (!reason) throw new ValidationError('Reason is required to cancel an invoice.');

  // Cancel once. Lock the invoice row FIRST so a second cancel waits here,
  // reads 'cancelled' and is refused (never credits the series twice). A
  // payment also locks this row first (addPayment), so the rule below is
  // checked against a settled set of payments.
  const inv = await lockInvoiceForCancel(tx, companyId, id, true);
  if (!inv) throw new NotFoundError('Invoice not found. Refresh the page.');
  if (inv.status === 'cancelled') {
    throw new ConflictError(
      `Invoice ${inv.code} is already Cancelled — someone else may have cancelled it just now. Reload the page.`,
    );
  }
  const blockers = await invoiceCancelBlockers(tx, companyId, inv.id);
  if (blockers.length > 0) {
    throw new ConflictError(blockerRefusal(inv.code, blockers), { blockers });
  }

  // S2 (CLAUDE.md §20) — conditional status write: refuse if the status moved
  // under us (0 rows updated → someone else got there first).
  const updated = await tx
    .update(invoices)
    .set({
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledBy: userId,
      cancelReason: reason,
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(and(eq(invoices.id, inv.id), ne(invoices.status, 'cancelled')))
    .returning({ id: invoices.id });
  if (!updated[0]) throw changedByOtherError(`Invoice ${inv.code}`);

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Cancel,
      entity: 'Invoice',
      entityId: inv.id,
      refId: inv.code,
      reason,
      detail: `${inv.code} cancelled — ${inv.soCodeText ?? ''}`,
    },
    companyId,
    user,
  );
}
