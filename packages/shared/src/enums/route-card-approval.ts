// ADR-253 / ADR-277 — a Route Card's approval state (route_cards.approval_status).
//
//   draft    — "Draft": saved by its creator and not sent. Not on any approver's
//              list, not usable. Stays Route Card Rev 0 until first submitted.
//   pending  — "Pending Approval": sent for approval (Save & Submit, Submit for
//              Approval), or a card a Job Card / Plan Execute / Trash Restore
//              brought in. LOCKED: no edit and no delete until the approver
//              decides — except the approver (Edit + Approve ticks), who may
//              correct it before deciding (ADR-329). Not usable.
//   approved — usable. Edits to an approved card follow the company
//              Document Edit Approval switch (ADR-249 engine).
//   rejected — "Returned to Creator" (owner 2026-11-06): sent back with a reason;
//              still not usable. Editable again; goes back to `pending` only when
//              the creator submits it. The stored value stays `rejected`.
//
// Always on — there is no switch for new-card approval (owner, 2026-10-24).
export const ROUTE_CARD_APPROVAL_STATUSES = ['draft', 'pending', 'approved', 'rejected'] as const;
export type RouteCardApprovalStatus = (typeof ROUTE_CARD_APPROVAL_STATUSES)[number];

/** The approver's action that sends a card back (stored as `rejected`). */
export const ROUTE_CARD_RETURN_ACTION = 'Return to Creator';

export const ROUTE_CARD_APPROVAL_LABEL: Record<RouteCardApprovalStatus, string> = {
  draft: 'Draft',
  pending: 'Pending Approval',
  approved: 'Approved',
  rejected: 'Returned to Creator',
};

/** ADR-277 — the one refusal for an edit or delete of a card with the approver. */
export const ROUTE_CARD_LOCKED_MESSAGE =
  'This Route Card is waiting for approval and cannot be changed until the approver decides.';

/** ADR-277 — sent for approval: nobody may edit or delete it until decided. */
export function isRouteCardLocked(status: RouteCardApprovalStatus | string): boolean {
  return status === 'pending';
}

/** ADR-277 — the only states Submit for Approval / Save & Submit moves from. */
export function canSubmitRouteCardStatus(status: RouteCardApprovalStatus | string): boolean {
  return status === 'draft' || status === 'rejected';
}

/** The three Route Card Master ticks the edit rule reads. */
export interface RouteCardEditRights {
  entry: boolean;
  edit: boolean;
  approve: boolean;
}

/** ADR-329 (owner 2026-12-03) — the approver corrects a card waiting for
 *  approval before deciding: needs BOTH the Edit and the Approve tick. The card
 *  keeps its Rev (never live) and stays Pending until Approve / Save & Approve. */
export function canApproverEditRouteCard(
  card: { approvalStatus: RouteCardApprovalStatus | string },
  rights: Pick<RouteCardEditRights, 'edit' | 'approve'>,
): boolean {
  return isRouteCardLocked(card.approvalStatus) && rights.edit && rights.approve;
}

/** ADR-277 / ADR-329 — THE edit rule, used by the server and by every screen. A
 *  card waiting for approval: only the approver (Edit + Approve ticks).
 *  Otherwise the Edit right; or the Entry right on the user's OWN Draft /
 *  Rejected card, so whoever may create a card can finish it. */
export function canEditRouteCard(
  card: { approvalStatus: RouteCardApprovalStatus | string; createdBy: string },
  userId: string | null | undefined,
  rights: RouteCardEditRights,
): boolean {
  if (isRouteCardLocked(card.approvalStatus)) return canApproverEditRouteCard(card, rights);
  if (rights.edit) return true;
  return rights.entry && canSubmitRouteCardStatus(card.approvalStatus) && card.createdBy === userId;
}
