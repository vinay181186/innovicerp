// ADR-350: tells QC that a Party GRN was received (pop-up only; the bell note
// is the activity rule PartyGrn CREATE, dashboard/personal/note-rules.ts, with
// the same right). THE one writer of work_notices kind party_grn_qc. Called by
// both Party GRN creates (JWSO and Equipment SO) in their transaction, so a
// GRN that is not saved tells nobody.

import { afterCommit } from '../../db/after-commit';
import { workNotices } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { listUsersWithRight } from '../access-control/users-with-right';
import { kickPushSender } from '../push/kick';
import { workNoticesOn } from './switch';

/** One row per person who may enter Incoming QC, except the GRN's maker. In
 *  its own savepoint: a message that fails is logged, never the GRN. */
export async function recordPartyGrnQcNotices(
  tx: DbTransaction,
  grn: { companyId: string; partyGrnId: string; receivedQty: number; actorId: string },
): Promise<void> {
  if (!workNoticesOn()) return;
  try {
    const written = await tx.transaction(async (sp) => {
      const people = await listUsersWithRight(
        sp as DbTransaction,
        grn.companyId,
        'qc_incoming',
        'entry',
        { includeAdmins: true },
      );
      const rows = people
        .filter((p) => p.id !== grn.actorId)
        .map((p) => ({
          companyId: grn.companyId,
          recipientId: p.id,
          kind: 'party_grn_qc',
          partyGrnId: grn.partyGrnId,
          qty: grn.receivedQty,
          totalQty: grn.receivedQty,
          createdBy: grn.actorId,
          updatedBy: grn.actorId,
        }));
      if (rows.length) await sp.insert(workNotices).values(rows).onConflictDoNothing();
      return rows.length;
    });
    if (written > 0) afterCommit(kickPushSender);
  } catch (err) {
    const { logger } = await import('../../lib/logger');
    logger.error({ err, partyGrnId: grn.partyGrnId }, 'Party GRN QC notices failed');
  }
}
