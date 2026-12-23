// StatusBadge — the ONE document-status chip.
//
// MAP and LABELS started as a copy of design-ref/components/core/StatusBadge.jsx.
// Round 5 (owner, 2026-09-26) set ONE palette for every status; owner
// 2026-11-03: Cancelled red everywhere; Pending/Approved/Open blue; QC Pending
// orange (amber token). The map now follows it:
//   grey  — Draft / Not Started / To Do / Waiting / Short Closed
//   blue  — Open / Pending / Approved (awaiting the next step)
//   amber — under way: In Progress, Partly …, In Production, At Vendor, and
//           every QC-waiting state (QC Pending — grnqc / grn `pending`)
//   green — Running; Completed / Closed / Received / Accepted / Dispatched / Paid
//           (sofulfil `closed` = closed short stays grey — named exception)
//   red   — Cancelled (every kind) / Rejected / Overdue / Critical / Blocked / Down
// Kinds that are not a document status (ncdisp, txn, rating, grn source) keep
// their own colours.
//
// This component replaces eleven per-module badge files in Phase 4:
//   sales-orders/components/so-status-badge.tsx          → kind="so"
//   job-cards/components/jc-status-badge.tsx             → kind="jc"
//   op-entry/components/status-badge.tsx JcOpStatusBadge → kind="jcop"
//   op-entry/components/status-badge.tsx RunningOp…      → kind="run"
//   purchase-requests/components/pr-status-badge.tsx     → kind="pr"
//   purchase-orders/components/po-status-badge.tsx       → kind="po"
//   production-orders/components/po-status-badge.tsx     → kind="prodorder"
//   goods-receipt-notes/components/qc-status-badge.tsx   → kind="grnqc"
//   delivery-challans/components/dc-status-badge.tsx     → kind="dc"
//   nc-register/components/nc-status-badge.tsx           → kind="nc"
//   nc-register/components/nc-disposition-badge.tsx      → kind="ncdisp"
//   store-transactions/components/txn-type-badge.tsx     → kind="txn"
// Every status each of those files declares is present in the map below —
// checked against the shared enums, not against the badge files alone.

import type { BadgeTone } from './Badge';

/**
 * so · jc · jcop (JC operation) · pr · po · prodorder (Production Order) ·
 * grnqc · grn · dc · nc · ncdisp (NC disposition) · txn (store txn) ·
 * invoice · task · run (running op) · bom (BOM Master state) ·
 * plan (stored plan status) ·
 * useractive (a login: Active/Inactive, amber not red) ·
 * planderived (ADR-170 derived plan status) · machine (shop-floor machine
 * state) · masteractive (a quality master: Active/Inactive, amber not red) ·
 * active (Active/Inactive) ·
 * rating (⭐A–D) · doc (the generic related-docs fallback) ·
 * sofulfil (ADR-196 SO fulfilment status: To Deliver and Bill / To Deliver /
 * To Bill / Completed / Closed).
 */
export type StatusKind =
  | 'so'
  | 'sofulfil'
  | 'jc'
  | 'jcop'
  | 'pr'
  | 'po'
  | 'prodorder'
  | 'grnqc'
  | 'dc'
  | 'nc'
  | 'ncdisp'
  | 'txn'
  | 'invoice'
  | 'bom'
  | 'plan'
  | 'planderived'
  | 'machine'
  | 'masteractive'
  | 'active'
  | 'useractive'
  | 'rating'
  | 'task'
  | 'grn'
  | 'run'
  | 'doc';

/**
 * A tone, or '' for a DELIBERATELY UNFILLED badge. The legacy stylesheet
 * defined `.b-yellow` / `.b-running` only inside the print window, so on
 * screen those three JC-op states rendered as a bare `.badge`. Wave 2 (owner)
 * gave in_progress (amber) and running (green) real tones; round 5 made at_vendor amber.
 */
type StatusTone = BadgeTone | '';

const MAP: Record<StatusKind, Record<string, StatusTone>> = {
  so: { draft: 'grey', open: 'blue', closed: 'green', dispatched: 'green', cancelled: 'red' },
  // ADR-196 — ERPNext's Sales Order progress. Work still owed amber (billing)
  // or blue (delivery only), done green, closed short grey (as short_closed
  // reads everywhere else).
  sofulfil: {
    to_deliver_and_bill: 'amber',
    to_deliver: 'blue',
    to_bill: 'amber',
    completed: 'green',
    closed: 'grey',
  },
  // Wave 2 (owner): one colour per state across Plan / Production Order / JC /
  // Op badges — open/pending neutral or blue, in progress amber, finished green,
  // stopped red or grey. Hence JC complete green, op waiting grey.
  jc: { open: 'blue', qc_pending: 'amber', complete: 'green', closed: 'green', no_ops: 'red' },
  jcop: {
    waiting: 'grey',
    available: 'blue',
    // Wave 2 (owner): open machine session = Running (green); some qty done
    // with no open session = Partly Completed (amber).
    in_progress: 'amber',
    running: 'green',
    qc_pending: 'amber',
    complete: 'green',
    pr_raised: 'blue',
    po_created: 'blue',
    at_vendor: 'amber',
    received: 'amber',
    ready_for_pr: 'blue',
    outsource: 'amber',
  },
  pr: { open: 'blue', approved: 'blue', po_created: 'green', cancelled: 'red' },
  // ADR-222 (2026-10-07): the retired `partial` / `qc_pending` codes read as
  // Open — same blue, same label (purchase-orders/lib/po-labels.ts).
  po: {
    draft: 'grey',
    open: 'blue',
    partial: 'blue',
    qc_pending: 'blue',
    closed: 'green',
    cancelled: 'red',
  },
  // ADR-182 — `short_closed` means the order was stopped, not finished; the
  // round-5 palette draws it grey (a stop, not a fault). Cancelled is red
  // (owner 2026-11-03); Short Closed stays grey.
  prodorder: { open: 'blue', partially_closed: 'amber', closed: 'green', short_closed: 'grey' },
  grnqc: { pending: 'amber', in_progress: 'amber', completed: 'green' },
  dc: { issued: 'amber', received: 'green', cancelled: 'red' },
  nc: {
    pending: 'blue',
    disposed: 'blue',
    under_rework: 'amber',
    under_repair: 'amber',
    sent_to_vendor: 'amber',
    received_qc_pending: 'amber',
    rework_done: 'green',
    closed: 'green',
    // ADR-346 — a decision-free NC cancelled by request → Approve.
    cancelled: 'red',
  },
  ncdisp: {
    rework: 'cyan',
    repair: 'cyan',
    scrap: 'red',
    use_as_is: 'green',
    return_to_vendor: 'orange',
    return_to_customer: 'orange',
    make_fresh: 'blue',
  },
  txn: { in: 'green', out: 'amber', adjust: 'grey' },
  // Invoice payment state. The set is closed — packages/shared/src/enums/
  // invoice-status.ts declares exactly unpaid | partial | paid — and these are
  // the app's OWN colours, carried from invoices/routes/detail.tsx:151
  // (`paid ? b-green : partial ? b-amber : b-red`).
  // RED FOR UNPAID IS A WARNING SIGNAL the business reads off the list; do not
  // soften it to the generic `doc` map's amber. `doc` also paints `partial`
  // blue, which is why invoices need their own kind rather than that fallback.
  // `cancelled` (ADR-202 Phase 3): a cancelled invoice is dead paper — red, the
  // same stop signal as unpaid, so it cannot be mistaken for a live document.
  invoice: { unpaid: 'red', partial: 'amber', paid: 'green', cancelled: 'red' },
  // BOM Master revision state. `draft` happens to match the generic `doc` map,
  // but `active` and `obsolete` are not in it at all, so the whole set is
  // stated here rather than half-inherited. Carried from
  // bom-master/routes/list.tsx and the identical copy on its detail page.
  bom: { draft: 'grey', active: 'green', obsolete: 'grey' },
  // Plan status, two maps because a plan has two different statuses drawn in
  // the same column (modules/plans/routes/list.tsx): the STORED planStatus for
  // old plans, and the DERIVED ADR-170 status for route-card-driven ones. They
  // are not one map with two labels — `in_production` is AMBER as a stored
  // status and CYAN as a derived one, and both are carried verbatim from the
  // screen (plans/routes/list.tsx STATUS_BADGE / DERIVED_BADGE, and the
  // identical copy on plans/routes/detail.tsx). The generic `doc` map paints
  // `in_planning` amber and has none of the plan-only keys, so adopting it
  // would silently restate what a colour means on this screen.
  plan: {
    in_planning: 'grey',
    planned: 'blue',
    jc_created: 'amber',
    pr_created: 'amber',
    in_production: 'amber',
    complete: 'green',
    cancelled: 'red',
  },
  planderived: {
    route_card_pending: 'grey',
    route_card_approval_pending: 'grey', // ADR-253
    gen_production_order: 'blue',
    in_production: 'amber',
    partly_in_production: 'amber', // Part Prod — an order is open, some qty still Pending
    production_complete: 'green',
  },
  // A shop-floor machine, not a document. Carried verbatim from the private
  // `statusBadgeClass` helper that machines/routes/detail.tsx and
  // machines/routes/list.tsx each declared for themselves. The generic `doc`
  // map has none of these four words, so every machine would fall to grey and
  // Down would stop reading as the alarm the shop floor treats it as.
  machine: { running: 'green', idle: 'grey', maintenance: 'amber', down: 'red' },
  // Master records that are simply switched off — clients, cost centres,
  // operators, vendors. Inactive is GREY, not red: red is the alarm colour and
  // a deactivated master is not a fault, it is just not in use. This restores
  // what every one of those screens drew before the Phase 4 migration
  // (`badge b-green` / `badge b-grey`); the migration briefly adopted red from
  // the generic map, which changed what the colour MEANT. User decision,
  // 2026-09-25. Quality masters keep AMBER via `masteractive` — that one really
  // does ask someone to look at it.
  active: { active: 'green', inactive: 'grey', true: 'green', false: 'grey' },
  // A quality master (QC Process Master, TPI Master), not a document. Both of
  // those screens draw a deactivated row AMBER on the list AND on the detail
  // page: the row is retired from the QC pickers, which is a thing to notice,
  // not a fault. Adopting the generic `active` map's red here would change
  // what the colour means on two screens at once, and would put the detail
  // page's chip at odds with its own list. Same carve-out, same reason, as
  // `useractive` above.
  masteractive: { active: 'green', inactive: 'amber', true: 'green', false: 'amber' },
  // A person, not a document. User Management has always drawn a deactivated
  // login AMBER, not red (modules/users/routes/list.tsx) — somebody who has
  // left is not a fault on the row, and the generic `active` map's red would
  // make every ex-employee read as one. Own kind, own colour.
  useractive: { active: 'green', inactive: 'amber', true: 'green', false: 'amber' },
  rating: { a: 'green', b: 'blue', c: 'amber', d: 'red' },
  task: {
    todo: 'grey',
    to_do: 'grey',
    in_progress: 'amber',
    completed: 'green',
    cancelled: 'red',
  },
  grn: {
    pending: 'amber',
    qc_pending: 'amber',
    close: 'green',
    qc_cleared: 'green',
    against_po: 'grey',
    against_dc: 'cyan',
    against_nc: 'red',
  },
  run: { running: 'green', done: 'green', stopped: 'red' },
  doc: {
    open: 'blue',
    in_planning: 'grey',
    draft: 'grey',
    pending: 'blue',
    unpaid: 'red',
    completed: 'green',
    closed: 'green',
    paid: 'green',
    approved: 'blue',
    verified: 'blue',
    released: 'blue',
    received: 'green',
    dispatched: 'green',
    accepted: 'green',
    in_progress: 'amber',
    assembled: 'green',
    partial: 'amber',
    partially_paid: 'amber',
    sent: 'amber',
    not_started: 'grey',
    waiting: 'grey',
    short_closed: 'grey',
    cancelled: 'red',
    rejected: 'red',
    overdue: 'red',
    critical: 'red',
    blocked: 'red',
  },
};

// Where the enum key is not the words the document uses. Everything else falls
// back to the key in Title Case, underscores turned into spaces (the CSS then
// uppercases it on screen). Labels follow the wording rules (2026-09-26):
// finished = Completed, part-way = Partly <verb>, QC waiting = QC Pending.
const LABELS: Partial<Record<StatusKind, Record<string, string>>> = {
  sofulfil: { to_deliver_and_bill: 'To Deliver and Bill' },
  jc: { qc_pending: 'QC Pending', complete: 'Completed', no_ops: 'No Operations' },
  jcop: {
    in_progress: 'Partly Completed',
    qc_pending: 'QC Pending',
    complete: 'Completed',
    pr_raised: 'PR Raised',
    po_created: 'PO Created',
    at_vendor: 'At Vendor',
    received: 'Received – QC Pending',
    ready_for_pr: 'Ready for PR',
  },
  pr: { po_created: 'PO Created' },
  po: { partial: 'Open', qc_pending: 'Open' },
  prodorder: { partially_closed: 'Partly Closed', short_closed: 'Short Closed' },
  grnqc: { pending: 'QC Pending', in_progress: 'QC In Progress', completed: 'QC Cleared' },
  nc: { pending: 'NC Raised', received_qc_pending: 'Received – QC Pending' },
  ncdisp: { scrap: 'Scrap', use_as_is: 'Use As Is' },
  invoice: { partial: 'Partly Paid', cancelled: 'Cancelled' },
  plan: { jc_created: 'JC Created', pr_created: 'PR Created', complete: 'Completed' },
  task: { todo: 'To Do', to_do: 'To Do' },
  grn: {
    pending: 'QC Pending',
    qc_pending: 'QC Pending',
    close: 'QC Cleared',
    qc_cleared: 'QC Cleared',
    against_po: 'Direct Purchase',
    against_dc: 'Against DC',
    against_nc: 'Against NC',
  },
  run: { done: 'Completed' },
  doc: { partially_paid: 'Partly Paid' },
  // The planner's own words (user, 2026-09-19): "RC" is the route card. The
  // shared PLAN_DERIVED_STATUS_LABEL in @innovic/shared stays as it is for the
  // other screens that print it.
  planderived: {
    route_card_pending: 'RC Pending',
    route_card_approval_pending: 'RC Not Approved', // ADR-253
    gen_production_order: 'Ready for Production Order',
    in_production: 'In Production',
    partly_in_production: 'Part Prod',
    production_complete: 'Completed',
  },
  active: { true: 'Active', false: 'Inactive' },
  useractive: { true: 'Active', false: 'Inactive' },
  masteractive: { true: 'Active', false: 'Inactive' },
};

/** "in_progress" -> "In Progress". Display text only; the key is untouched. */
function titleCase(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** The enum value reduced to its map key ("QC Pending" -> "qc_pending"; a rating to its letter). */
function statusKey(kind: StatusKind, raw: string): string {
  const key = raw.toLowerCase().replace(/ /g, '_');
  // A rating arrives as "A", "⭐A" or "a" — reduce it to the single letter.
  return kind === 'rating' ? key.replace(/[^a-z]/g, '').charAt(0) : key;
}

/**
 * The words the badge shows for `status` of `kind` — for places that need the
 * text without the chip (a printout). Blank / null → ''.
 */
export function statusLabel(kind: StatusKind, status: string | null | undefined): string {
  const raw = String(status ?? '');
  if (raw.trim() === '') return '';
  return (
    LABELS[kind]?.[statusKey(kind, raw)] ??
    (kind === 'rating' ? `⭐${raw.toUpperCase()}` : titleCase(raw))
  );
}

/**
 * Read through a string key so an unknown `kind`— widened to `string` by
 * data, cast with `as StatusKind`, or a new enum member added before this map
 * is updated — comes back undefined instead of typechecking into a crash.
 */
const KIND_MAPS = MAP as Record<string, Record<string, StatusTone> | undefined>;

export interface StatusBadgeProps {
  /** Which module's map to read. Defaults to `so`; `doc` is the generic fallback. */
  kind?: StatusKind;
  /**
   * The enum value. "qc_pending", "QC Pending" and "qc pending" all resolve the
   * same. Null, undefined or blank renders the quiet em dash, NOT a badge.
   */
  status: string | null | undefined;
  /** Override the rendered text — e.g. a label map that lives in @innovic/shared. */
  label?: string;
  title?: string;
  className?: string;
  /**
   * Edit-approval (ADR-202): the document has an edit waiting for approval. When
   * true the chip shows a grey "Draft" IN PLACE OF the real status — a display
   * overlay only; the stored status is untouched. It reverts automatically once
   * every pending change on the document is decided. Used on detail pages and
   * list status cells; the printout shows the same word via its own flag.
   */
  draft?: boolean | undefined;
}

export function StatusBadge({
  kind = 'so',
  status,
  label,
  title,
  className,
  draft,
}: StatusBadgeProps) {
  // A pending edit overlays "Draft" over whatever the real status is, so an
  // approver/reader sees at a glance the document has an unapproved change.
  if (draft) {
    const cls = ['badge', 'b-grey', className].filter(Boolean).join(' ');
    return (
      <span className={cls} title={title ?? 'An edit to this document is waiting for approval'}>
        Draft
      </span>
    );
  }
  // A nullable status column has no chip. modules/nc-register/components/
  // nc-disposition-badge.tsx renders `<span className="text3">—</span>` for a
  // null disposition today; without this branch String(null) would paint a
  // grey badge reading "NULL" and Phase 4 could not swap that file out.
  if (!label && (status === null || status === undefined || String(status).trim() === '')) {
    const emptyCls = ['text3', className].filter(Boolean).join(' ');
    return (
      <span className={emptyCls} title={title}>
        —
      </span>
    );
  }

  const raw = String(status ?? '');
  const key = statusKey(kind, raw);

  // design-ref/components/core/StatusBadge.jsx:25 — `MAP[kind] || MAP.doc`.
  // An unmapped kind degrades to the generic document map; it never throws.
  const m = KIND_MAPS[kind] ?? MAP.doc;
  // `??`, not `||`: '' is a DELIBERATE tone (the unfilled JC-op states above)
  // and must survive.
  const tone = m[key] ?? 'grey';
  const text = label ?? statusLabel(kind, raw);

  const cls = ['badge', tone ? `b-${tone}` : '', className].filter(Boolean).join(' ');
  return (
    <span className={cls} title={title}>
      {text}
    </span>
  );
}

export type Priority = 'urgent' | 'high' | 'normal' | 'low';

interface PriorityStyle {
  color: string;
  fontWeight: number;
}

// Priority is TEXT, not a badge — it sits inside a task row beside other text
// and a chip there would compete with the task's own status badge.
const PRI: Record<Priority, PriorityStyle> = {
  urgent: { color: 'var(--red2)', fontWeight: 700 },
  high: { color: 'var(--amber2)', fontWeight: 700 },
  normal: { color: 'var(--text2)', fontWeight: 600 },
  low: { color: 'var(--text3)', fontWeight: 600 },
};

function isPriority(value: string): value is Priority {
  return value === 'urgent' || value === 'high' || value === 'normal' || value === 'low';
}

export interface PriorityTextProps {
  priority?: Priority | string;
  className?: string;
}

export function PriorityText({ priority = 'normal', className }: PriorityTextProps) {
  const raw = String(priority);
  const key = raw.toLowerCase();
  const style = isPriority(key) ? PRI[key] : PRI.normal;
  const text = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  return (
    <span className={className} style={style}>
      {text}
    </span>
  );
}
