// Sort & Filter (ADR-336) — a filter in plain words, for the line a print and
// an Excel file carry under their title: "Customer: SMS India Private Limited".

import { fmtDate } from '@/lib/date';
import {
  DATE_PRESETS,
  isUsable,
  type ColumnFilter,
  type DateOp,
  type NumOp,
  type SfState,
  type TextOp,
} from './filter-model';

const TEXT_WORDS: Record<TextOp, string> = {
  contains: 'contains',
  notContains: 'does not contain',
  equals: 'equals',
  begins: 'begins with',
};
const NUM_WORDS: Record<Exclude<NumOp, 'between'>, string> = {
  eq: '=',
  ne: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
};
const DATE_WORDS: Partial<Record<DateOp, string>> = { on: 'on', before: 'before', after: 'after' };
/** A longer tick list is counted, so the line stays one line. */
const MAX_NAMED = 3;

/** A ticked date is stored raw (`2026-11-30T20:00:00Z`): say the India day. */
const valueText = (v: string): string => (/^\d{4}-\d{2}-\d{2}/.test(v) ? fmtDate(v) : v);

function dateText(f: Extract<ColumnFilter, { kind: 'date' }>): string {
  const preset = DATE_PRESETS.find((d) => d.op === f.op);
  if (preset) return preset.label;
  if (f.op !== 'between') return `${DATE_WORDS[f.op] ?? ''} ${fmtDate(f.from ?? '')}`.trim();
  if (f.from && f.to) return `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
  return f.from ? `from ${fmtDate(f.from)}` : `up to ${fmtDate(f.to ?? '')}`;
}

export function filterWords(label: string, f: ColumnFilter): string {
  if (f.kind === 'values') {
    if (f.not)
      return f.not.length <= MAX_NAMED
        ? `${label}: all but ${f.not.map(valueText).join(', ')}`
        : `${label}: ${f.not.length} left out`;
    return f.values.length <= MAX_NAMED
      ? `${label}: ${f.values.map(valueText).join(', ')}`
      : `${label}: ${f.values.length} ticked`;
  }
  if (f.kind === 'text') return `${label} ${TEXT_WORDS[f.op]} "${f.q.trim()}"`;
  if (f.kind === 'date') return `${label}: ${dateText(f)}`;
  return f.op === 'between'
    ? `${label} ${f.a} to ${f.b ?? f.a}`
    : `${label} ${NUM_WORDS[f.op]} ${f.a}`;
}

/** Every applied filter of a table. A filter on a column the table no longer
 *  has is not applied, so it is not named either. */
export function stateWords(
  state: SfState,
  labelOf: (columnId: string) => string | undefined,
): string {
  return Object.entries(state.filters)
    .flatMap(([id, f]) => {
      const label = labelOf(id);
      return label !== undefined && isUsable(f) ? [filterWords(label, f)] : [];
    })
    .join(' · ');
}
