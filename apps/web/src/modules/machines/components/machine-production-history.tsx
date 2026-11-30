// Machine › Production history (owner 2026-11-30). One row per Job Card
// operation this machine made pieces on, newest work first: the same
// v_op_machine_output rows the JC Operations "VTL-02: 39 pcs" cell reads, so
// the two can never disagree (§26.3). Live Job Cards only (§26.1).

import { opSrNo, type OpMachineOutput } from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { useCanOpen } from '@/components/shared/action-link';
import { fmtDate } from '@/lib/date';
import { useOpMachineOutput } from '@/modules/op-entry/api';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';

type Row = OpMachineOutput & { srNo: number };

const COLUMNS: DataTableColumn<Row>[] = [
  { id: 'sr', header: 'Sr No', kind: 'num', render: (r) => r.srNo },
  {
    id: 'jc_no',
    header: 'JC No.',
    kind: 'code',
    className: 'mono fw-700',
    filterValue: (r) => r.jcCode ?? '',
    render: (r) => (
      <Link
        to="/job-cards/$id"
        params={{ id: r.jobCardId }}
        style={{ color: 'var(--cyan)', textDecoration: 'none' }}
      >
        {r.jcCode}
      </Link>
    ),
  },
  {
    id: 'item_code',
    header: 'Item Code',
    kind: 'code',
    className: 'td-code',
    filterValue: (r) => r.jcItemCode ?? '',
    render: (r) => r.jcItemCode ?? '—',
  },
  {
    id: 'item_name',
    header: 'Item Name',
    kind: 'text',
    align: 'left',
    ellipsis: true,
    filterValue: (r) => r.jcItemName ?? '',
    title: (r) => r.jcItemName ?? '',
    render: (r) => r.jcItemName ?? '—',
  },
  {
    id: 'op',
    header: 'Op',
    kind: 'code',
    className: 'mono fw-700',
    render: (r) => opSrNo(r.opSeq),
  },
  {
    id: 'operation',
    header: 'Operation',
    kind: 'text',
    align: 'left',
    ellipsis: true,
    filterValue: (r) => r.operation ?? '',
    title: (r) => r.operation ?? '',
    render: (r) => r.operation ?? '—',
  },
  { id: 'jc_qty', header: 'JC Qty', kind: 'num', render: (r) => r.jcOrderQty ?? '—' },
  {
    id: 'completed',
    header: 'Completed',
    kind: 'num',
    className: 'mono fw-700',
    render: (r) => <span style={{ color: 'var(--green2)' }}>{r.completedQty}</span>,
  },
  {
    id: 'deviated',
    header: 'Production Deviated',
    kind: 'num',
    className: 'mono',
    render: (r) => (r.rejectQty ? <span style={{ color: 'var(--red2)' }}>{r.rejectQty}</span> : ''),
  },
  { id: 'entries', header: 'Entries', kind: 'num', render: (r) => r.entryCount },
  {
    id: 'first_log',
    header: 'First Log Date',
    kind: 'date',
    className: 'mono',
    filterValue: (r) => r.firstLogDate,
    render: (r) => fmtDate(r.firstLogDate),
  },
  {
    id: 'last_log',
    header: 'Last Log Date',
    kind: 'date',
    className: 'mono',
    filterValue: (r) => r.lastLogDate,
    render: (r) => fmtDate(r.lastLogDate),
  },
];

/** The server's row cap (MACHINE_HISTORY_LIMIT in op-entry/service.ts). */
const HISTORY_LIMIT = 500;

export function MachineProductionHistory({
  machineId,
}: {
  machineId: string;
}): React.JSX.Element | null {
  // Job Card numbers and items: shown only to someone who may open Job Cards.
  const canSeeJcs = useCanOpen()('/job-cards');
  const q = useOpMachineOutput({ machineId }, { enabled: canSeeJcs });
  const rows: Row[] = (q.data ?? []).map((r, i) => ({ ...r, srNo: i + 1 }));
  const total = rows.reduce((s, r) => s + r.completedQty, 0);
  const jcs = new Set(rows.map((r) => r.jobCardId)).size;
  const capped = rows.length >= HISTORY_LIMIT;
  if (!canSeeJcs) return null;

  return (
    <Panel
      title="Production history"
      bodyPadding="none"
      style={{ marginTop: 'var(--sp-3)' }}
      actions={
        <span className="text3" style={{ fontSize: 'var(--fs-sm)' }}>
          <b className="mono" style={{ color: 'var(--green2)' }}>
            {total}
          </b>{' '}
          pcs on <b className="mono">{jcs}</b> Job Cards
          {capped ? ` · newest ${HISTORY_LIMIT} rows only` : ''}
        </span>
      }
    >
      <DataTable<Row>
        tableKey={TABLE_KEYS.machineProductionHistory}
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => `${r.jcOpId}:${r.machineId ?? r.machineCode}`}
        loading={q.isLoading}
        maxHeight={520}
        empty={
          q.isError ? 'Could not load the production history. Try again.' : 'No pieces made yet.'
        }
      />
    </Panel>
  );
}
