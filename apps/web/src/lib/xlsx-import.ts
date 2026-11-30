// Shared Excel/CSV import primitives. Every module importer (items, clients,
// vendors, operators, sales-orders, job-work-orders, bom-master) used to
// re-implement `getCol` + the SheetJS read preamble + status/enum coercion
// byte-for-byte. This is the single canonical implementation so a fix lands
// once instead of six times, and header matching / status parsing behave
// identically on every screen.
//
// Header matching is NORMALIZED: keys are trimmed, whitespace-collapsed,
// lowercased, and stripped of a trailing "*"/"." decoration before comparison.
// So "UOM", "uom", "Uom ", and "U O M" all match the alias "uom" — the old
// per-parser behaviour was case-sensitive exact-match and silently dropped a
// renamed/space-suffixed column.

import * as XLSX from 'xlsx';

/** Canonical header key: trim, collapse internal whitespace, drop the "*"
 *  required-marker and stray dots, lowercase. Used for BOTH the sheet's header
 *  cells and the alias list, so matching is spelling/spacing/case tolerant. */
export function normalizeHeaderKey(key: string): string {
  return key.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[*.]/g, '').trim();
}

/** A sheet row with header keys already normalized (see normalizeHeaderKey) and
 *  every value coerced to a trimmed string (Date cells → ISO yyyy-mm-dd). */
export type NormalizedRow = Record<string, string>;

export interface SheetReadResult {
  rows: NormalizedRow[];
  /** Set when the workbook has no readable sheet; callers surface it as a fatal error. */
  sheetError?: string;
  /** Name of the sheet actually read (always the FIRST one). Surfaced so a user
   *  whose data sits on a later tab is told which sheet was used, instead of
   *  silently getting whatever sheet 1 happened to hold. */
  sheetName?: string;
  /** All sheet names in the workbook, so callers can warn when there are more
   *  than one and the data might be on the wrong tab. */
  sheetNames?: string[];
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Read the first sheet of an .xlsx/.xls/.csv file into normalized-key rows.
 *  `cellDates` is passed through to SheetJS — pass true when the sheet carries
 *  date columns (SO/JW due dates) so date cells arrive as Date objects, which
 *  we normalize to yyyy-mm-dd strings here. */
export async function readSheetRows(
  file: File,
  opts?: { cellDates?: boolean },
): Promise<SheetReadResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { cellDates: opts?.cellDates ?? false });
  const sheetName = wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws || !sheetName) return { rows: [], sheetError: 'Workbook has no sheets' };
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const rows: NormalizedRow[] = raw.map((r) => {
    const out: NormalizedRow = {};
    for (const [k, v] of Object.entries(r)) {
      if (v === undefined || v === null) continue;
      const nk = normalizeHeaderKey(k);
      const s = v instanceof Date ? isoDate(v) : String(v).trim();
      // First non-empty value wins if two headers normalize to the same key.
      if (out[nk] === undefined || out[nk] === '') out[nk] = s;
    }
    return out;
  });
  return { rows, sheetName, sheetNames: wb.SheetNames };
}

/** First non-empty value among the given header aliases (matched normalized). */
export function getCol(row: NormalizedRow, aliases: string[]): string {
  for (const a of aliases) {
    const v = row[normalizeHeaderKey(a)];
    if (v !== undefined && v !== '') return v;
  }
  return '';
}

/** True when a row has no value under any of the given aliases (blank row). */
export function rowIsBlank(row: NormalizedRow, aliases: string[]): boolean {
  return getCol(row, aliases) === '';
}

export interface CoercionResult<T> {
  value: T;
  /** Human-readable note when the raw value was unrecognized and a default was
   *  applied — callers should surface it as a per-row warning, never silently. */
  warning?: string;
}

const INACTIVE_TOKENS = new Set([
  'inactive',
  'inact',
  'no',
  'n',
  'false',
  '0',
  'disabled',
  'deactivated',
  'closed',
  'dormant',
  'archived',
  'off',
]);
const ACTIVE_TOKENS = new Set(['active', 'act', 'yes', 'y', 'true', '1', 'enabled', 'on', '']);

/** Parse an "Active/Inactive" status cell. Blank → Active (no warning).
 *  Unrecognized → Active WITH a warning (the old code silently treated
 *  anything not literally containing "inact" as Active). */
export function parseActiveStatus(raw: string): CoercionResult<boolean> {
  const s = raw.trim().toLowerCase();
  if (INACTIVE_TOKENS.has(s)) return { value: false };
  if (ACTIVE_TOKENS.has(s)) return { value: true };
  return { value: true, warning: `unrecognized status "${raw}" — defaulted to Active` };
}

/** Coerce a raw cell to a member of `allowed`, or `fallback` WITH a warning.
 *  Replaces the parsers' silent normalizeUom/normalizeItemType defaulting. */
export function coerceEnum<T extends string>(
  raw: string,
  allowed: readonly T[],
  opts: { fallback: T; label: string; transform?: (s: string) => string },
): CoercionResult<T> {
  const t = (opts.transform ? opts.transform(raw) : raw).trim();
  if (t === '') return { value: opts.fallback };
  if ((allowed as readonly string[]).includes(t)) return { value: t as T };
  return {
    value: opts.fallback,
    warning: `Unknown ${opts.label} "${raw}" — set to ${opts.fallback}`,
  };
}

/** Parse a numeric cell. Blank/non-numeric → null (callers decide skip vs 0). */
export function coerceNumber(raw: string): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Coerce a date cell to yyyy-mm-dd. Accepts ISO (or ISO-prefixed), and
 *  dd/mm/yyyy or dd-mm-yyyy (Indian convention). Unrecognized → undefined. */
export function coerceDate(raw: string): string | undefined {
  const s = raw.trim();
  if (s === '') return undefined;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) {
    const [, d, mo, y] = dmy;
    return `${y}-${mo!.padStart(2, '0')}-${d!.padStart(2, '0')}`;
  }
  return undefined;
}

/** Price headings the SO / JWSO line import reads, in order of preference.
 *  'Unit Value (Basic)' is the template's own heading (ADR-302); 'Rate' is what
 *  sheets made before that rename carry; the rest are what people write by hand
 *  on their own sheet (owner 2026-11-30: a "Unit Price" sheet came in at 0). */
export const LINE_PRICE_HEADINGS = [
  'Unit Value (Basic)',
  'Rate',
  'Unit Price',
  'Price',
  'Unit Rate',
] as const;

/** Which price heading a raw sheet row carries (normalized match), or null. */
export function findPriceHeading(row: Record<string, unknown>): string | null {
  const keys = Object.keys(row);
  for (const h of LINE_PRICE_HEADINGS) {
    const want = normalizeHeaderKey(h);
    const k = keys.find((x) => normalizeHeaderKey(x) === want);
    if (k !== undefined) return k;
  }
  return null;
}

/** A price cell → a number ≥ 0. A real number cell is used as it is; a text
 *  cell may carry ₹ / Rs / INR, thousands commas and spaces ("₹ 1,250.00").
 *  Blank → 0 with no message is NOT done here: the caller decides. Returns
 *  null when the cell holds something that is not a price (text, below 0). */
export function coercePrice(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const s = String(v ?? '')
    .replace(/₹|\binr\b|\brs\b\.?/gi, '')
    .replace(/[,\s]/g, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The SO / JWSO line import's price for one sheet row. `heading` is the
 *  sheet's price column (findPriceHeading on the first row), or null when the
 *  sheet has none. Anything that is not a price imports as 0 and adds a
 *  message naming the row, so a lost price is never silent. */
export function readLinePrice(
  row: Record<string, unknown>,
  heading: string | null,
  rowNo: number,
  warnings: string[],
): number {
  if (heading === null) return 0;
  const cell = row[heading];
  if (cell === undefined || cell === null || String(cell).trim() === '') {
    warnings.push(`Row ${rowNo}: "${heading.trim()}" is blank — price set to 0`);
    return 0;
  }
  const n = coercePrice(cell);
  if (n === null) {
    warnings.push(
      `Row ${rowNo}: "${heading.trim()}" has "${String(cell).trim()}", which is not a price — price set to 0`,
    );
    return 0;
  }
  return n;
}

/** The message when a line sheet has no price column at all. */
export const NO_PRICE_COLUMN_MSG =
  'No price column found (expected "Unit Value (Basic)") — every line came in at price 0';
