// Invoice shared schemas (migration 0050). Full tax-invoice with payment
// tracking. Create is gated on dispatched − invoiced qty per SO line. Mirror of
// legacy renderInvoices / _createInvoice / _addPayment / _printInvoice.

import { z } from 'zod';
import { INVOICE_STATUSES } from '../enums/invoice-status';
import { sfRawParamSchema } from './list-query';
import { servicePoTaxTypeSchema } from './service-po';

/** How an invoice's GST splits: 'sgst_cgst' (same state — half SGST, half
 *  CGST) or 'igst' (inter-state). The same two codes the JW invoice, the PO and
 *  the service PO store (migration 0171). Totals do not depend on it. */
export const invoiceTaxTypeSchema = servicePoTaxTypeSchema;
export type InvoiceTaxType = z.infer<typeof invoiceTaxTypeSchema>;

// An invoiceable SO line for a chosen SO (the create form).
export const invoiceableLineSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  lineNo: z.number().int(),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision typed on this very SO line
   *  (sales_order_lines.revision, migration 0119) — a fact about the order's
   *  drawing, never about the item, so it is read from the SO line and never
   *  from items.revision, which is a different column and would be a
   *  plausible-looking lie. Null is correct and must render as the bare code:
   *  a database that has not had 0119 applied, or a line whose revision was
   *  never captured, has nothing true to print after the slash. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to, shown beside the item code on every downstream document (user rule,
   *  2026-09-23). Null when no SO line sits behind the row. Read-only — the
   *  Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  itemName: z.string(),
  orderQty: z.number().int().nonnegative(),
  dispatchedQty: z.number().int().nonnegative(),
  invoicedQty: z.number().int().nonnegative(),
  availableQty: z.number().int().nonnegative(), // dispatched − invoiced
  rate: z.number().nonnegative(),
});
export type InvoiceableLine = z.infer<typeof invoiceableLineSchema>;

export const invoiceableSoResponseSchema = z.object({
  salesOrderId: z.string().uuid(),
  soCode: z.string(),
  /** ADR-207 — the SO's Internal SO No. (sales_orders.internal_so_no), read live. */
  soInternalNo: z.string().nullable().optional(),
  customer: z.string().nullable(),
  /** The SO's customer (sales_orders.client_id) — the create screen reads its
   *  GSTIN + Address read-only from the customer master. */
  clientId: z.string().uuid().nullable(),
  clientGst: z.string().nullable(),
  /** The SO's GST % (sales_orders.gst_percent) — the new invoice's default
   *  GST %, never a hard-coded 18 (ADR-188). */
  gstPercent: z.number().nonnegative(),
  /** The customer's Payment Days (clients.payment_days) — the new invoice's
   *  default Payment Terms. Null when the customer has none set (ADR-188). */
  paymentDays: z.number().int().nonnegative().nullable(),
  /** The new invoice's Tax Type, decided by the server from the Place of
   *  Supply (0186, plan D2): IGST when it differs from the company's State (or
   *  the customer is SEZ / Overseas), else SGST + CGST. */
  taxType: invoiceTaxTypeSchema,
  /** Place of Supply — the customer's State Code, else its GSTIN's first two
   *  digits. Null = unknown: warn mode bills as same-state and the screen shows
   *  an amber note; enforce mode refuses the save. */
  placeOfSupply: z.string().nullable().default(null),
  lines: z.array(invoiceableLineSchema),
});
export type InvoiceableSoResponse = z.infer<typeof invoiceableSoResponseSchema>;

export const createInvoiceInputSchema = z.object({
  salesOrderId: z.string().uuid(),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // Omitted → the server decides: the client's Payment Days (else 45) and
  // the SO's GST %.
  paymentTermsDays: z.coerce.number().int().nonnegative().optional(),
  gstPercent: z.coerce.number().nonnegative().max(100).optional(),
  /** Omitted → the server decides from the Place of Supply. A different
   *  choice is refused while the Place of Supply is known (0186). */
  taxType: invoiceTaxTypeSchema.optional(),
  remarks: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        salesOrderLineId: z.string().uuid(),
        qty: z.coerce.number().int().positive(),
        rate: z.coerce.number().nonnegative(),
      }),
    )
    .min(1, 'At least one line with qty > 0 is required'),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceInputSchema>;

/** ADR-185 — how a payment arrived: the fixed list the invoice screen offers,
 *  now enforced by the server so the register can be summed by mode. Rows
 *  stored before keep their free text (the read shape stays a string). */
export const PAYMENT_MODES = ['NEFT', 'RTGS', 'Cheque', 'Cash', 'UPI', 'Other'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const addPaymentInputSchema = z.object({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Money received. May be 0 when the row only records a TDS / short amount. */
  amount: z.coerce.number().nonnegative(),
  /** TDS / short amount the customer deducted (migration 0171). Counts toward
   *  settling the invoice. The server refuses a row where both are 0. */
  tdsAmount: z.coerce.number().nonnegative().default(0),
  mode: z.enum(PAYMENT_MODES).default('NEFT'),
  refNo: z.string().max(128).optional(),
  notes: z.string().max(500).optional(),
});
export type AddPaymentInput = z.infer<typeof addPaymentInputSchema>;

export const invoiceLineRowSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number().int(),
  // Resolved from the live items master (LEFT JOIN); null when unlinked/deleted.
  itemCode: z.string().nullable(),
  /** The customer's drawing revision, read live off the SO line this invoice
   *  line was raised against (invoice_lines.sales_order_line_id →
   *  sales_order_lines.revision, migration 0119). Unlike the code and name
   *  beside it, the revision has no snapshot column to freeze at invoice time,
   *  so the SO line is the only place it can be read from — it is deliberately
   *  NOT items.revision, a different column describing the item master.
   *
   *  Null is correct and must render as the bare code, with no slash and no
   *  placeholder: an invoice line with no SO line behind it (the join is a LEFT
   *  JOIN, and the FK is nullable) genuinely has no drawing revision to state. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to, shown beside the item code on every downstream document (user rule,
   *  2026-09-23). Null when no SO line sits behind the row. Read-only — the
   *  Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  /** Unit for the printed UOM column: the SO line's unit, else the item
   *  master's (items.uom). Null when neither exists; the print leaves it blank. */
  uom: z.string().nullable().default(null),
  /** HSN code off the item master (items.hsn_code) — printed on the tax
   *  invoice (A4). Display only, not frozen; null when the item has none. */
  hsnCode: z.string().nullable().optional(),
  // Stored snapshot fallback captured at invoice creation.
  itemCodeText: z.string().nullable(),
  itemName: z.string(),
  /** The item master's name now (items.name) — the screen shows it beside
   *  the invoice's own Item Name as a grey "Master: ..." when they differ.
   *  Never printed: the invoice keeps its own name. */
  masterItemName: z.string().nullable().optional(),
  qty: z.number().int(),
  // Money — NULL when the viewer's access hides prices.
  rate: z.number().nonnegative().nullable(),
  lineAmount: z.number().nonnegative().nullable(),
});
export type InvoiceLineRow = z.infer<typeof invoiceLineRowSchema>;

export const invoicePaymentRowSchema = z.object({
  id: z.string().uuid(),
  paymentDate: z.string(),
  amount: z.number().nonnegative().nullable(), // NULL when prices hidden
  /** TDS / short amount deducted on this payment. NULL when prices hidden. */
  tdsAmount: z.number().nonnegative().nullable().default(0),
  mode: z.string(),
  refNo: z.string().nullable(),
  notes: z.string().nullable(),
});
export type InvoicePaymentRow = z.infer<typeof invoicePaymentRowSchema>;

export const invoiceRowSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  invoiceDate: z.string(),
  salesOrderId: z.string().uuid(),
  soCode: z.string().nullable(),
  /** ADR-207 — the SO's Internal SO No. (sales_orders.internal_so_no), read live. */
  soInternalNo: z.string().nullable().optional(),
  clientName: z.string().nullable(),
  // Money — NULL when the viewer's access hides prices.
  subtotal: z.number().nonnegative().nullable(),
  gstPercent: z.number().nonnegative().nullable(),
  gstAmount: z.number().nonnegative().nullable(),
  grandTotal: z.number().nonnegative().nullable(),
  /** ADR-248 (0214) — Grand Total brought to the rupee. NULL = an invoice
   *  issued before 0214: it prints exactly as issued (no Round-off line, the
   *  old SGST/CGST split). Hidden (null) with the other money. */
  roundOff: z.number().nullable().default(null),
  totalPaid: z.number().nonnegative().nullable(),
  /** Σ TDS / short amount on the payments (migration 0171). */
  totalTds: z.number().nonnegative().nullable().default(0),
  /** Outstanding Amount = grandTotal − totalPaid − totalTds. */
  balance: z.number().nullable(),
  status: z.enum(INVOICE_STATUSES),
  dueDate: z.string().nullable(),
  overdue: z.boolean(),
  // ADR-303 — GET /invoices (one row per invoice) fills these four; other
  // readers of the shape may leave them out.
  /** Number of live (non-deleted) lines on the invoice. */
  lineCount: z.number().int().nonnegative().optional(),
  /** The invoice's created_at (the list's Created On). */
  createdAt: z.string().optional(),
  /** Created By (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable().optional(),
  /** How many OTHER SOs the invoice's lines come from (the grey "+n"). */
  extraSoCount: z.number().int().nonnegative().optional(),
});
export type InvoiceRow = z.infer<typeof invoiceRowSchema>;

export const invoiceDetailSchema = invoiceRowSchema.extend({
  /** Told, not inferred. `false` means the server stripped money it may not
   *  send; absent means money is present. Clients must branch on this rather
   *  than probing a money field for null — a null money field also means "no
   *  value yet", and probing it hid the money columns from users fully
   *  entitled to see them. Optional because the write-back paths (create /
   *  update / approve) return this shape without passing the money gate, and
   *  they always carry real figures. */
  priceVisible: z.boolean().optional(),
  clientCode: z.string().nullable(),
  clientGst: z.string().nullable(),
  /** The customer's billing address for the print (A1) — the invoice's own
   *  legal copy (0186, plan D7), taken when it was raised. Only an invoice
   *  with no copy (clientCopyAt NULL) reads the live customer master. */
  clientAddressLine1: z.string().nullable().optional(),
  clientCity: z.string().nullable().optional(),
  clientState: z.string().nullable().optional(),
  clientStateCode: z.string().nullable().optional(),
  clientPincode: z.string().nullable().optional(),
  /** Place of Supply (0186): GST State Code billed to. Null = unknown — the
   *  screen shows an amber note; the legal print shows no Place of Supply. */
  placeOfSupply: z.string().nullable().default(null),
  paymentTermsDays: z.number().int().nonnegative(),
  /** Null on invoices raised before migration 0171 — those print the split the
   *  old way (from the customer's GSTIN). */
  taxType: invoiceTaxTypeSchema.nullable().default(null),
  remarks: z.string().nullable(),
  /** The customer's PO number (`Client PO No.`), read live off the sales order
   *  this invoice bills (sales_orders.client_po_no). Null when not captured. */
  clientPoNo: z.string().nullable().default(null),
  /** ADR-202 Phase 3 — reason-logged cancel (an invoice is never edited). All
   *  null on a live invoice. `cancelledBy` is the canceller's resolved name. */
  cancelledAt: z.string().nullable().default(null),
  cancelledBy: z.string().nullable().default(null),
  cancelReason: z.string().nullable().default(null),
  lines: z.array(invoiceLineRowSchema),
  payments: z.array(invoicePaymentRowSchema),
});
export type InvoiceDetail = z.infer<typeof invoiceDetailSchema>;

/** GET /invoices query (ADR-201). No `limit` → every invoice (as before). */
export const listInvoicesQuerySchema = z.object({
  /** Invoice No. / SO No. / customer name, contains. */
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  sf: sfRawParamSchema,
});
export type ListInvoicesQuery = z.input<typeof listInvoicesQuerySchema>;

export const listInvoicesResponseSchema = z.object({
  invoices: z.array(invoiceRowSchema),
  /** Every invoice matching search + sf (not just this page). */
  total: z.number().int().nonnegative(),
  /** Told, not inferred. `false` means the server stripped money it may not
   *  send; absent means money is present. See the note on the detail shape. */
  priceVisible: z.boolean(),

  /** Over every invoice matching search + sf (ADR-201), never just the page. */
  summary: z.object({
    // Money — NULL when the viewer's access hides prices (counts stay).
    totalInvoiced: z.number().nullable(),
    totalReceived: z.number().nullable(),
    outstanding: z.number().nullable(),
    overdueAmount: z.number().nullable(),
    overdueCount: z.number().int().nonnegative(),
    unpaidCount: z.number().int().nonnegative(),
    partialCount: z.number().int().nonnegative(),
    paidCount: z.number().int().nonnegative(),
  }),
});
export type ListInvoicesResponse = z.infer<typeof listInvoicesResponseSchema>;

// ─── ADR-261 — SO Invoices, one row per INVOICE LINE (GET /invoices/lines) ───

/** One SO Invoices row per live line of a live invoice. Row click and ⋯ act
 *  on the INVOICE (`invoiceId`). Money is NULL when the viewer may not see
 *  prices (the same so_create / invoice_create price rule as GET /invoices). */
export const invoiceListLineRowSchema = z.object({
  lineId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  invoiceCode: z.string(),
  invoiceDate: z.string(),
  invoiceStatus: z.enum(INVOICE_STATUSES),
  dueDate: z.string().nullable(),
  overdue: z.boolean(),
  clientName: z.string().nullable(),
  soCode: z.string().nullable(),
  soInternalNo: z.string().nullable(),
  clientPoLineNo: z.string().nullable(),
  /** The line's created_at, else the invoice's. The Created On column. */
  createdAt: z.string(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  /** Frozen invoice-time code (invoice_lines.item_code_text). */
  itemCode: z.string().nullable(),
  /** The SO line's drawing revision (CODE/REV); null with no SO line. */
  itemRevision: z.string().nullable(),
  itemName: z.string(),
  qty: z.number().int(),
  rate: z.number().nonnegative().nullable(),
  lineAmount: z.number().nonnegative().nullable(),
});
export type InvoiceListLineRow = z.infer<typeof invoiceListLineRowSchema>;

/** GET /invoices/lines — same query as GET /invoices; paged on LINES. The
 *  summary counts INVOICES (those with a listed line), never lines. */
export const listInvoiceLinesResponseSchema = listInvoicesResponseSchema
  .omit({ invoices: true })
  .extend({
    rows: z.array(invoiceListLineRowSchema),
    /** Lines matching search + sf (the pager's total). */
    total: z.number().int().nonnegative(),
  });
export type ListInvoiceLinesResponse = z.infer<typeof listInvoiceLinesResponseSchema>;
