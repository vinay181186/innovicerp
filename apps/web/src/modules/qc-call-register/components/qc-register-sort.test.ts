// LST-4: every QC Call Register / Incoming QC heading opens the sort and filter
// menu. In server mode a column without a server field silently has no menu, so
// each column must name one the server knows, or be listed here with its reason.

import {
  QC_REGISTER_COMPLETED_SF_FIELDS,
  QC_REGISTER_PENDING_SF_FIELDS,
  QC_REGISTER_RESULT_VALUES,
  QC_REGISTER_STAGE_VALUES,
} from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';

import type { DataTableColumn } from '@/ui/data';
import { colId, colKind, colLabel } from '@/ui/data/data-table-cells';
import { isFilterableColumn } from '@/ui/data/sort-filter/cell-text';
import { type CompletedVM, completedColumns } from './qc-call-completed-columns';
import { QC_REGISTER_STAGE_LABELS } from './qc-call-operation';
import { type PendingVM, pendingColumns } from './qc-call-pending-columns';

// The cells' own parts reach api.ts → env.ts, which throws without VITE_* vars (CI has none).
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

/** Column id → why it has no sort and filter menu. */
const PENDING_EXCEPTIONS: Record<string, string> = {};
const COMPLETED_EXCEPTIONS: Record<string, string> = {
  report: 'holds files, nothing to sort',
};

/** Ids of the columns whose heading opens no menu the server can answer. */
function withoutServerField<T>(
  cols: DataTableColumn<T>[],
  serverFields: readonly string[],
): string[] {
  return cols
    .map((col, i) => ({ col, id: colId(col, i), label: colLabel(col, i) }))
    .filter(({ col, id, label }) => isFilterableColumn(col, id, label))
    .filter(({ col }) => !col.sortFilterField || !serverFields.includes(col.sortFilterField))
    .map(({ id }) => id);
}

function column<T>(cols: DataTableColumn<T>[], id: string): DataTableColumn<T> {
  const col = cols.find((c, i) => colId(c, i) === id);
  if (!col) throw new Error(`No column ${id}`);
  return col;
}

const pending = pendingColumns(1);
const completed = completedColumns(1);

/** The words the QC Result cell shows, off only the fields it reads. */
function resultOf(vm: { kind: CompletedVM['kind']; row: Record<string, unknown> }): unknown {
  return column(completed, 'qc_result').filterValue?.(vm as unknown as CompletedVM);
}
const opRow = (accepted: number, rejected: number, logNo = 'QC-1'): unknown =>
  resultOf({ kind: 'op', row: { accepted, rejected, logNo } });
const grnRow = (disposition: string): unknown => resultOf({ kind: 'inc', row: { disposition } });
const partyRow = (acceptedQty: number, rejectedQty: number, pendingQty: number): unknown =>
  resultOf({ kind: 'pgrn', row: { acceptedQty, rejectedQty, pendingQty } });

describe('QC register sort and filter (LST-4)', () => {
  it('every Pending heading has a server field or a named exception', () => {
    expect(withoutServerField(pending, QC_REGISTER_PENDING_SF_FIELDS)).toEqual(
      Object.keys(PENDING_EXCEPTIONS),
    );
  });

  it('every Completed heading has a server field or a named exception', () => {
    expect(withoutServerField(completed, QC_REGISTER_COMPLETED_SF_FIELDS)).toEqual(
      Object.keys(COMPLETED_EXCEPTIONS),
    );
  });

  it('Days Waiting and Response Days open the number menu', () => {
    const wait = column(pending, 'days_waiting');
    const resp = column(completed, 'response_days');
    expect([wait.sortFilterField, wait.filterType ?? colKind(wait)]).toEqual(['waitDays', 'num']);
    expect([resp.sortFilterField, resp.filterType ?? colKind(resp)]).toEqual([
      'responseDays',
      'num',
    ]);
  });

  it('Stage ticks are the words the cell shows, in both views', () => {
    expect(Object.values(QC_REGISTER_STAGE_LABELS)).toEqual([...QC_REGISTER_STAGE_VALUES]);
    const pend = column(pending, 'stage');
    const comp = column(completed, 'stage');
    expect([colKind(pend), colKind(comp)]).toEqual(['badge', 'badge']);
    for (const col of [pend, comp]) {
      expect(col.filterOptions?.map((o) => o.value)).toEqual([...QC_REGISTER_STAGE_VALUES]);
    }
    for (const kind of ['inc', 'pgrn', 'op'] as const) {
      const word = kind === 'op' ? 'In-Process' : 'Incoming';
      expect(pend.filterValue?.({ kind } as unknown as PendingVM)).toBe(word);
      expect(comp.filterValue?.({ kind } as unknown as CompletedVM)).toBe(word);
    }
  });

  it('QC Result ticks cover every word the cell shows', () => {
    const col = column(completed, 'qc_result');
    expect(colKind(col)).toBe('badge');
    expect(col.filterOptions?.map((o) => o.value)).toEqual([...QC_REGISTER_RESULT_VALUES]);

    const op = [opRow(5, 0), opRow(3, 2), opRow(0, 5)];
    const grn = ['Accepted', 'Partial Accept', 'Rejected'].map(grnRow);
    const party = [partyRow(5, 0, 0), partyRow(3, 2, 0), partyRow(0, 5, 0), partyRow(3, 0, 2)];
    expect(op).toEqual(['Accepted', 'Partly Accepted', 'Deviated']);
    expect(grn).toEqual(['Accepted', 'Partly Accepted', 'Deviated']);
    expect(party).toEqual(['Accepted', 'Partly Accepted', 'Deviated', 'Part QC']);
    for (const word of [...op, ...grn, ...party]) {
      expect(QC_REGISTER_RESULT_VALUES).toContain(word);
    }
  });

  it('a cancelled NC keeps its number in the cell; its tick reads "NC cancelled"', () => {
    expect(opRow(0, -2, 'NCX-NC-00012')).toBe('NC-00012 cancelled');
    expect(column(completed, 'qc_result').filterOptions).toContainEqual({
      value: 'NC cancelled',
      label: 'NC cancelled',
    });
  });
});
