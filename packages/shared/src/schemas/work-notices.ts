// Work notices (ADR-350, owner 2026-12-24): the department whose turn it is
// hears of new work.
//   jc_issue_ready — Store: a released JWSO Job Card has customer material to
//                    issue. Feeds the bell AND the pop-up.
//   party_grn_qc   — QC: a Party GRN was received. Feeds the pop-up only; the
//                    bell note is the activity rule PartyGrn CREATE.

export const WORK_NOTICE_KINDS = ['jc_issue_ready', 'party_grn_qc'] as const;
export type WorkNoticeKind = (typeof WORK_NOTICE_KINDS)[number];

/** The words after the Job Card's number, the same in the bell and the pop-up.
 *  Nothing left to issue → the fact at that time, no call to act. */
export function jcIssueNoticeText(f: { qty: number; open: boolean }): string {
  return f.open ? `released: ${f.qty} to issue` : `released with ${f.qty} to issue`;
}
