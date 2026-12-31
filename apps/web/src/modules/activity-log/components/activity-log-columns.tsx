// Activity Log list columns (ADR-199 fit table: one line per row). Moved out
// of routes/list.tsx so the route file stays lean and the table joins the one
// shared DataTable standard.
//
// The columns mirror the data the list endpoint sends (activityLogEntrySchema):
// there is no per-field before→after on a LIST row — those live only on the
// per-document History endpoint (activityHistoryRowSchema.changes). So the ▸
// reveal (ActivityLogExpand) shows the row's full Detail / remarks text, which
// is the one long field the row otherwise clips.

import { activityActionLabel as actionLabel } from '@innovic/shared';
import type { ActivityLogEntry } from '@innovic/shared';
import { fmtDate, fmtTime } from '@/lib/date';
import type { DataTableColumn } from '@/ui/data';
import { createdOnColumn, srNoColumn } from '@/ui/data/lead-columns';
import { activityActionBadge } from '../lib/activity-entity';
import { DocRefLink } from './doc-ref-link';

/** Columns off by default (DataTable `defaultHidden`); the Columns menu shows them. */
export const ACTIVITY_LOG_HIDDEN_COLUMNS = ['created_on'] as const;

/**
 * @param actions the action codes present in the log (the list response's
 *   `actions`) — the Action column's Sort & Filter tick list.
 * Each `sortFilterField` is a field of the endpoint's column map
 * (apps/api/src/modules/activity-log/sf-columns.ts, ADR-200).
 */
export function activityLogColumns(
  firstRowNo: number,
  actions: readonly string[] = [],
): DataTableColumn<ActivityLogEntry>[] {
  const actionOptions = actions.map((a) => ({ value: a, label: actionLabel(a) }));
  return [
    srNoColumn<ActivityLogEntry>(firstRowNo),
    {
      id: 'log_date',
      sortFilterField: 'logDate',
      kind: 'date',
      header: 'Log Date',
      className: 'mono text3',
      render: (e) => fmtDate(e.ts),
      filterValue: (e) => e.ts,
    },
    {
      id: 'log_time',
      sortFilterField: 'logTime',
      filterType: 'text',
      kind: 'code',
      header: 'Log Time',
      className: 'mono text3',
      render: (e) => fmtTime(e.ts),
      filterValue: (e) => e.ts,
    },
    {
      id: 'action',
      sortFilterField: 'action',
      filterOptions: actionOptions,
      kind: 'badge',
      header: 'Action',
      render: (e) => (
        <span className={`badge ${activityActionBadge(e.action)}`}>{actionLabel(e.action)}</span>
      ),
      filterValue: (e) => actionLabel(e.action),
    },
    {
      id: 'entity',
      sortFilterField: 'entity',
      kind: 'code',
      header: 'Document Type',
      className: 'fw-700',
      render: (e) => e.entity,
    },
    {
      id: 'detail',
      sortFilterField: 'detail',
      kind: 'text',
      header: 'Detail',
      align: 'left',
      ellipsis: true,
      className: 'text2',
      render: (e) => e.detail,
      title: (e) => e.detail,
    },
    {
      id: 'ref_id',
      sortFilterField: 'refId',
      kind: 'code',
      header: 'Document No.',
      // The link opens the document, not the row's Detail.
      stopRowClick: true,
      render: (e) => <DocRefLink entity={e.entity} refId={e.refId} entityId={e.entityId} />,
    },
    {
      id: 'user',
      sortFilterField: 'userName',
      kind: 'text',
      header: 'User',
      align: 'left',
      ellipsis: true,
      className: 'amber',
      render: (e) => (
        <>
          {e.userFullName}
          {e.userId === null ? (
            <span className="text3" style={{ marginLeft: 'var(--sp-1)' }}>
              (snapshot)
            </span>
          ) : null}
        </>
      ),
      title: (e) => e.userName,
      filterValue: (e) => e.userFullName,
    },
    // When the log row was written (IST day, time under it) — Sort & Filter can
    // pick a range of it (ADR-200). Off by default (ACTIVITY_LOG_HIDDEN_COLUMNS);
    // Columns ▾ shows it.
    createdOnColumn<ActivityLogEntry>((e) => e.createdAt, {
      sortFilterField: 'createdOn',
      className: 'mono text3',
    }),
  ];
}

/** ▸ reveal — the row's full Detail / remarks text (the only long field a row
 *  clips). Per-field before→after is not on a list row; it lives on the
 *  per-document History tab. */
export function ActivityLogExpand({ entry }: { entry: ActivityLogEntry }): React.JSX.Element {
  return (
    <div style={{ padding: '10px 16px' }}>
      <div
        className="text3"
        style={{
          fontSize: 'var(--fs-xs)',
          marginBottom: 'var(--sp-1)',
          textTransform: 'uppercase',
        }}
      >
        Detail
      </div>
      <div className="text2" style={{ fontSize: 'var(--fs-sm)', whiteSpace: 'pre-wrap' }}>
        {entry.detail || '—'}
      </div>
    </div>
  );
}
