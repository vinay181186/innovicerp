// Reports engine shared shapes (T-041a).
//
// Each report is server-defined (TS function backed by hand-written SQL).
// User-customizable ad-hoc builder lands in T-041b layered on this engine.
//
// Two endpoints:
//   GET /reports               → list of available reports (slug + title + filter spec)
//   GET /reports/:slug?...     → run a report and return rows + columns + generatedAt
//
// Filter spec is small + intentional — date ranges + a few enum picks. A full
// query DSL is out of scope for the starter; reports that need richer params
// can ship their own filter shape via the /reports list response.

import { z } from 'zod';
import { type AccessFormKey, isAccessFormKey } from '../enums/access-control';

export const reportColumnTypeSchema = z.enum(['text', 'number', 'date', 'datetime']);
export type ReportColumnType = z.infer<typeof reportColumnTypeSchema>;

export const reportColumnSchema = z.object({
  /** SQL column name in the row object (snake_case). Use as the React key + accessor. */
  key: z.string(),
  /** Display label rendered in the column header. */
  label: z.string(),
  /** Type drives the cell renderer (text left-aligned; number/date/datetime mono-right). */
  type: reportColumnTypeSchema,
  /** false = never totalled, on screen or in Excel: a per-document figure that
   *  repeats on several rows (e.g. JC Qty on one row per machine). */
  sum: z.boolean().optional(),
  /** On-screen heading when it differs from `label`: "\n" starts a second
   *  line, and a shortened heading ("Prod.\nDev.") shows `label` on hover.
   *  Columns ▾ and Excel always use `label` (owner 2026-12-03, Way 4). */
  header: z.string().optional(),
  /** A text column's long values: 'full' = never cut, the column takes its
   *  full width like a code; 'showHide' = a value that does not fit its cell
   *  opens on a line under the row with Show / Hide — never cut with "…". */
  longText: z.enum(['full', 'showHide']).optional(),
  /** With longText 'showHide': the lines start closed (owner 2027-01-01). */
  startClosed: z.boolean().optional(),
});
export type ReportColumn = z.infer<typeof reportColumnSchema>;

export const reportFilterFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** Date renders as a date input; enum as a Select; text as a free-text Input
   *  (substring match — case-insensitive against the report's chosen columns). */
  kind: z.enum(['date', 'enum', 'text', 'search']),
  /** Required only for kind='enum', unless the run sends them (filterOptions). */
  options: z.array(z.string()).optional(),
  /** Required only for kind='search': the master/document list the
   *  type-to-search box (SearchableSelect) picks from. The filter value is the
   *  picked row's CODE (machine code, machine group code, Job Card No.,
   *  IN-SO-##### / IN-JW-#####). 'order' = SO and JWSO, 'salesOrder' = SO only;
   *  an order is matched on its exact code. */
  source: z.enum(['machine', 'machineGroup', 'jobCard', 'order', 'salesOrder']).optional(),
  /** Default value pre-filled into the form. */
  defaultValue: z.string().optional(),
  /** Optional placeholder for kind='text'. */
  placeholder: z.string().optional(),
});
export type ReportFilterField = z.infer<typeof reportFilterFieldSchema>;

/** Makes one column a link to the document the row is about (ADR-190). The
 *  row carries that document's id under `idKey` — a key that is NOT a column,
 *  so the table and the Excel export never show it — and the web opens
 *  `route` with `$id` replaced by that id. Declared only where the id comes
 *  free with the query. */
export const reportRowLinkSchema = z.object({
  /** The column whose cell becomes the link, e.g. `so_code`. */
  column: z.string(),
  /** The page, TanStack-style, e.g. `/sales-orders/$id`. */
  route: z.string(),
  /** The row key holding the id, e.g. `so_id`. */
  idKey: z.string(),
});
export type ReportRowLink = z.infer<typeof reportRowLinkSchema>;

export const reportDefinitionSchema = z.object({
  /** Stable slug used in the URL path (`/reports/:slug`) and as a React key. */
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  /** Display group for the list page (e.g. "Operations" / "Procurement" / "Quality"). */
  group: z.string(),
  /** Access Control department that owns the report (an ACCESS_DEPTS key, e.g.
   *  'sales' / 'store'). The catalogue shows the report only to users with
   *  access to that department. Omitted = shown to every Reports user. */
  dept: z.string().optional(),
  /** True when any column is money (rate / value / amount). The catalogue then
   *  also needs the user's tier in `dept` to see prices (tierSeesPrice). */
  showsMoney: z.boolean().optional(),
  /** Money reports: the Access Control page that owns these figures (e.g.
   *  'so_create'). Its "price OFF" switch hides the report and its Price tick
   *  opens it — see canSeeReport (lib/report-access.ts). */
  priceForm: z.custom<AccessFormKey>((v) => typeof v === 'string' && isAccessFormKey(v)).optional(),
  /** Filter form rendered on the run page. Empty array = no filters (run-immediately). */
  filters: z.array(reportFilterFieldSchema),
  /** Output columns in display order. */
  columns: z.array(reportColumnSchema),
  rowLink: reportRowLinkSchema.optional(),
  /** true = columns that do not fit are reached by sideways scroll, the pinned
   *  ones staying on the left; absent = they leave the screen (LST-1). */
  sideScroll: z.boolean().optional(),
});
export type ReportDefinition = z.infer<typeof reportDefinitionSchema>;

export const listReportsResponseSchema = z.object({
  reports: z.array(reportDefinitionSchema),
});
export type ListReportsResponse = z.infer<typeof listReportsResponseSchema>;

/** Each row is a JSON object with ReportColumn keys → primitive values.
 *  Values are typed loosely (string | number | null) since SQL types vary
 *  per report; the column.type drives the renderer. */
export const reportRowSchema = z.record(z.union([z.string(), z.number(), z.null()]));
export type ReportRow = z.infer<typeof reportRowSchema>;

export const runReportResponseSchema = z.object({
  slug: z.string(),
  title: z.string(),
  columns: z.array(reportColumnSchema),
  /** The rows of the requested page (ADR-201) — every row when no `_limit`
   *  was asked (Excel / CSV export, older callers). */
  rows: z.array(reportRowSchema),
  /** Rows matching the report filters AND the column filters — ALL pages. */
  rowCount: z.number().int().nonnegative(),
  /** Rows the report filters returned, before the column filters (the
   *  "(of N)" next to a column-filtered count). */
  unfilteredCount: z.number().int().nonnegative().optional(),
  /** 0-based index of `rows[0]` in the whole sorted + filtered result. */
  offset: z.number().int().nonnegative().optional(),
  /** Totals row, worked out on the server over ALL matching rows (not just the
   *  page): column key → sum, only for additive measure columns. */
  totals: z.record(z.number()).optional(),
  /** Column keys that hold numbers (right-aligned, numeric column filter),
   *  judged over ALL rows of the result. */
  numericKeys: z.array(z.string()).optional(),
  generatedAt: z.string(),
  /** Echoes the filter values that produced this result, for header display. */
  filters: z.record(z.string()),
  /** Choices of an enum filter that come from the data: filter key → values. */
  filterOptions: z.record(z.array(z.string())).optional(),
  /** The definition's rowLink, echoed so the run page needs no second read. */
  rowLink: reportRowLinkSchema.optional(),
  /** A plain-words note shown above the grid, e.g. "Showing the first 2,000 rows —
   *  narrow the dates". Absent when there is nothing to say. */
  note: z.string().optional(),
});
export type RunReportResponse = z.infer<typeof runReportResponseSchema>;

/** Generic filter input for /reports/:slug?... — values are coerced strings.
 *  Per-report validation happens server-side before query execution. */
export const runReportQuerySchema = z.record(z.string()).default({});

/** Reserved query keys of the report grid (ADR-201) — never report filters
 *  (report filter keys never start with `_`):
 *    _limit / _offset   the page (no `_limit` = every row)
 *    _sort / _dir       sort column key + 'asc' | 'desc' (none = report order)
 *    _cf.<columnKey>    a column filter term ('contains', or >5 / <=10 / =3
 *                       on a number column) */
export const REPORT_GRID_PARAM_PREFIX = '_';
export const REPORT_COLUMN_FILTER_PREFIX = '_cf.';
export type RunReportQuery = z.infer<typeof runReportQuerySchema>;
