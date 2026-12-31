// Drawing Register (ADR-290) — the fit table's columns and the row ⋯ menu.
// One row per Item + Drawing Rev ("ABC/1"). Item Code carries the ABC/1 label,
// dark mono bold (item-code rule), and links to the drawing page. Sort &
// Filter field names are the row's own field names (server column map).

import {
  REV_RELEASE_STATUSES,
  REV_RELEASE_STATUS_LABELS,
  type DrawingRegisterRow,
} from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { fmtDate } from '@/lib/date';
import type { DataTableColumn, RowMenuItem } from '@/ui/data';
import { createdByColumn, leadColumns } from '@/ui/data';
import { ItemRevLink } from './item-rev-link';
import { RevStatusBadge } from './rev-status-badge';
import {
  revActionsFor,
  revUploadChoice,
  type RevActionChoice,
  type RevActionRights,
  type RevActionTarget,
} from './rev-status-actions';

const STATUS_OPTIONS = REV_RELEASE_STATUSES.map((v) => ({
  value: v,
  label: REV_RELEASE_STATUS_LABELS[v],
}));

const dash = <span className="text3">—</span>;

export function drawingRegisterColumns(firstRowNo: number): DataTableColumn<DrawingRegisterRow>[] {
  const soCodes = (r: DrawingRegisterRow): string => r.orders.map((o) => o.code).join(', ');
  return [
    // ADR-317 — the standard lead block (ADR-261): Sr No · SO No. · Created On ·
    // Item Code (ABC/1, links to the drawing page) · Item Name. The row is a
    // drawing, not a document, so there is no own No.
    ...leadColumns<DrawingRegisterRow>({
      firstRowNo,
      // ADR-315 — every live SO / JWSO naming this Rev, newest first; the first
      // number opens its order, "+N" when there are more (all in the tooltip).
      soNo: (r) => r.orders[0]?.code ?? null,
      createdOn: (r) => r.createdAt,
      itemCode: (r) => r.label,
      itemName: (r) => r.itemName,
      overrides: {
        so_no: {
          sortFilterField: 'orders',
          filterValue: soCodes,
          title: soCodes,
          render: (r) => {
            const first = r.orders[0];
            if (!first) return dash;
            const more = r.orders.length - 1;
            return (
              <>
                {first.kind === 'so' ? (
                  <Link to="/sales-orders/$id" params={{ id: first.id }} className="td-code">
                    {first.code}
                  </Link>
                ) : (
                  <Link to="/job-work-orders/$id" params={{ id: first.id }} className="td-code">
                    {first.code}
                  </Link>
                )}
                {more > 0 ? <span className="text3"> +{more}</span> : null}
              </>
            );
          },
        },
        created_on: { sortFilterField: 'createdOn' },
        item_code: {
          sortFilterField: 'itemCode',
          filterValue: (r) => r.label,
          render: (r) => <ItemRevLink itemRevisionId={r.id} label={r.label} />,
        },
        item_name: { sortFilterField: 'itemName' },
      },
    }),
    {
      id: 'customer_part_no',
      header: 'Customer Part No.',
      kind: 'code',
      className: 'mono',
      nowrap: true,
      sortFilterField: 'customerPartNo',
      render: (r) => r.customerPartNo ?? dash,
    },
    {
      id: 'drawing_no',
      header: 'Drawing No.',
      kind: 'code',
      className: 'mono',
      nowrap: true,
      sortFilterField: 'drawingNo',
      render: (r) => r.drawingNo ?? dash,
    },
    {
      // ADR-323 — PDF Available / Missing (the page's PDF filter narrows it).
      id: 'pdf',
      header: 'PDF',
      kind: 'badge',
      nowrap: true,
      filterable: false,
      render: (r) =>
        r.hasFile ? (
          <span className="green fw-700" title="Drawing PDF on file">
            ✓ Available
          </span>
        ) : (
          <span className="red fw-700" title="No drawing PDF yet">
            ✕ Missing
          </span>
        ),
    },
    {
      id: 'release_status',
      header: 'Drawing Rev Status',
      kind: 'badge',
      nowrap: true,
      sortFilterField: 'releaseStatus',
      filterType: 'list',
      filterOptions: STATUS_OPTIONS,
      filterValue: (r) => REV_RELEASE_STATUS_LABELS[r.releaseStatus],
      render: (r) => <RevStatusBadge status={r.releaseStatus} />,
    },
    {
      // ADR-352 — the one live Route Card of this Item + Rev.
      id: 'route_card_no',
      header: 'RC No.',
      kind: 'code',
      nowrap: true,
      sortFilterField: 'routeCardCode',
      filterValue: (r) => r.routeCardCode ?? '',
      title: (r) => r.routeCardCode ?? '',
      render: (r) =>
        r.routeCardId && r.routeCardCode ? (
          <Link to="/route-cards/$id" params={{ id: r.routeCardId }} className="td-code">
            {r.routeCardCode}
          </Link>
        ) : (
          dash
        ),
    },
    {
      id: 'verified_on',
      header: 'Verified On',
      kind: 'date',
      className: 'mono',
      nowrap: true,
      sortFilterField: 'verifiedAt',
      render: (r) => fmtDate(r.verifiedAt),
    },
    {
      id: 'verified_by',
      header: 'Verified By',
      kind: 'text',
      ellipsis: true,
      sortFilterField: 'verifiedByName',
      title: (r) => r.verifiedByName ?? '',
      render: (r) => r.verifiedByName ?? dash,
    },
    {
      id: 'open_lines',
      header: 'Open Lines',
      kind: 'num',
      className: 'mono',
      nowrap: true,
      sortFilterField: 'openLines',
      filterType: 'num',
      render: (r) => r.openLines,
    },
    {
      id: 'open_job_cards',
      header: 'Open Job Cards',
      kind: 'num',
      className: 'mono',
      nowrap: true,
      sortFilterField: 'openJobCards',
      filterType: 'num',
      render: (r) => r.openJobCards,
    },
    createdByColumn<DrawingRegisterRow>({
      createdByName: (r) => r.createdByName,
      overrides: { sortFilterField: 'createdBy' },
    }),
  ];
}

export function registerRowTarget(r: DrawingRegisterRow): RevActionTarget {
  return {
    id: r.id,
    label: r.label,
    releaseStatus: r.releaseStatus,
    updatedAt: r.updatedAt,
    hasFile: r.hasFile,
  };
}

/** The row's ⋯ menu — only what this user may do and the status allows:
 *  Open drawing · ✓ Verify… · ⬆ Upload / Replace drawing… · ↺ Undo verify… ·
 *  Mark Obsolete… · ↺ Undo Obsolete…. */
export function drawingRegisterRowMenu(
  r: DrawingRegisterRow,
  opts: {
    rights: RevActionRights;
    onAction: (row: DrawingRegisterRow, choice: RevActionChoice) => void;
    onReplace: (row: DrawingRegisterRow) => void;
  },
): RowMenuItem[] {
  const { rights, onAction, onReplace } = opts;
  const target = registerRowTarget(r);
  const choices = revActionsFor(target, rights);
  const uploadLabel = revUploadChoice(target, rights);
  const item = (c: RevActionChoice): RowMenuItem => ({
    key: c.action,
    label: c.label,
    group: c.action === 'obsolete' ? 'danger' : 'workflow',
    disabledReason: c.disabledReason,
    onSelect: () => onAction(r, c),
  });
  return [
    { key: 'open', label: 'Open drawing', icon: 'eye', to: `/drawings/${r.id}` },
    ...choices.filter((c) => c.action === 'verify').map(item),
    {
      key: 'replace',
      label: uploadLabel ?? '⬆ Upload drawing…',
      icon: 'upload',
      hidden: !uploadLabel,
      onSelect: () => onReplace(r),
    },
    ...choices.filter((c) => c.action !== 'verify').map(item),
  ];
}
