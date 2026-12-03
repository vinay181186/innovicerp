// Columns of the three Drawing Rev Fix List tabs (Phase D). Every code that
// has a page is a real link; a row click never fires through a link (they stop
// it). The row actions (Set Drawing Rev, Set Rev) live in the row ⋯ menu —
// no hand-made buttons in a cell (owner 2026-11-03).

import type {
  FixListLine,
  FixListRouteCard,
  FixListStock,
  RouteCardApprovalStatus,
} from '@innovic/shared';
import {
  ROUTE_CARD_APPROVAL_LABEL,
  ROUTE_CARD_LOCKED_MESSAGE,
  canApproverEditRouteCard,
  isRouteCardLocked,
} from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { RcApprovalBadge } from '@/modules/route-cards/components/rc-approval-badge';
import {
  createdByColumn,
  leadColumns,
  srNoColumn,
  type DataTableColumn,
  type RowMenuItem,
} from '@/ui/data';

const dash = <span className="text3">—</span>;

const strong = (code: string): React.JSX.Element => (
  <span className="mono fw-700" style={{ color: 'var(--text)' }}>
    {code}
  </span>
);

/** ADR-277 / ADR-329 — a card waiting for approval opens in the form only for
 *  the approver (Edit + Approve ticks on Route Card Master). */
function rcLockedFor(
  r: Pick<FixListRouteCard, 'approvalStatus'>,
  canEditRc: boolean,
  canApproveRc: boolean,
): boolean {
  return (
    isRouteCardLocked(r.approvalStatus) &&
    !canApproverEditRouteCard(r, { edit: canEditRc, approve: canApproveRc })
  );
}

function isRcStatus(s: string): s is RouteCardApprovalStatus {
  return s in ROUTE_CARD_APPROVAL_LABEL;
}

export function routeCardColumns(
  canEditRc: boolean,
  /** effectiveFormPerms(eff, 'routecard_create').approve — ADR-329. */
  canApproveRc = false,
): DataTableColumn<FixListRouteCard>[] {
  return [
    // One unpaged list, so Sr No starts at 1.
    srNoColumn<FixListRouteCard>(1),
    {
      id: 'rc_no',
      header: 'RC No.',
      kind: 'code',
      nowrap: true,
      render: (r) =>
        // ADR-277 — a card with the approver cannot be edited, so no link to the
        // form — except for the approver (ADR-329).
        canEditRc && !rcLockedFor(r, canEditRc, canApproveRc) ? (
          <Link
            to="/route-cards/$id/edit"
            params={{ id: r.routeCardId }}
            className="mono fw-700"
            title="Set Drawing Rev"
            onClick={(e) => e.stopPropagation()}
          >
            {r.routeCardCode}
          </Link>
        ) : (
          strong(r.routeCardCode)
        ),
    },
    { id: 'item_code', header: 'Item Code', nowrap: true, render: (r) => strong(r.itemCode) },
    {
      id: 'item_name',
      header: 'Item Name',
      align: 'left',
      ellipsis: true,
      render: (r) => r.itemName ?? dash,
      title: (r) => r.itemName ?? '',
    },
    {
      id: 'rc_status',
      header: 'RC Status',
      nowrap: true,
      render: (r) =>
        isRcStatus(r.approvalStatus) ? (
          <RcApprovalBadge status={r.approvalStatus} />
        ) : (
          r.approvalStatus
        ),
    },
    {
      // The Drawing Revs live order lines of this item carry — the hint for
      // which Rev the old card should get.
      id: 'line_revs',
      header: 'Drawing Rev on Order Lines',
      nowrap: true,
      className: 'mono',
      render: (r) => (r.lineRevs.length ? r.lineRevs.join(', ') : dash),
    },
  ];
}

/** Route Cards tab ⋯: Set Drawing Rev = the card's Edit page (Route Card Edit right). */
export function routeCardRowMenu(
  r: FixListRouteCard,
  canEditRc: boolean,
  /** effectiveFormPerms(eff, 'routecard_create').approve — ADR-329. */
  canApproveRc = false,
): RowMenuItem[] {
  return [
    {
      key: 'set-rev',
      label: 'Set Drawing Rev',
      icon: 'pencil',
      to: `/route-cards/${r.routeCardId}/edit`,
      hidden: !canEditRc,
      disabledReason: rcLockedFor(r, canEditRc, canApproveRc)
        ? ROUTE_CARD_LOCKED_MESSAGE
        : undefined,
    },
  ];
}

const REASON_LABEL: Record<FixListLine['reason'], string> = {
  conflict: 'Conflict',
  rev_zero: 'Rev 0',
};

export function lineColumns(): DataTableColumn<FixListLine>[] {
  return [
    // ADR-261 lead columns. Mixed SO + JWSO list: "SO No." shows whichever
    // order the line is on; a JWSO line has no Internal SO No. ("—"). The
    // line's Drawing Rev rides in the Item Code cell (CODE/REV).
    // One unpaged list (every line to fix comes in one read), so Sr No starts at 1.
    ...leadColumns<FixListLine>({
      firstRowNo: 1,
      soNo: (r) => r.docCode,
      pol: (r) => r.clientPoLineNo,
      createdOn: (r) => r.createdAt,
      itemCode: (r) => r.itemCode,
      itemRev: (r) => r.drawingRev,
      itemName: (r) => r.itemName,
      overrides: {
        so_no: {
          render: (r) =>
            r.source === 'SO' ? (
              <Link
                to="/sales-orders/$id"
                params={{ id: r.docId }}
                className="mono fw-700"
                onClick={(e) => e.stopPropagation()}
              >
                {r.docCode}
              </Link>
            ) : (
              <Link
                to="/job-work-orders/$id"
                params={{ id: r.docId }}
                className="mono fw-700"
                onClick={(e) => e.stopPropagation()}
              >
                {r.docCode}
              </Link>
            ),
        },
      },
    }),
    {
      id: 'ln',
      header: 'Ln',
      align: 'right',
      nowrap: true,
      className: 'mono',
      render: (r) => r.lineNo,
    },
    { id: 'line_status', header: 'Order Status', nowrap: true, render: (r) => r.status },
    {
      id: 'drawing',
      header: 'Drawing',
      nowrap: true,
      render: (r) => (r.hasDrawing ? 'Yes' : <span className="text3">No</span>),
    },
    {
      id: 'rc_no',
      header: 'RC No.',
      nowrap: true,
      className: 'mono',
      render: (r) => r.routeCardCode ?? dash,
    },
    {
      id: 'reason',
      header: 'Fix Reason',
      nowrap: true,
      render: (r) => REASON_LABEL[r.reason],
    },
    createdByColumn<FixListLine>({ createdByName: (r) => r.createdByName }),
  ];
}

export function stockColumns(): DataTableColumn<FixListStock>[] {
  return [
    srNoColumn<FixListStock>(1),
    { id: 'item_code', header: 'Item Code', nowrap: true, render: (r) => strong(r.itemCode) },
    {
      id: 'item_name',
      header: 'Item Name',
      align: 'left',
      ellipsis: true,
      render: (r) => r.itemName ?? dash,
      title: (r) => r.itemName ?? '',
    },
    {
      id: 'on_hand',
      header: 'On Hand (no Rev)',
      align: 'right',
      nowrap: true,
      className: 'mono fw-700',
      render: (r) => r.onHandQty,
    },
    {
      id: 'known_revs',
      header: 'Known Drawing Revs',
      nowrap: true,
      className: 'mono',
      render: (r) => (r.knownRevs.length ? r.knownRevs.map((k) => k.drawingRev).join(', ') : dash),
    },
  ];
}

/** Old Stock tab ⋯: Set Rev moves the no-Rev stock onto an Item + Rev. Greyed
 *  until a Drawing Rev is known for the item (name one on its SO line or Route
 *  Card first). */
export function stockRowMenu(
  r: FixListStock,
  canSetRev: boolean,
  onSetRev: (row: FixListStock) => void,
): RowMenuItem[] {
  return [
    {
      key: 'set-rev',
      label: 'Set Rev',
      icon: 'pencil',
      hidden: !canSetRev,
      disabledReason: r.knownRevs.length === 0 ? 'No Rev known yet' : undefined,
      onSelect: () => onSetRev(r),
    },
  ];
}
