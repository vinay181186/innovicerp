// CLAUDE.md §22 — how every screen's data stays fresh. Every query-key root the
// app defines is declared here, once, with the reason. refresh-coverage.test.ts
// fails when a root is missing, when a 'live' root is not in LIVE_TABLE_KEYS, or
// when a 'poll' root's module never sets refetchInterval — so a new page cannot
// ship with no refresh plan.
//
//   live    — a table behind it is in LIVE_TABLES; other PCs refresh within ~2 s
//   poll    — its hooks set refetchInterval (LIVE_FALLBACK_POLL_MS = 60 s)
//   on-open — refreshed on open / window focus (30 s staleTime). Only for
//             reference data, reports and look-ups nobody watches change.

export type RefreshMode = 'live' | 'poll' | 'on-open';

export interface RefreshRule {
  mode: RefreshMode;
  why: string;
}

const live = (why: string): RefreshRule => ({ mode: 'live', why });
const poll = (why: string): RefreshRule => ({ mode: 'poll', why });
const onOpen = (why: string): RefreshRule => ({ mode: 'on-open', why });

export const MASTER = 'master data — changes rarely; open/focus is enough';
const REPORT = 'report / analysis read on demand';
export const LOOKUP = 'look-up for one form, re-read when the form opens';

export const REFRESH_POLICY: Readonly<Record<string, RefreshRule>> = {
  // ── Live (LIVE_TABLE_KEYS) ──
  approvals: live('ADR-265 waiting list: PO / Route Card / op_log / edit / cancel / Day Log'),
  'cancel-requests': live('cancel_requests'),
  'customer-dispatches': live('customer_dispatches (0227)'),
  dashboard: live('home rows follow every document table'),
  'day-logs': live('daily_reports / day_log_team_mates'),
  'day-log-pending-mine': onOpen('banner on every page; only a save by that person changes it'),
  'delivery-challans': live('delivery_challans (0227)'),
  'document-edits': live('document_edit_requests'),
  'flow-views': live('jc_ops / op_log / delivery_challans / GRN / PO lines / nc_register'),
  'goods-receipt-notes': live('goods_receipt_notes'),
  'incoming-qc': live('goods_receipt_notes / purchase_order_lines'),
  'jc-ops-board': live('jc_ops / op_log'),
  'job-cards': live('job_cards / jc_ops'),
  'job-queue': live('job_cards / jc_ops'),
  'ml-boms': live('ml_boms / ml_bom_lines (0227)'),
  'ml-plans': live('ml_plans / ml_plan_nodes (0227)'),
  'nc-register': live('nc_register (0227)'),
  'op-entry': live('jc_ops / op_log'),
  plans: live('production_orders / route_cards'),
  'production-dashboard': live('job_cards / jc_ops'),
  'production-orders': live('production_orders'),
  'purchase-orders': live('purchase_orders / lines'),
  'purchase-requests': live('purchase_requests'),
  'qc-command': live('jc_ops / op_log'),
  'order-options': live('sales_orders; JWSOs are not live, so a new one shows on the next open'),
  'qc-documents': live('qc_documents (0227) / op_log (ADR-371)'),
  'qc-history': live('op_log / GRN'),
  'route-cards': live('route_cards / route_card_ops (0227)'),
  'sales-orders': live('sales_orders / lines'),
  // ADR-354: plans and JWSO tables are not live; the page's Refresh button re-reads.
  'sales-report': live('sales orders / production_orders / customer_dispatches'),
  'shop-floor': live('job_cards / jc_ops'),
  'so-documents': live('qc_documents (0227) / op_log (ADR-371)'),
  'so-overview': live('sales orders + production'),
  'so-planning': live('production_orders / route_cards / sales_order_lines / purchase_requests'),
  'so-status': live('sales orders + production'),

  // ── Poll (60 s safety refresh) ──
  alerts: poll('alert rules over many tables'),
  assemblies: poll('assembly tables are not published'),
  'customer-material-returns': poll('not published'),
  'daily-report': poll('legacy daily report view'),
  'design-issues': poll('design tables are not published'),
  'design-projects': poll('design tables are not published'),
  'design-tracker': poll('design tables are not published'),
  // ADR-290 — release status changes by other people (review, approve,
  // release, correction decisions); item_revisions is not in LIVE_TABLES.
  'drawing-register': poll('approvals by others; item_revisions is not published'),
  // ADR-291 — sign-offs and holds change by other people; ecrs is not published.
  ecrs: poll('approvals by others; ecrs is not published'),
  'design-work-log': poll('design tables are not published'),
  invoices: poll('invoices not published (amounts; changes rarely)'),
  'job-work-orders': poll('job_work_orders not published'),
  'jw-dc': poll('not published'),
  'jw-invoices': poll('not published'),
  'jw-returns': poll('not published'),
  'machine-loading': poll('derived from ops + machines'),
  notifications: poll('bell on every page; own root so home refreshes skip it, poll + focus'),
  'osp-wip': poll('derived view'),
  'party-grn': poll('not published'),
  'party-material-issues': poll('not published'),
  'party-materials': poll('not published'),
  'party-stock-ledger': poll('ledger, not published'),
  'pending-so-value': poll('derived view'),
  'production-schedule': poll('derived view'),
  'store-inventory': poll('stock ledger is high volume; polling is cheaper'),
  'store-issues': poll('not published'),
  tasks: poll('tasks carry private to-dos (ADR-254); Realtime would send them to everyone'),
  'tool-issues': poll('not published'),
  tpi: poll('not published'),

  // ── On open / focus ──
  'access-control': onOpen(MASTER),
  'activity-log': onOpen(REPORT),
  'ai-chat': onOpen('per-person chat usage counter; nothing others change'),
  'approval-config': onOpen(MASTER),
  backup: onOpen('admin page, status read on open'),
  'bom-masters': onOpen(MASTER),
  capa: onOpen('few records, edited by one QC person at a time'),
  'client-po-check': onOpen(LOOKUP),
  clients: onOpen(MASTER),
  company: onOpen(MASTER),
  'cost-centers': onOpen(MASTER),
  'daily-task-reports': onOpen(REPORT),
  'doc-number': onOpen(LOOKUP),
  'global-search': onOpen(LOOKUP),
  instruments: onOpen(MASTER),
  'item-image': onOpen(LOOKUP),
  // Item + Drawing Rev register: looked up when an SO / JWSO line or Route Card
  // form names Item + Rev, read when the drawing page opens; a Replace drawing
  // on this PC invalidates it. item_revisions is not in LIVE_TABLES.
  'item-revisions': onOpen(LOOKUP),
  'rev-substitutions': onOpen('Engineering approvals, rarely changed; re-read when the page opens'),
  items: onOpen(MASTER),
  'jc-drawing': onOpen(LOOKUP),
  'jwso-documents': onOpen('JWSO documents tab, read on open'),
  'machine-groups': onOpen(MASTER),
  machines: onOpen(MASTER),
  material: onOpen('JC / SO material tab, read on open'),
  'material-grades': onOpen(MASTER),
  'material-sizes': onOpen(MASTER),
  me: onOpen("the user's own preferences"),
  'op-log': onOpen('history report; Op Entry is the live screen'),
  operators: onOpen(MASTER),
  'print-templates': onOpen(MASTER),
  push: onOpen("ADR-309 pop-up switch: server set-up + this laptop's own subscription"),
  'qc-processes': onOpen(MASTER),
  'related-docs': onOpen(LOOKUP),
  'report-types': onOpen(MASTER),
  reports: onOpen(REPORT),
  'saved-reports': onOpen(REPORT),
  'sc-dashboard': onOpen(REPORT),
  session: onOpen('login session'),
  'so-costing': onOpen(REPORT),
  'so-cycle-time': onOpen(REPORT),
  // ADR-325: figures change through the day; the page's Refresh button re-reads.
  'so-jwso-status': onOpen(REPORT),
  // ADR-333: figures saved every 10 min; refresh on open / focus + the page's Refresh button.
  'jwso-line-status': onOpen(REPORT),
  // ADR-358: the same report for SO lines.
  'so-line-status': onOpen(REPORT),
  // ADR-337: always the figures of now; the page's Refresh button re-reads.
  'customer-jwso-status': onOpen(REPORT),
  'so-drawing-history': onOpen(LOOKUP),
  'so-level-matrix': onOpen(REPORT),
  'so-qc-status': onOpen(REPORT),
  'so-timeline': onOpen(REPORT),
  'stock-counts': onOpen('count sheets, one counter at a time'),
  'stock-valuation': onOpen(REPORT),
  'store-transactions': onOpen(REPORT),
  'stock-reservations': onOpen('reservation panel, read when the plan / SO opens'),
  'stuck-dashboard': onOpen(REPORT),
  'tpi-masters': onOpen(MASTER),
  trash: onOpen('admin page'),
  users: onOpen(MASTER),
  vendors: onOpen(MASTER),
};

/** Roots built by helpers the scan cannot see as a literal (`['me', …]`,
 *  `sessionQueryKey`). Kept here so the test knows they are real. */
export const ROOTS_DEFINED_BY_HELPERS: readonly string[] = ['me', 'session'];

/** On-open lists that a live page shows on purpose, each with its reason
 *  (refresh-coverage.test.ts). Anything else on a live page must be live or poll. */
export const READ_ON_OPEN_ON_LIVE_PAGES: Readonly<Record<string, string>> = {
  'activity-log': 'History tab: every save refreshes it on the PC that saved',
  'day-log-pending-mine': 'only a save by that person changes it',
  'jwso-documents': 'files tab, no qty or status',
  // Open points: a change made on ANOTHER PC shows only when the page is opened again.
  capa: 'open point — CAPA view on the NC page',
  'so-level-matrix': 'open point — Level Matrix on the SO page and Preview',
  'so-qc-status': 'open point — SO Status in QC Documents; live for reports and QC entries only',
  material: 'open point — Material panel on the Job Card and Assembly page',
  'stock-reservations': 'open point — reserved / free stock on planning and stock pages',
  'so-timeline': 'open point — stage dates on SO Status',
};
