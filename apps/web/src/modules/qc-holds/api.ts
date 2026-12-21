// QC Hold (ADR-340) — the two writes of the web app: hold pieces of a QC
// operation, and release holds. A hold on a GRN / Party GRN line, or one saved
// together with Accepted / Deviated, rides that screen's own QC save instead.
//
// No query lives here: open holds arrive on the rows that show QC Pending
// (`qcHolds`), so this module has no refresh root of its own.

import type { PlaceQcOpHoldInput, QcHoldsResult, ReleaseQcHoldsInput } from '@innovic/shared';
import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { dashboardKeys } from '@/modules/dashboard/api';
import { goodsReceiptNotesKeys } from '@/modules/goods-receipt-notes/api';
import { incomingQcKeys } from '@/modules/incoming-qc/api';
import { opEntryKeys } from '@/modules/op-entry/api';
import { partyGrnKeys } from '@/modules/party-grn/api';
import { qcHistoryKeys } from '@/modules/qc-history/api';
import { tpiKeys } from '@/modules/tpi/api';

/** Every screen that shows a hold or the qty it blocks. Also what a live
 *  `qc_holds` change refreshes on other PCs (lib/live-updates/table-keys.ts). */
export const QC_HOLD_VIEWS: readonly QueryKey[] = [
  qcHistoryKeys.all,
  incomingQcKeys.all,
  partyGrnKeys.all,
  goodsReceiptNotesKeys.all,
  opEntryKeys.all,
  tpiKeys.all,
  activityLogKeys.all,
  dashboardKeys.home(),
];

function invalidateQcHoldViews(qc: QueryClient): void {
  for (const queryKey of QC_HOLD_VIEWS) void qc.invalidateQueries({ queryKey });
}

// Both refresh on SETTLED, not only on success: after a timeout or a 409
// ("already released by …") the screen must show what the server now holds.

/** POST /qc-holds — hold pieces of a QC operation without accepting or
 *  deviating any. Give it its own save key, not the qc-log one (§20). */
export function usePlaceQcOpHold(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<QcHoldsResult, Error, PlaceQcOpHoldInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<QcHoldsResult>('/qc-holds', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSettled: () => invalidateQcHoldViews(qc),
  });
}

/** POST /qc-holds/release — release the ticked holds, all or none. */
export function useReleaseQcHolds(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<QcHoldsResult, Error, ReleaseQcHoldsInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<QcHoldsResult>('/qc-holds/release', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSettled: () => invalidateQcHoldViews(qc),
  });
}
