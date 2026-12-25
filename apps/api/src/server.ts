import type { MeResponse } from '@innovic/shared';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import sensible from '@fastify/sensible';
import Fastify from 'fastify';
import { pingDatabase } from './db/client';
import { resolveCorsOrigin } from './lib/cors';
import { env } from './lib/env';
import { AuthenticationError } from './lib/errors';
import { logger } from './lib/logger';
import { initSentry } from './lib/sentry';
import { accessControlRoutes } from './modules/access-control/routes';
import { activityLogRoutes } from './modules/activity-log/routes';
import { approvalConfigRoutes } from './modules/approval-config/routes';
import { approvalsRoutes } from './modules/approvals/routes';
import { cancelRequestsRoutes } from './modules/cancel-requests/routes';
import { lineUndoRoutes } from './modules/line-undo/routes';
import { qcHoldsRoutes } from './modules/qc-holds/routes';
import { documentEditsRoutes } from './modules/document-edits/routes';
import { authRecoveryRoutes } from './modules/auth-recovery/routes';
import { backupRoutes } from './modules/backup/routes';
import { dataIntegrityRoutes } from './modules/data-integrity/routes';
import { opLogViewerRoutes } from './modules/op-log-viewer/routes';
import { ospProcessesRoutes } from './modules/osp-processes/routes';
import { scDashboardRoutes } from './modules/sc-dashboard/routes';
import { soCycleTimeRoutes } from './modules/so-cycle-time/routes';
import { stuckDashboardRoutes } from './modules/stuck-dashboard/routes';
import { customerDispatchesRoutes } from './modules/customer-dispatches/routes';
import { invoicesRoutes } from './modules/invoices/routes';
import { tasksRoutes } from './modules/tasks/routes';
import { dailyTaskReportsRoutes } from './modules/daily-task-reports/routes';
import { dayLogsRoutes } from './modules/day-logs/routes';
import { orderOptionsRoutes } from './modules/order-options/routes';
import { soCostingRoutes } from './modules/so-costing/routes';
import { stockValuationRoutes } from './modules/stock-valuation/routes';
import { trashRoutes } from './modules/trash/routes';
import { globalSearchRoutes } from './modules/global-search/routes';
import { aiChatRoutes } from './modules/ai-chat/routes';
import { assemblyRoutes } from './modules/assembly/routes';
import { alertsRoutes } from './modules/alerts/routes';
import { startAlertsWorker, stopAlertsWorker } from './modules/alerts/worker-boot';
import { bomMasterRoutes } from './modules/bom-master/routes';
import { mlBomRoutes } from './modules/ml-bom/routes';
import { mlPlanRoutes } from './modules/ml-plan/routes';
import { importTemplateRoutes } from './modules/import-templates/routes';
import { clientsRoutes } from './modules/clients/routes';
import { dashboardRoutes } from './modules/dashboard/routes';
import { userPrefsRoutes } from './modules/user-prefs/routes';
import { pushRoutes } from './modules/push/routes';
import {
  startProCloseNoticeJob,
  stopProCloseNoticeJob,
} from './modules/production-orders/close-notices';
import { startJcIssueNoticeJob, stopJcIssueNoticeJob } from './modules/work-notices/jc-issue';
import { startPushSender, stopPushSender } from './modules/push/sender';
import { deliveryChallansRoutes } from './modules/delivery-challans/routes';
import { itemsRoutes } from './modules/items/routes';
import { jobCardsRoutes } from './modules/job-cards/routes';
import { jobWorkOrdersRoutes } from './modules/job-work-orders/routes';
import { machineGroupsRoutes } from './modules/machine-groups/routes';
import { machinesRoutes } from './modules/machines/routes';
import { materialGradesRoutes } from './modules/material-grades/routes';
import { materialSizesRoutes } from './modules/material-sizes/routes';
import { ncRegisterRoutes } from './modules/nc-register/routes';
import { opEntryRoutes } from './modules/op-entry/routes';
import { goodsReceiptNotesRoutes } from './modules/goods-receipt-notes/routes';
import { operatorsRoutes } from './modules/operators/routes';
import { plansRoutes } from './modules/plans/routes';
import { productionOrdersRoutes } from './modules/production-orders/routes';
import { purchaseOrdersRoutes } from './modules/purchase-orders/routes';
import { purchaseRequestsRoutes } from './modules/purchase-requests/routes';
import { companiesRoutes } from './modules/companies/routes';
import { costCentersRoutes } from './modules/cost-centers/routes';
import { incomingQcRoutes } from './modules/incoming-qc/routes';
import { qcHistoryRoutes } from './modules/qc-history/routes';
import { capaRoutes } from './modules/capa/routes';
import { tpiRoutes } from './modules/tpi/routes';
import { reportTypesRoutes } from './modules/report-types/routes';
import { soQcStatusRoutes } from './modules/so-qc-status/routes';
import { qcDocumentsRoutes } from './modules/qc-documents/routes';
import { soDocumentsRoutes } from './modules/so-documents/routes';
import { jwsoDocumentsRoutes } from './modules/jwso-documents/routes';
import { drawingFilesRoutes } from './modules/drawing-files/routes';
import { itemImagesRoutes } from './modules/item-images/routes';
import { qcCommandRoutes } from './modules/qc-command/routes';
import { qcProcessesRoutes } from './modules/qc-processes/routes';
import { tpiMastersRoutes } from './modules/tpi-masters/routes';
import { printTemplatesRoutes } from './modules/print-templates/routes';
import { reportsRoutes } from './modules/reports/routes';
import { routeCardRoutes } from './modules/route-cards/routes';
import { itemRevisionRoutes } from './modules/item-revisions/routes';
import { revSubstitutionRoutes } from './modules/rev-substitutions/routes';
import { engineeringChangeRoutes } from './modules/engineering-changes/routes';
import { savedReportsRoutes } from './modules/saved-reports/routes';
import { storeTransactionsRoutes } from './modules/store-transactions/routes';
import { docNumbersRoutes } from './modules/doc-numbers/routes';
import { salesOrdersRoutes } from './modules/sales-orders/routes';
import { soOverviewRoutes } from './modules/so-overview/routes';
import { soPlanningRoutes } from './modules/so-planning/routes';
import { soStatusRoutes } from './modules/so-status/routes';
import { soJwsoStatusRoutes } from './modules/so-jwso-status/routes';
import { jwsoLineStatusRoutes } from './modules/jwso-line-status/routes';
import { soLineStatusRoutes } from './modules/so-line-status/routes';
import { customerJwsoStatusRoutes } from './modules/customer-jwso-status/routes';
import { salesReportRoutes } from './modules/sales-report/routes';
import {
  startSoStatusSnapshotJob,
  stopSoStatusSnapshotJob,
} from './modules/so-jwso-status/snapshot-job';
import { soTimelineRoutes } from './modules/so-timeline/routes';
import { flowViewsRoutes } from './modules/flow-views/routes';
import { pendingSoValueRoutes } from './modules/pending-so-value/routes';
import { storeIssuesRoutes } from './modules/store-issues/routes';
import { materialRoutes } from './modules/material/routes';
import { stockCountsRoutes } from './modules/stock-counts/routes';
import { storeInventoryRoutes } from './modules/store-inventory/routes';
import { ospWipRoutes } from './modules/osp-wip/routes';
import { machineLoadingRoutes } from './modules/machine-loading/routes';
import { productionDashboardRoutes } from './modules/production-dashboard/routes';
import { toolIssuesRoutes } from './modules/tool-issues/routes';
import { instrumentsRoutes } from './modules/instruments/routes';
import { partyMaterialsRoutes } from './modules/party-materials/routes';
import { partyGrnRoutes } from './modules/party-grn/routes';
import { partyStockLedgerRoutes } from './modules/party-stock-ledger/routes';
import { partyMaterialIssuesRoutes } from './modules/party-material-issues/routes';
import { customerMaterialReturnsRoutes } from './modules/customer-material-returns/routes';
import { jwReturnsRoutes } from './modules/jw-returns/routes';
import { jwInvoicesRoutes } from './modules/jw-invoices/routes';
import { jwDcRoutes } from './modules/jw-dc/routes';
import { designTrackerRoutes } from './modules/design-tracker/routes';
import { designProjectsRoutes } from './modules/design-projects/routes';
import { designIssuesRoutes } from './modules/design-issues/routes';
import { designWorkLogRoutes } from './modules/design-work-log/routes';
import { prodJwListRoutes } from './modules/prod-jw-list/routes';
import { dailyReportRoutes } from './modules/daily-report/routes';
import { jcOpsRoutes } from './modules/jc-ops/routes';
import { shopFloorRoutes } from './modules/shop-floor/routes';
import { jobQueueRoutes } from './modules/job-queue/routes';
import { productionScheduleRoutes } from './modules/production-schedule/routes';
import { usersRoutes } from './modules/users/routes';
import { vendorsRoutes } from './modules/vendors/routes';
import { authPlugin } from './plugins/auth';
import { errorHandlerPlugin } from './plugins/error-handler';
import { idempotencyPlugin } from './plugins/idempotency';

initSentry();

const app = Fastify({
  loggerInstance: logger,
  trustProxy: true,
  disableRequestLogging: false,
});

await app.register(helmet);
await app.register(cors, {
  origin: resolveCorsOrigin(),
  credentials: true,
});
await app.register(sensible);
await app.register(errorHandlerPlugin);
await app.register(authPlugin);
// ADR-172: repeat writes (same user + Idempotency-Key) are answered with the
// first run's stored result instead of running the handler twice. Must sit
// after authPlugin (it keys on req.user) and before every route.
await app.register(idempotencyPlugin);

// Liveness probe — used by Railway's healthcheck. ALWAYS returns 200 if
// the server is responding. Doesn't depend on downstream services so a
// Supabase blip can't roll back a Railway deploy. Standard k8s split.
//
// Previous behaviour (returning 503 on DB outage) caused the deploy
// failures captured in screenshot ER1_08-05-26 — cold-start /health
// timed out → Railway healthcheck fail → rollback. See `/readyz` for
// the DB-aware variant used by monitoring tools (Better Stack etc.).
app.get('/health', async () => ({
  ok: true,
  env: env.NODE_ENV,
  version: '0.0.0',
  gitSha: env.GIT_SHA ?? null,
  timestamp: new Date().toISOString(),
}));

// Readiness probe — DB-aware. 503 when the DB ping fails or times out.
// Use this in Better Stack / external uptime monitoring; do NOT wire to
// the platform healthcheck or you re-introduce the deploy-rollback bug.
app.get('/readyz', async (_req, reply) => {
  const dbStatus = await pingDatabase();
  reply.code(dbStatus.ok ? 200 : 503);
  return {
    ok: dbStatus.ok,
    db: dbStatus.ok ? 'up' : 'down',
    ...(dbStatus.ok ? {} : { dbError: dbStatus.error }),
    env: env.NODE_ENV,
    version: '0.0.0',
    gitSha: env.GIT_SHA ?? null,
    timestamp: new Date().toISOString(),
  };
});

app.get('/me', async (req): Promise<MeResponse> => {
  if (!req.user) throw new AuthenticationError();
  return req.user;
});

await app.register(itemsRoutes);
await app.register(clientsRoutes);
await app.register(vendorsRoutes);
await app.register(machinesRoutes);
// Machine Master tab 2 — the Machine Group master behind the same form key.
await app.register(machineGroupsRoutes);
await app.register(machineLoadingRoutes);
await app.register(productionDashboardRoutes);
await app.register(operatorsRoutes);
// Raw Material Master — two masters (Grade | Size) behind one menu entry.
await app.register(materialGradesRoutes);
await app.register(materialSizesRoutes);
await app.register(opEntryRoutes);
await app.register(salesOrdersRoutes);
await app.register(docNumbersRoutes);
await app.register(soStatusRoutes);
// ADR-325 — SO / JWSO status by day.
await app.register(soJwsoStatusRoutes);
// ADR-333 — JWSO Line / Qty Status by day.
await app.register(jwsoLineStatusRoutes);
// ADR-357 — SO Line / Qty Status by day.
await app.register(soLineStatusRoutes);
// ADR-337 — Customer JWSO Status.
await app.register(customerJwsoStatusRoutes);
// ADR-354 — SO / JWSO Sales Report.
await app.register(salesReportRoutes);
await app.register(soOverviewRoutes);
await app.register(soPlanningRoutes);
await app.register(soTimelineRoutes);
await app.register(flowViewsRoutes);
await app.register(pendingSoValueRoutes);
await app.register(storeIssuesRoutes);
await app.register(materialRoutes);
await app.register(stockCountsRoutes);
await app.register(storeInventoryRoutes);
await app.register(ospWipRoutes);
await app.register(toolIssuesRoutes);
await app.register(instrumentsRoutes);
await app.register(partyMaterialsRoutes);
await app.register(partyGrnRoutes);
await app.register(partyStockLedgerRoutes);
await app.register(partyMaterialIssuesRoutes);
await app.register(customerMaterialReturnsRoutes);
await app.register(jwReturnsRoutes);
await app.register(jwInvoicesRoutes);
await app.register(jwDcRoutes);
await app.register(designTrackerRoutes);
await app.register(designProjectsRoutes);
await app.register(designIssuesRoutes);
await app.register(designWorkLogRoutes);
await app.register(prodJwListRoutes);
await app.register(dailyReportRoutes);
await app.register(jcOpsRoutes);
await app.register(shopFloorRoutes);
await app.register(jobQueueRoutes);
await app.register(productionScheduleRoutes);
await app.register(plansRoutes);
await app.register(productionOrdersRoutes);
await app.register(assemblyRoutes);
await app.register(jobWorkOrdersRoutes);
await app.register(jobCardsRoutes);
await app.register(purchaseRequestsRoutes);
await app.register(purchaseOrdersRoutes);
await app.register(documentEditsRoutes);
await app.register(goodsReceiptNotesRoutes);
await app.register(storeTransactionsRoutes);
await app.register(ncRegisterRoutes);
await app.register(deliveryChallansRoutes);
await app.register(dashboardRoutes);
await app.register(userPrefsRoutes);
await app.register(pushRoutes);
await app.register(incomingQcRoutes);
await app.register(qcHistoryRoutes);
await app.register(capaRoutes);
await app.register(tpiRoutes);
await app.register(reportTypesRoutes);
await app.register(soQcStatusRoutes);
await app.register(qcDocumentsRoutes);
await app.register(soDocumentsRoutes);
await app.register(jwsoDocumentsRoutes);
// Server-minted links to drawing files (0120/0121). The browser no longer signs
// its own Storage URLs — this route checks who is asking and logs every one.
await app.register(drawingFilesRoutes);
// Server-minted links to item product images (0136). Same private bucket,
// no per-view log and no download gate — a picture, not a drawing.
await app.register(itemImagesRoutes);
await app.register(qcCommandRoutes);
await app.register(reportsRoutes);
await app.register(savedReportsRoutes);
await app.register(activityLogRoutes);
await app.register(alertsRoutes);
await app.register(bomMasterRoutes);
await app.register(mlBomRoutes);
await app.register(mlPlanRoutes);
await app.register(importTemplateRoutes);
await app.register(routeCardRoutes);
await app.register(itemRevisionRoutes);
await app.register(revSubstitutionRoutes);
await app.register(engineeringChangeRoutes);
await app.register(qcProcessesRoutes);
await app.register(tpiMastersRoutes);
await app.register(printTemplatesRoutes);
await app.register(costCentersRoutes);
await app.register(usersRoutes);
await app.register(companiesRoutes);
await app.register(accessControlRoutes);
await app.register(approvalConfigRoutes);
await app.register(approvalsRoutes);
// ADR-235 — the standard Cancel Request (preview / request / decide / withdraw).
await app.register(cancelRequestsRoutes);
// ADR-324 — the Undo list of a JWSO line.
await app.register(lineUndoRoutes);
// ADR-340 — hold only / Release QC Hold.
await app.register(qcHoldsRoutes);
await app.register(opLogViewerRoutes);
await app.register(ospProcessesRoutes);
await app.register(dataIntegrityRoutes);
await app.register(trashRoutes);
await app.register(globalSearchRoutes);
// ADR-293 — super-admin read-only AI chat.
await app.register(aiChatRoutes);
await app.register(backupRoutes);
await app.register(scDashboardRoutes);
await app.register(soCycleTimeRoutes);
await app.register(stuckDashboardRoutes);
await app.register(customerDispatchesRoutes);
await app.register(invoicesRoutes);
await app.register(soCostingRoutes);
await app.register(stockValuationRoutes);
await app.register(tasksRoutes);
await app.register(dailyTaskReportsRoutes);
await app.register(dayLogsRoutes);
await app.register(orderOptionsRoutes);
// Public: forgot-password (the API emails the reset link itself).
await app.register(authRecoveryRoutes);

try {
  await app.listen({ port: env.PORT ?? env.API_PORT, host: '0.0.0.0' });
} catch (err) {
  logger.error({ err }, 'failed to start server');
  process.exit(1);
}

// Alerts BullMQ worker — boots AFTER app.listen so a worker startup failure
// (missing Redis, bad Resend creds) doesn't roll back the api deploy.
// Without REDIS_URL the worker stays in stub mode and this is a quiet no-op.
try {
  await startAlertsWorker();
} catch (err) {
  logger.error({ err }, 'alerts worker failed to start; api stays up');
}

// ADR-309 task pop-up sender (Web Push). Never under test; without VAPID keys
// it only marks pending notices 'off'.
if (env.NODE_ENV !== 'test') {
  try {
    startPushSender(logger);
  } catch (err) {
    logger.error({ err }, 'task pop-up sender failed to start; api stays up');
  }
}

// ADR-325 — the SO / JWSO status saved copy, every 10 min. Never under test;
// SO_STATUS_SNAPSHOT_ENABLED=false switches it off.
if (env.NODE_ENV !== 'test') {
  try {
    startSoStatusSnapshotJob(logger);
  } catch (err) {
    logger.error({ err }, 'SO / JWSO status snapshot timer failed to start; api stays up');
  }
}

// ADR-344 — Production Orders ready to close, every 5 min. Never under test;
// PRO_CLOSE_NOTICES_ENABLED=false switches it off.
if (env.NODE_ENV !== 'test') {
  try {
    startProCloseNoticeJob(logger);
  } catch (err) {
    logger.error({ err }, 'ready-to-close notice timer failed to start; api stays up');
  }
}

// ADR-350 — Job Cards with material to issue, every 5 min. Never under test;
// WORK_NOTICES_ENABLED=false switches it off.
if (env.NODE_ENV !== 'test') {
  try {
    startJcIssueNoticeJob(logger);
  } catch (err) {
    logger.error({ err }, 'item-to-issue notice timer failed to start; api stays up');
  }
}

process.on('SIGTERM', () => {
  void (async () => {
    logger.info('SIGTERM received — shutting down alerts worker + http server');
    try {
      await stopAlertsWorker();
      stopPushSender();
      stopSoStatusSnapshotJob();
      stopProCloseNoticeJob();
      stopJcIssueNoticeJob();
      await app.close();
    } finally {
      process.exit(0);
    }
  })();
});
