// The two Line / Qty Status reports — JWSO (ADR-333) and SO (ADR-358) — are the
// same screens. Everything that differs between them stands here; the pages, the
// Excel and the print read it. A new difference is a new field, never an `if`.

import {
  JWSO_LINE_WISE_HEADS,
  JWSO_QTY_WISE_HEADS,
  type JwsoLineHead,
  SO_LINE_WISE_HEADS,
  SO_QTY_WISE_HEADS,
} from '@innovic/shared';
import { TABLE_KEYS } from '@/ui/data/table-keys';

/** One day's figures of either report, by head key. */
export interface LineDay {
  date: string;
  lineWise: Record<string, number>;
  qtyWise: Record<string, number>;
}

export interface LineReport {
  /** Page title, Excel / print title, file name and export log. */
  title: string;
  /** The order in words: "SO lines on 25-12-2026", "Search SO No., …". */
  order: 'JWSO' | 'SO';
  /** The order column of the lead block (leadColumns `so`). */
  lead: 'jwso' | 'so';
  /** False: no Customer RM columns or band (an SO has no Party GRN). */
  customerRm: boolean;
  heads: {
    line: readonly JwsoLineHead<string>[];
    qty: readonly JwsoLineHead<string>[];
  };
  tableKeys: {
    lineDays: string;
    qtyDays: string;
    pctLines: string;
    pctQty: string;
    day: string;
  };
  /** Previous / Next day keeps the column filters under this name. */
  sortFilterScope: string;
  /** Day page columns that start hidden. Owner 07-12: the status counters, so
   *  the production columns fit 1440; Columns ▾ brings any back. */
  dayHidden: string[];
}

export const JWSO_LINE_REPORT: LineReport = {
  title: 'JWSO Line / Qty Status',
  order: 'JWSO',
  lead: 'jwso',
  customerRm: true,
  heads: { line: JWSO_LINE_WISE_HEADS, qty: JWSO_QTY_WISE_HEADS },
  tableKeys: {
    lineDays: TABLE_KEYS.jwsoLineWiseDays,
    qtyDays: TABLE_KEYS.jwsoQtyWiseDays,
    pctLines: TABLE_KEYS.jwsoLinePctLines,
    pctQty: TABLE_KEYS.jwsoLinePctQty,
    day: TABLE_KEYS.jwsoLineDay,
  },
  sortFilterScope: '/jwso-line-status/day',
  dayHidden: [
    'plan_nos',
    'not_planned_qty',
    'rm_received_qty',
    'rm_status',
    'pro_nos',
    'jc_not_released_qty',
    'created_by',
  ],
};

export const SO_LINE_REPORT: LineReport = {
  title: 'SO Line / Qty Status',
  order: 'SO',
  lead: 'so',
  customerRm: false,
  heads: { line: SO_LINE_WISE_HEADS, qty: SO_QTY_WISE_HEADS },
  tableKeys: {
    lineDays: TABLE_KEYS.soLineWiseDays,
    qtyDays: TABLE_KEYS.soQtyWiseDays,
    pctLines: TABLE_KEYS.soLinePctLines,
    pctQty: TABLE_KEYS.soLinePctQty,
    day: TABLE_KEYS.soLineDay,
  },
  sortFilterScope: '/so-line-status/day',
  dayHidden: ['plan_nos', 'not_planned_qty', 'pro_nos', 'jc_not_released_qty', 'created_by'],
};

/** What the screens read of a query, whichever report's hook made it. */
export interface LineQuery<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  isPlaceholderData: boolean;
  dataUpdatedAt: number;
  refetch: () => unknown;
}
