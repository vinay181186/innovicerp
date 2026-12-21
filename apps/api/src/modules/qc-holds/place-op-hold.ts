// POST /qc-holds (ADR-340) — hold pieces of a QC operation without accepting or
// deviating any. Same right, same guards and same row lock as Submit QC
// (op-entry/qc-op-gate.ts); writes the hold and its activity row only — no
// op_log entry. A save that also accepts / deviates sends holdQty on Submit QC.

import type { PlaceQcOpHoldInput, QcHoldsResult } from '@innovic/shared';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import { AuthorizationError } from '../../lib/errors';
import { assertFitsOpQcPending, openQcOpForEntry } from '../op-entry/qc-op-gate';
import { placeQcHoldTx } from './service';

export async function placeQcOpHold(
  input: PlaceQcOpHoldInput,
  user: AuthContext,
): Promise<QcHoldsResult> {
  await requireFormAccess(user, 'qc_submit', 'entry');
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  const companyId = user.companyId;
  const { jcOpId, holdQty, holdReason } = input;
  return withUserContext(user, async (tx) => {
    await openQcOpForEntry(tx, companyId, jcOpId, true);
    await assertFitsOpQcPending(tx, companyId, jcOpId, { inspected: 0, newHold: holdQty });
    await placeQcHoldTx(tx, companyId, { kind: 'jc_op', id: jcOpId }, holdQty, holdReason, user);
    return { ok: true as const };
  });
}
