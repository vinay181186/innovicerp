// Customer JWSO Status (ADR-339) — Excel: the table on screen, as it looks. The
// columns, band and opened rows are the screen's own; ui/data/excel-look.ts
// draws them.

import {
  CUSTOMER_JWSO_STATUS_TITLE,
  type CustomerJwsoFilter,
  type TableLayout,
  summariseCustomerJwso,
} from '@innovic/shared';
import { fmtDateTime } from '@/lib/date';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { DataTableHeadGroup } from '@/ui/data/data-table-types';
import type { LookTable } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { groupBand, groupColumns } from '../components/group-columns';
import { type LineDocRow, LINE_DOC_COLUMNS, lineDocRows } from '../components/line-documents';
import { type PickedNames, printFilters } from './export';
import { type CjsGroup, type CjsView, VIEW_LABELS, countText } from './groups';

/** The band colours of customer-jwso-status.css. */
const BAND_COLOR: Record<string, string> = {
  'cjs-band-lead': '--blue2',
  'cjs-band-plan': '--blue',
  'cjs-band-rc': '--purple2',
  'cjs-band-pro': '--teal2',
  'cjs-band-jc': '--dept-production',
  'cjs-band-qty': '--text3',
};

const bandColor = (g: DataTableHeadGroup): string =>
  (g.className ?? '').split(' ').flatMap((c) => BAND_COLOR[c] ?? [])[0] ?? '--blue2';

export function customerJwsoLook(input: {
  view: CjsView;
  /** The rows on screen, in their order. */
  groups: CjsGroup[];
  open: ReadonlySet<string>;
  /** The user's saved Columns ▾ of this view's table. */
  layout: TableLayout | null | undefined;
  filter: CustomerJwsoFilter;
  names: PickedNames;
  /** When the figures on screen were read: the page may have been open for hours. */
  readAt: string;
}): LookTable<CjsGroup, LineDocRow> {
  const { view, groups } = input;
  const lines = groups.flatMap((g) => g.lines);
  const all = groupColumns(view, summariseCustomerJwso(lines), () => undefined);
  const bands = groupBand(view).flatMap((g) => {
    const band = { label: typeof g.label === 'string' ? g.label : '', color: bandColor(g) };
    return Array.from({ length: g.span }, () => band);
  });
  const { ids, defaults } = exportLayoutInputs(all);
  const shown = visibleColumnIds(input.layout, ids, defaults).map((id) => ids.indexOf(id));
  const sub = view === 'customer' ? null : view;
  return {
    sheet: VIEW_LABELS[view],
    title: CUSTOMER_JWSO_STATUS_TITLE,
    facts: [
      { label: 'View', value: VIEW_LABELS[view] },
      ...printFilters(input.filter, input.names, fmtDateTime(input.readAt)),
      { label: '', value: countText(view, groups.length, lines.length) },
    ],
    columns: shown.map((i) => all[i]!),
    band: shown.map((i) => bands[i]),
    rows: groups,
    detail: sub
      ? (g) => ({
          columns: LINE_DOC_COLUMNS[sub],
          rows: lineDocRows(g.lines),
          startsLine: (r) => r.d.first,
          open: input.open.has(g.key),
        })
      : null,
    classes: { 'cjs-red': { color: '--red2', bold: true } },
    ruleClass: 'cjs-grp',
  };
}
