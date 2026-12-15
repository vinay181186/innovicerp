// What a DataTable SHOWS, for the buttons outside it (ADR-336). The ▾ column
// filters live inside the table, so a page's own `rows` are not what is on
// screen. A Print / PDF / Excel button reads this at the click instead:
//
//   const view = useTableView<Row>();
//   <DataTable rows={rows} viewRef={view} … />
//   const shown = view.current?.rows ?? rows;

import { useRef } from 'react';
import type { MutableRefObject } from 'react';

export interface TableView<T> {
  /** The rows on screen: after the ▾ filters, in the order shown. */
  rows: T[];
  /** The ▾ filters in plain words; '' when none applies. */
  filterText: string;
  /** True while a ▾ filter leaves rows out (a total of ALL rows is then wrong). */
  filtered: boolean;
}

export type TableViewRef<T> = MutableRefObject<TableView<T> | null>;

export function useTableView<T>(): TableViewRef<T> {
  return useRef<TableView<T> | null>(null);
}
