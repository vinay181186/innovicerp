// Every `tableKey` the fit engine knows (ADR-199). One register, so two
// screens can never share a saved layout by accident, and a renamed screen
// keeps its users' layouts. Keys are stable code identifiers (kebab-case,
// /^[a-z0-9][a-z0-9-]{0,63}$/ — packages/shared tableKeySchema), never labels.
// NEVER rename a value once shipped: it is the row key of every user's saved
// layout. Add new keys at the end of their group.

export const TABLE_KEYS = {
  // Masters
  itemsList: 'items-list',
  clientsList: 'clients-list',
  vendorsList: 'vendors-list',
  machinesList: 'machines-list',
  operatorsList: 'operators-list',
  costCentersList: 'cost-centers-list',
  qcProcessesList: 'qc-processes-list',
  tpiMastersList: 'tpi-masters-list',
  routeCardsList: 'route-cards-list',
  bomMasterList: 'bom-master-list',
  usersList: 'users-list',
  /** Multi-Level BOM list (ADR-225). */
  mlBomList: 'ml-bom-list',
  /** Multi-Level Plan list (ADR-225 phase 3). */
  mlPlanList: 'ml-plan-list',

  // Transactions
  jobCardsList: 'job-cards-list',
  invoicesList: 'invoices-list-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  plansNeedsPlanning: 'plans-needs-planning',
  soDetailLines: 'so-detail-lines',
  soDetailMilestones: 'so-detail-milestones',
  opLogList: 'op-log-list',
  tpiCompleted: 'tpi-completed',
  jcOpsBoard: 'jc-ops-board',
  /** JC Operations › Actual Machine pop-up: one op's entries (owner 2026-11-30). */
  jcOpEntries: 'jc-op-entries',
  ospAtVendorRegister: 'osp-at-vendor-register',
  qcHistoryPending: 'qc-history-pending',
  qcHistoryEntries: 'qc-history-entries',

  // Reports
  savedReportsList: 'saved-reports-list',

  // ADR-199 conversions — Purchase (batch P)
  prList: 'pr-list',
  outsourceJobs: 'outsource-jobs',
  poList: 'po-list-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  ospOutwardDc: 'osp-outward-dc-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  jwDcOutward: 'jw-dc-outward-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  jwDcInward: 'jw-dc-inward-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  /** ADR-265 — THE list of approvals waiting for me (home + Settings → Approvals). */
  approvalsWaiting: 'approvals-waiting',
  /** ADR-265 — Settings → Approvals, Show: Approved / Rejected. */
  approvalsHistory: 'approvals-history',
  /** ADR-265 — the Review side panel's Field · Now · Requested table. */
  approvalsReview: 'approvals-review',

  // ADR-199 conversions — Store (batch S)
  grnList: 'grn-list-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  partyGrn: 'party-grn-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  partyMaterialIssues: 'party-material-issues',
  partyMaterials: 'party-materials',
  storeInventory: 'store-inventory',
  reorderList: 'reorder-list',
  reservationDrilldown: 'reservation-drilldown',
  stockLedger: 'stock-ledger',
  issueRegister: 'issue-register-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  toolIssues: 'tool-issues',
  toolHolders: 'tool-holders',
  toolWriteoffs: 'tool-writeoffs',
  stockCounts: 'stock-counts',
  instruments: 'instruments',

  // ADR-199 conversions — Sales (batch SA)
  soMaster: 'so-master-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  jwsoList: 'jwso-list-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  customerDispatches: 'customer-dispatches-doc', // ADR-303: new key, one row per document (old per-line layout dropped)
  jwReturns: 'jw-returns',
  soOverview: 'so-overview',
  assemblies: 'assemblies',
  jwInvoices: 'jw-invoices',
  /** ADR-324 — JWSO edit › Undo list: the steps still holding one line. */
  jwLineUndo: 'jw-line-undo',

  // ADR-199 conversions — Planning / Finance (batch PF)
  /** Level 1 of SO/JWSO Planning: one row per line (ADR-268). */
  planningLineList: 'planning-line-list',
  plansList: 'plans-list',
  pendingSoValue: 'pending-so-value',
  soCosting: 'so-costing',
  soCycleTime: 'so-cycle-time',
  /** SO / JWSO status by day (ADR-325): the days list, and one day's SO / JWSO tables. */
  soJwsoDays: 'so-jwso-days',
  soJwsoDaySo: 'so-jwso-day-so',
  soJwsoDayJwso: 'so-jwso-day-jwso',
  /** JWSO Line / Qty Status (ADR-333): the Line-wise and Qty-wise day tables, the % Summary panels and one day's JWSO lines. */
  jwsoLineWiseDays: 'jwso-line-wise-days',
  jwsoQtyWiseDays: 'jwso-qty-wise-days',
  jwsoLinePctLines: 'jwso-line-pct-lines',
  jwsoLinePctQty: 'jwso-line-pct-qty',
  jwsoLineDay: 'jwso-line-day',
  /** SO Line / Qty Status (ADR-357): the same five tables for SO lines. */
  soLineWiseDays: 'so-line-wise-days',
  soQtyWiseDays: 'so-qty-wise-days',
  soLinePctLines: 'so-line-pct-lines',
  soLinePctQty: 'so-line-pct-qty',
  soLineDay: 'so-line-day',
  /** Customer JWSO Status (ADR-337): one row per customer / JWSO / item. */
  customerJwsoCustomers: 'customer-jwso-customers',
  customerJwsoOrders: 'customer-jwso-orders',
  customerJwsoItems: 'customer-jwso-items',
  /** SO / JWSO Sales Report (ADR-354): one row per order line. */
  soSalesReport: 'so-sales-report',
  jwsoSalesReport: 'jwso-sales-report',
  stockValuation: 'stock-valuation',
  /** Level 2 of SO/JWSO Planning: the lines of ONE order. */
  planningLines: 'planning-lines',
  /** The per-item (BOM part / plan) table under one Planning line (ADR-305). */
  planningParts: 'planning-parts',

  // ADR-199 conversions — Production (batch PR)
  productionOrders: 'production-orders',
  jobQueue: 'job-queue',
  machineLoading: 'machine-loading',
  dailyReport: 'daily-report',
  opEntryShopFloor: 'op-entry-shop-floor',
  runningOps: 'running-ops',
  prodDashboardReady: 'prod-dashboard-ready',
  prodDashboardOpenJcs: 'prod-dashboard-open-jcs',
  prodDashboardMachinePending: 'prod-dashboard-machine-pending',
  prodDashboardBelowReorder: 'prod-dashboard-below-reorder',
  machineGroups: 'machine-groups',
  rawMaterialGrade: 'raw-material-grade',
  rawMaterialSize: 'raw-material-size',

  // ADR-199 conversions — Quality (batch Q)
  qcCallPending: 'qc-call-pending',
  qcCallCompleted: 'qc-call-completed',
  incomingQcPending: 'incoming-qc-pending',
  incomingQcDone: 'incoming-qc-done',
  // ADR-251: Incoming QC on the register's columns — new keys, so a layout
  // saved for the old Incoming QC columns is not applied to these.
  incomingQcCallPending: 'incoming-qc-call-pending',
  incomingQcCallCompleted: 'incoming-qc-call-completed',
  qcCommandQueue: 'qc-command-queue',
  qcCommandFpy: 'qc-command-fpy',
  qcCommandInspector: 'qc-command-inspector',
  qcCommandPareto: 'qc-command-pareto',
  qcCommandRework: 'qc-command-rework',
  ncRegister: 'nc-register',
  capaList: 'capa-list',
  qcDocsRegister: 'qc-docs-register',
  qcDocsStatus: 'qc-docs-status',
  /** ADR-252 QC Dossier — order summary (one row per POL) and the file sheet. */
  qcDocsDossier: 'qc-docs-dossier',
  qcDocsDossierFiles: 'qc-docs-dossier-files',
  reportTypes: 'report-types',

  // ADR-199 conversions — Design / Tasks / System / Dashboards (batch D)
  designProjects: 'design-projects',
  designProjectTasks: 'design-project-tasks',
  designProjectIssues: 'design-project-issues',
  designProjectDcr: 'design-project-dcr',
  designProjectDcn: 'design-project-dcn',
  designIssues: 'design-issues',
  designTracker: 'design-tracker',
  taskBoard: 'task-board',
  /** All Tasks: its own column layout, it has two columns the other tabs lack (ADR-283). */
  taskBoardAll: 'task-board-all',
  dailyTaskReports: 'daily-task-reports',
  /** Day Log (ADR-255): My Day Log's saved entries; Team Day Logs › a person. */
  myDayLog: 'my-day-log',
  personDayLog: 'person-day-log',
  teamDayLogs: 'team-day-logs',
  /** Day Log: Task Board › Pending Entries (Super Admin). */
  dayLogPendingPeople: 'day-log-pending-people',
  dayLogCalendarDay: 'day-log-calendar-day',
  /** Day Log: Task Board › Approvals · Day Log; the Holidays modal's list. */
  dayLogApprovals: 'day-log-approvals',
  dayLogHolidays: 'day-log-holidays',
  dayLogLeave: 'day-log-leave',
  /** Day Log: Task Board › Teams Config — the chosen user's team mates. */
  dayLogTeamMates: 'day-log-team-mates',
  alertsDashboard: 'alerts-dashboard',
  alertDrill: 'alert-drill',
  activityLog: 'activity-log',
  trashList: 'trash-list',
  accessControlList: 'access-control-list',
  approvalHistory: 'approval-history',
  globalSearch: 'global-search',
  scDashboard: 'sc-dashboard',
  stuckDashboard: 'stuck-dashboard',
  /** Drawing page (Item + Drawing Rev register): the drawing's history. */
  itemRevisionHistory: 'item-revision-history',
  /** Drawing page: documents that name this Item + Drawing Rev. */
  itemRevisionLinkedDocs: 'item-revision-linked-docs',
  /** SO / JWSO detail: Rev changes on the order's lines. */
  itemRevisionChanges: 'item-revision-changes',
  /** Store Inventory drill-down: stock of one item per Drawing Rev. */
  itemRevStock: 'item-rev-stock',
  /** Drawing Rev Fix List: Route Cards without a Drawing Rev. */
  drawingRevFixRouteCards: 'drawing-rev-fix-route-cards',
  /** Drawing Rev Fix List: order lines with conflicting Revs / Rev "0". */
  drawingRevFixLines: 'drawing-rev-fix-lines',
  /** Drawing Rev Fix List: old stock without a Drawing Rev. */
  drawingRevFixStock: 'drawing-rev-fix-stock',
  /** Drawing Register (ADR-290): every Item + Drawing Rev and its release status. */
  drawingRegister: 'drawing-register',
  /** Drawing page (ADR-290): drawing corrections on a released Rev. */
  drawingCorrections: 'drawing-corrections',
  /** Item detail (ADR-290): the item's Drawing Revs. */
  itemDrawingRevs: 'item-drawing-revs',
  /** ADR-291 — Engineering Change list, ECR Impact and ECR Approvals tables. */
  ecrList: 'ecr-list',
  ecrImpacts: 'ecr-impacts',
  ecrApprovals: 'ecr-approvals',
  /** ADR-292 — Rev Substitutions list (Design). */
  revSubstitutions: 'rev-substitutions',
  /** Home (ADR-264): the documents under one opened department check. */
  dashCheck: 'dash-check',
  /** ADR-312 — one check's "View all" page (/checks/<key>): the same columns as
   *  dashCheck, its own key so the full-width page's layout never resizes the
   *  home's 8-row tables. */
  dashCheckPage: 'dash-check-page',
  /** Home (ADR-264) Day Log view: today's entries. */
  dashDayLog: 'dash-day-log',
  /** +New DC (owner 2026-11-01, several NCs on one return DC): the Against NC
   *  tick list, the Against JW PO / DC tick list, and the chosen NCs' lines. */
  dcRtvNcPick: 'dc-rtv-nc-pick',
  dcRtvJwpoPick: 'dc-rtv-jwpo-pick',
  dcRtvNcLines: 'dc-rtv-nc-lines',
  /** Customer Material Stock Ledger (ADR-194): one row per movement. */
  partyStockLedger: 'party-stock-ledger',
  /** Design Work Log tabs: My Log, Daily View, Weekly View, Project Hours, Alerts. */
  designWorkLogEntries: 'design-work-log-entries',
  designWorkLogDaily: 'design-work-log-daily',
  designWorkLogWeekly: 'design-work-log-weekly',
  designWorkLogProjects: 'design-work-log-projects',
  designWorkLogUnlogged: 'design-work-log-unlogged',
  designWorkLogLowHours: 'design-work-log-low-hours',
  designWorkLogUtilization: 'design-work-log-utilization',
} as const;

export type TableKey = (typeof TABLE_KEYS)[keyof typeof TABLE_KEYS];

// DYNAMIC COLUMN IDS (ADR-199 Wave A): a screen whose columns are generated from
// data (QC Docs matrix, Alert drill, saved-report results) keeps ITS tableKey
// fixed and registered above — only the generated column ids are dynamic. Those
// ids are built with dynId(prefix, seed) in dynamic-columns.ts as
// `<prefix>.<seed>` (a short code prefix + a STABLE field off the item, never
// the array index), so a saved layout survives the data changing. Column-id
// prefixes are a local naming choice per screen and are NOT registered here —
// this register is for tableKeys and per-record key prefixes only.

// Screens that keep one saved layout PER RECORD append a stable code id to a
// prefix registered here. Same rules as above: never rename a shipped prefix.
export const TABLE_KEY_PREFIXES = {
  /** One layout per report: `report-<slug>` (reports/$slug, ADR-199 Phase 4). */
  report: 'report-',
} as const;
