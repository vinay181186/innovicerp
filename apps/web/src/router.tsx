import { createRouter } from '@tanstack/react-router';
import { activityLogListRoute } from './modules/activity-log/routes/list';
import { alertsConfigRoute } from './modules/alerts/routes/config';
import { alertsDashboardRoute } from './modules/alerts/routes/dashboard';
import { alertsDrillRoute } from './modules/alerts/routes/drill';
import { dashCheckPageRoute } from './modules/dashboard/routes/check-page';
import { bomMastersListRoute } from './modules/bom-master/routes/list';
import { bomMasterDetailRoute } from './modules/bom-master/routes/detail';
import { bomMasterNewRoute } from './modules/bom-master/routes/new';
import { bomMasterEditRoute } from './modules/bom-master/routes/edit';
import { mlBomsListRoute } from './modules/ml-bom/routes/list';
import { mlBomDetailRoute } from './modules/ml-bom/routes/detail';
import { mlBomNewRoute } from './modules/ml-bom/routes/new';
import { mlBomEditRoute } from './modules/ml-bom/routes/edit';
import { mlPlansListRoute } from './modules/ml-plan/routes/list';
import { mlPlanDetailRoute } from './modules/ml-plan/routes/detail';
import { mlPlanNewRoute } from './modules/ml-plan/routes/new';
import { mlPlanEditRoute } from './modules/ml-plan/routes/edit';
import { routeCardsListRoute } from './modules/route-cards/routes/list';
import { routeCardDetailRoute } from './modules/route-cards/routes/detail';
import { routeCardNewRoute } from './modules/route-cards/routes/new';
import { routeCardEditRoute } from './modules/route-cards/routes/edit';
import { itemRevisionPreviewRoute } from './modules/item-revisions/routes/preview';
import { drawingRevFixListRoute } from './modules/item-revisions/routes/fix-list';
import { ecrListRoute } from './modules/engineering-changes/routes/list';
import { ecrNewRoute } from './modules/engineering-changes/routes/new';
import { ecrDetailRoute } from './modules/engineering-changes/routes/detail';
import { ecrEditRoute } from './modules/engineering-changes/routes/edit';
import { drawingRegisterRoute } from './modules/item-revisions/routes/register';
import { revSubstitutionsRoute } from './modules/rev-substitutions/routes/list';
import { qcProcessesListRoute } from './modules/qc-processes/routes/list';
import { qcProcessDetailRoute } from './modules/qc-processes/routes/detail';
import { qcProcessNewRoute } from './modules/qc-processes/routes/new';
import { qcProcessEditRoute } from './modules/qc-processes/routes/edit';
import { tpiMastersListRoute } from './modules/tpi-masters/routes/list';
import { tpiMasterDetailRoute } from './modules/tpi-masters/routes/detail';
import { tpiMasterNewRoute } from './modules/tpi-masters/routes/new';
import { tpiMasterEditRoute } from './modules/tpi-masters/routes/edit';
import { costCentersListRoute } from './modules/cost-centers/routes/list';
import { costCenterDetailRoute } from './modules/cost-centers/routes/detail';
import { costCenterNewRoute } from './modules/cost-centers/routes/new';
import { costCenterEditRoute } from './modules/cost-centers/routes/edit';
import { usersListRoute } from './modules/users/routes/list';
import { userCreateRoute } from './modules/users/routes/create';
import { userEditRoute } from './modules/users/routes/edit';
import { settingsRoute } from './modules/settings/routes';
import { printTemplatesRoute } from './modules/print-templates/routes/editor';
import { accessControlListRoute } from './modules/access-control/routes/list';
import { approvalConfigRoute } from './modules/approval-config/routes/page';
import { approvalsRoute } from './modules/approvals/routes/page';
import { backupRoute } from './modules/backup/routes/page';
import { opLogListRoute } from './modules/op-log/routes/list';
import { scDashboardRoute } from './modules/sc-dashboard/routes/page';
import { soCycleTimeRoute } from './modules/so-cycle-time/routes/page';
import { stuckDashboardRoute } from './modules/stuck-dashboard/routes/page';
import { stockValuationRoute } from './modules/stock-valuation/routes/page';
import { soCostingListRoute } from './modules/so-costing/routes/list';
import { soCostingDetailRoute } from './modules/so-costing/routes/detail';
import { customerDispatchListRoute } from './modules/customer-dispatches/routes/list';
import { customerDispatchNewRoute } from './modules/customer-dispatches/routes/create';
import { customerDispatchDetailRoute } from './modules/customer-dispatches/routes/detail';
import { customerDispatchEditRoute } from './modules/customer-dispatches/routes/edit';
import { taskBoardRoute } from './modules/tasks/routes/board';
import { dayLogFileRoute } from './modules/day-logs/routes/file';
import { dailyTaskReportsRoute } from './modules/daily-task-reports/routes/list';
import { invoiceListRoute } from './modules/invoices/routes/list';
import { invoiceNewRoute } from './modules/invoices/routes/create';
import { invoiceDetailRoute } from './modules/invoices/routes/detail';
import { trashListRoute } from './modules/trash/routes/list';
import { clientsListRoute } from './modules/clients/routes/list';
import { clientDetailRoute } from './modules/clients/routes/detail';
import { clientEditRoute, clientNewRoute } from './modules/clients/routes/edit';
import { deliveryChallansListRoute } from './modules/delivery-challans/routes/list';
import { deliveryChallanDetailRoute } from './modules/delivery-challans/routes/detail';
import { deliveryChallanNewRoute } from './modules/delivery-challans/routes/create';
import { deliveryChallanEditRoute } from './modules/delivery-challans/routes/edit';
import { deliveryChallanReceiveRoute } from './modules/delivery-challans/routes/receive';
import { ncRegisterListRoute } from './modules/nc-register/routes/list';
import { searchRoute } from './modules/search/routes/results';
import { ncRegisterDetailRoute } from './modules/nc-register/routes/detail';
import { ncRegisterEditRoute } from './modules/nc-register/routes/edit';
import { ncRegisterNewRoute } from './modules/nc-register/routes/new';
import { itemsListRoute } from './modules/items/routes/list';
import { itemDetailRoute } from './modules/items/routes/detail';
import { itemEditRoute, itemNewRoute } from './modules/items/routes/edit';
import { goodsReceiptNotesListRoute } from './modules/goods-receipt-notes/routes/list';
import { goodsReceiptNoteDetailRoute } from './modules/goods-receipt-notes/routes/detail';
import {
  goodsReceiptNoteEditRoute,
  goodsReceiptNoteNewRoute,
} from './modules/goods-receipt-notes/routes/edit';
import { jobCardEditRoute } from './modules/job-cards/routes/edit';
import { jobCardsListRoute } from './modules/job-cards/routes/list';
import { jobCardNewRoute } from './modules/job-cards/routes/new';
import { jobCardStatusRoute } from './modules/job-cards/routes/status';
import { jobWorkOrdersListRoute } from './modules/job-work-orders/routes/list';
import { jobWorkOrderDetailRoute } from './modules/job-work-orders/routes/detail';
import { jobWorkOrderEditRoute, jobWorkOrderNewRoute } from './modules/job-work-orders/routes/edit';
import { machinesListRoute } from './modules/machines/routes/list';
import { machineDetailRoute } from './modules/machines/routes/detail';
import { machineEditRoute, machineNewRoute } from './modules/machines/routes/edit';
import { opEntryRoute } from './modules/op-entry/routes/index';
import { runningOpsRoute } from './modules/op-entry/routes/running';
import { machineLoadingRoute } from './modules/machine-loading/routes/list';
import { productionDashboardRoute } from './modules/production-dashboard/routes/index';
import { operatorsListRoute } from './modules/operators/routes/list';
import { operatorDetailRoute } from './modules/operators/routes/detail';
import { operatorEditRoute, operatorNewRoute } from './modules/operators/routes/edit';
import { rawMaterialRoute } from './modules/raw-material/routes/index';
import { assemblyDetailRoute } from './modules/assembly/routes/detail';
import { assemblyListRoute } from './modules/assembly/routes/list';
import { planDetailRoute } from './modules/plans/routes/detail';
import { planEditRoute } from './modules/plans/routes/edit';
import { plansListRoute } from './modules/plans/routes/list';
import { planNewRoute } from './modules/plans/routes/new';
import { productionOrdersListRoute } from './modules/production-orders/routes/list';
import { productionOrderNewRoute } from './modules/production-orders/routes/new';
import { productionOrderCloseRoute } from './modules/production-orders/routes/close';
import { productionOrderEditRoute } from './modules/production-orders/routes/edit';
import { productionOrderDetailRoute } from './modules/production-orders/routes/detail';
import { purchaseOrdersListRoute } from './modules/purchase-orders/routes/list';
import { purchaseOrderDetailRoute } from './modules/purchase-orders/routes/detail';
import { purchaseOrderEditRoute } from './modules/purchase-orders/routes/edit';
import { purchaseOrderFromPrRoute } from './modules/purchase-orders/routes/from-pr';
import { purchaseRequestsListRoute } from './modules/purchase-requests/routes/list';
import { incomingQcRoute } from './modules/incoming-qc/routes/index';
import { qcHistoryRoute } from './modules/qc-history/routes/index';
import { qcCallRegisterRoute } from './modules/qc-call-register/routes/index';
import { qcCommandRoute } from './modules/qc-command/routes/index';
import { qcDocumentsListRoute } from './modules/qc-documents/routes/list';
import { reportRunRoute } from './modules/reports/routes/run';
import { reportsListRoute } from './modules/reports/routes/list';
import { savedReportEditRoute } from './modules/saved-reports/routes/edit';
import { savedReportNewRoute } from './modules/saved-reports/routes/new';
import { savedReportRunRoute } from './modules/saved-reports/routes/run';
import { savedReportsListRoute } from './modules/saved-reports/routes/list';
import { purchaseRequestDetailRoute } from './modules/purchase-requests/routes/detail';
import {
  purchaseRequestEditRoute,
  purchaseRequestNewRoute,
} from './modules/purchase-requests/routes/edit';
import { salesOrdersListRoute } from './modules/sales-orders/routes/list';
import { salesOrderDetailRoute } from './modules/sales-orders/routes/detail';
import { salesOrderEditRoute, salesOrderNewRoute } from './modules/sales-orders/routes/edit';
import { soOverviewListRoute } from './modules/so-overview/routes/list';
import { soPlanningWorkflowRoute } from './modules/so-planning/routes/workflow';
import { soStatusDetailRoute } from './modules/so-status/routes/detail';
import { soStatusIndexRoute } from './modules/so-status/routes/index';
import { pendingSoValueRoute } from './modules/pending-so-value/routes/list';
import { storeIssuesListRoute } from './modules/store-issues/routes/list';
import { storeIssueNewRoute } from './modules/store-issues/routes/create';
import { stockCountDetailRoute } from './modules/stock-counts/routes/detail';
import { stockCountsListRoute } from './modules/stock-counts/routes/list';
import { instrumentsListRoute } from './modules/instruments/routes/list';
import { storeInventoryRoute } from './modules/store-inventory/routes/list';
import { reorderListRoute } from './modules/store-inventory/routes/reorder-list';
import { partyMaterialsListRoute } from './modules/party-materials/routes/list';
import { partyGrnListRoute } from './modules/party-grn/routes/list';
import { partyGrnNewRoute } from './modules/party-grn/routes/create';
import { partyGrnDetailRoute } from './modules/party-grn/routes/detail';
import { customerMaterialReturnsListRoute } from './modules/customer-material-returns/routes/list';
import { customerMaterialReturnNewRoute } from './modules/customer-material-returns/routes/create';
import { partyStockLedgerListRoute } from './modules/party-stock-ledger/routes/list';
import { jwDcListRoute } from './modules/jw-dc/routes/list';
import { jwDcOutwardNewRoute } from './modules/jw-dc/routes/outward-create';
import { jwDcInwardNewRoute } from './modules/jw-dc/routes/inward-create';
import { jwDcOutwardDetailRoute } from './modules/jw-dc/routes/detail';
import { designTrackerListRoute } from './modules/design-tracker/routes/list';
import { designProjectsListRoute } from './modules/design-projects/routes/list';
import { designProjectDetailRoute } from './modules/design-projects/routes/detail';
import { designIssuesListRoute } from './modules/design-issues/routes/list';
import { designWorkLogListRoute } from './modules/design-work-log/routes/list';
import { dailyReportRoute } from './modules/daily-report/routes/list';
import { soJwsoDaysRoute } from './modules/so-jwso-status/routes/days';
import { soJwsoDayRoute } from './modules/so-jwso-status/routes/day';
import { jwsoLineDaysRoute } from './modules/jwso-line-status/routes/days';
import { jwsoLineDayRoute } from './modules/jwso-line-status/routes/day';
import { soLineDaysRoute } from './modules/so-line-status/routes/days';
import { soLineDayRoute } from './modules/so-line-status/routes/day';
import { customerJwsoStatusRoute } from './modules/customer-jwso-status/routes/page';
import { soSalesReportRoute } from './modules/sales-report/routes/so';
import { jwsoSalesReportRoute } from './modules/sales-report/routes/jwso';
import { jcOpsRoute } from './modules/jc-ops/routes/list';
import { jobQueueRoute } from './modules/job-queue/routes/list';
import { productionScheduleRoute } from './modules/production-schedule/routes/list';
import { vendorsListRoute } from './modules/vendors/routes/list';
import { vendorDetailRoute } from './modules/vendors/routes/detail';
import { vendorEditRoute, vendorNewRoute } from './modules/vendors/routes/edit';
import { authCallbackRoute } from './routes/auth-callback';
import { authenticatedRoute } from './routes/_authenticated';
import { changePasswordRoute } from './routes/change-password';
import { indexRoute } from './routes/index';
import { loginRoute } from './routes/login';
import { resetPasswordRoute } from './routes/reset-password';
import { rootRoute } from './routes/__root';
// Primitive gallery (/__ui-kit). Registered below behind a flag, so it does not
// exist in an ordinary production build.
import { uiKitRoute } from './modules/ui-kit/routes/page';

const routeTree = rootRoute.addChildren([
  loginRoute,
  authCallbackRoute,
  resetPasswordRoute,
  // Local dev always; a deployed build only when VITE_ENABLE_UI_KIT is set at
  // BUILD time, which the ui-overhaul preview does and neither deploy-web.yml
  // (production) nor deploy-web-test.yml does. Vite inlines both as literals, so
  // in an ordinary production build this is an empty spread, the route never
  // exists, and the gallery module is tree-shaken out of the bundle entirely.
  ...(import.meta.env.DEV || import.meta.env.VITE_ENABLE_UI_KIT === 'true' ? [uiKitRoute] : []),
  authenticatedRoute.addChildren([
    indexRoute,
    changePasswordRoute,
    itemsListRoute,
    itemNewRoute,
    itemDetailRoute,
    itemEditRoute,
    clientsListRoute,
    clientNewRoute,
    clientDetailRoute,
    clientEditRoute,
    vendorsListRoute,
    vendorNewRoute,
    vendorDetailRoute,
    vendorEditRoute,
    machinesListRoute,
    machineNewRoute,
    machineDetailRoute,
    machineEditRoute,
    operatorsListRoute,
    operatorNewRoute,
    operatorDetailRoute,
    operatorEditRoute,
    rawMaterialRoute,
    opEntryRoute,
    runningOpsRoute,
    machineLoadingRoute,
    productionDashboardRoute,
    salesOrdersListRoute,
    salesOrderNewRoute,
    salesOrderDetailRoute,
    salesOrderEditRoute,
    soStatusIndexRoute,
    soStatusDetailRoute,
    pendingSoValueRoute,
    storeIssuesListRoute,
    storeIssueNewRoute,
    stockCountsListRoute,
    stockCountDetailRoute,
    instrumentsListRoute,
    storeInventoryRoute,
    reorderListRoute,
    partyMaterialsListRoute,
    partyGrnListRoute,
    partyGrnNewRoute,
    partyGrnDetailRoute,
    customerMaterialReturnsListRoute,
    customerMaterialReturnNewRoute,
    partyStockLedgerListRoute,
    jwDcListRoute,
    jwDcOutwardNewRoute,
    jwDcInwardNewRoute,
    jwDcOutwardDetailRoute,
    designTrackerListRoute,
    designProjectsListRoute,
    designProjectDetailRoute,
    designIssuesListRoute,
    designWorkLogListRoute,
    dailyReportRoute,
    soJwsoDaysRoute,
    soJwsoDayRoute,
    jwsoLineDaysRoute,
    jwsoLineDayRoute,
    soLineDaysRoute,
    soLineDayRoute,
    customerJwsoStatusRoute,
    soSalesReportRoute,
    jwsoSalesReportRoute,
    jcOpsRoute,
    jobQueueRoute,
    productionScheduleRoute,
    soOverviewListRoute,
    soPlanningWorkflowRoute,
    plansListRoute,
    planNewRoute,
    planDetailRoute,
    planEditRoute,
    // Production Orders (ADR-170). `new` and `close` before `$id` so neither
    // path is eaten by the detail param route.
    productionOrdersListRoute,
    productionOrderNewRoute,
    productionOrderCloseRoute,
    productionOrderEditRoute,
    productionOrderDetailRoute,
    assemblyListRoute,
    assemblyDetailRoute,
    jobWorkOrdersListRoute,
    jobWorkOrderNewRoute,
    jobWorkOrderDetailRoute,
    jobWorkOrderEditRoute,
    jobCardsListRoute,
    jobCardNewRoute,
    jobCardEditRoute,
    jobCardStatusRoute,
    purchaseRequestsListRoute,
    purchaseRequestNewRoute,
    purchaseRequestDetailRoute,
    purchaseRequestEditRoute,
    // Order matters: the more-specific /purchase-orders/from-pr must beat
    // /purchase-orders/$id.
    purchaseOrderFromPrRoute,
    purchaseOrdersListRoute,
    purchaseOrderDetailRoute,
    purchaseOrderEditRoute,
    goodsReceiptNoteNewRoute,
    goodsReceiptNotesListRoute,
    goodsReceiptNoteDetailRoute,
    goodsReceiptNoteEditRoute,
    // Order matters: /nc-register/new + /nc-register/$id/edit win against /$id.
    ncRegisterNewRoute,
    ncRegisterListRoute,
    // Global search results page (header search box lands here).
    searchRoute,
    ncRegisterEditRoute,
    ncRegisterDetailRoute,
    deliveryChallansListRoute,
    deliveryChallanNewRoute,
    deliveryChallanDetailRoute,
    deliveryChallanEditRoute,
    deliveryChallanReceiveRoute,
    // Order matters: /reports/$slug last so /reports beats it for the list view.
    reportsListRoute,
    reportRunRoute,
    // Order matters: /saved-reports/new + /saved-reports/$id/edit win against /$id.
    savedReportNewRoute,
    savedReportsListRoute,
    savedReportEditRoute,
    savedReportRunRoute,
    activityLogListRoute,
    incomingQcRoute,
    qcHistoryRoute,
    qcCallRegisterRoute,
    qcCommandRoute,
    qcDocumentsListRoute,
    // Order matters: /alerts/config beats /alerts/$code; /alerts list comes
    // before either so /alerts on its own resolves to the dashboard.
    alertsDashboardRoute,
    alertsConfigRoute,
    alertsDrillRoute,
    // ADR-312 — a home check's "View all N" page.
    dashCheckPageRoute,
    // BOM Master — order: new before $id before $id/edit so static path wins.
    bomMastersListRoute,
    bomMasterNewRoute,
    bomMasterDetailRoute,
    bomMasterEditRoute,
    // Multi-Level BOM (ADR-225) — same ordering rule.
    mlBomsListRoute,
    mlBomNewRoute,
    mlBomDetailRoute,
    mlBomEditRoute,
    // Multi-Level Plan (ADR-225 phase 3) — same ordering rule.
    mlPlansListRoute,
    mlPlanNewRoute,
    mlPlanDetailRoute,
    mlPlanEditRoute,
    // Route Cards — same ordering rule.
    routeCardsListRoute,
    routeCardNewRoute,
    routeCardDetailRoute,
    routeCardEditRoute,
    // Drawing page — one Item + Drawing Rev (ABC/1).
    itemRevisionPreviewRoute,
    // Drawing Rev Fix List (Phase D hand-fix lists).
    drawingRevFixListRoute,
    // ADR-291 — Engineering Change (ECR).
    ecrListRoute,
    ecrNewRoute,
    ecrDetailRoute,
    ecrEditRoute,
    drawingRegisterRoute,
    revSubstitutionsRoute,
    qcProcessesListRoute,
    qcProcessNewRoute,
    qcProcessDetailRoute,
    qcProcessEditRoute,
    // TPI Master — sibling of QC Process Master in Quality → Master. Same
    // ordering rule: `new` before `$id` so /tpi-masters/new isn't eaten by the
    // detail param route.
    tpiMastersListRoute,
    tpiMasterNewRoute,
    tpiMasterDetailRoute,
    tpiMasterEditRoute,
    costCentersListRoute,
    costCenterNewRoute,
    costCenterDetailRoute,
    costCenterEditRoute,
    usersListRoute,
    userCreateRoute,
    userEditRoute,
    settingsRoute,
    printTemplatesRoute,
    accessControlListRoute,
    approvalConfigRoute,
    approvalsRoute,
    backupRoute,
    opLogListRoute,
    scDashboardRoute,
    soCycleTimeRoute,
    stuckDashboardRoute,
    stockValuationRoute,
    soCostingListRoute,
    soCostingDetailRoute,
    customerDispatchListRoute,
    customerDispatchNewRoute,
    customerDispatchDetailRoute,
    customerDispatchEditRoute,
    taskBoardRoute,
    dayLogFileRoute,
    dailyTaskReportsRoute,
    invoiceListRoute,
    invoiceNewRoute,
    invoiceDetailRoute,
    trashListRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
