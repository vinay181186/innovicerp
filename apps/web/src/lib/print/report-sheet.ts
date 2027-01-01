// The report sheet (ADR-338, owner-approved sample 2026-12-15): THE print / PDF
// layout of a report. A slim letterhead with the filters in words, banded
// headings, one thin box per fact (centred top to bottom), heading rows per
// customer / document, totals inside the table, headings and "Page 1 of 3" on
// every page. A module gives it rows; every look decision is here.
//
// Columns sit on one fine grid (UNITS thin columns, cells span them), so two
// sections with different columns still make ONE table for the sheet paginator.

import { type Company } from '@innovic/shared';
import { fmtDateTime } from '@/lib/date';
import { buildDocCompany } from './company';
import { esc } from './doc-print';
import { INNOVIC_LOGO_DATA_URI } from './letterhead-logo';
import { SHEET_LANDSCAPE_STYLE, openSheetHtmlWindow } from './sheet-print';

export interface ReportColumn {
  label: string;
  /** The band above the heading ("Plan"). */
  group?: string | undefined;
  /** Centred (ADR-280); text starts from the left. */
  ctr?: boolean | undefined;
  /** Money: right aligned (ADR-280). */
  right?: boolean | undefined;
  /** A number, date or status: stays on one line. */
  whole?: boolean | undefined;
}
export interface ReportCell {
  text: string;
  bold?: boolean | undefined;
  /** Rows this box covers; the rows below hold `null` there. */
  rows?: number | undefined;
}
/** One line: its printed rows. They stay together on a page. */
export type ReportLine = readonly (readonly (ReportCell | null)[])[];
export interface ReportBlock {
  /** "IN-JW-00048" and its facts, as one full-width row above the lines. */
  heading?: { title: string; facts: readonly string[] } | undefined;
  lines: readonly ReportLine[];
}
/** `cells`: one text per column, '' where there is none. */
export interface ReportTotal {
  label: string;
  cells: readonly string[];
}
export interface ReportPart {
  /** A customer, when the report holds more than one. */
  title?: string | undefined;
  blocks: readonly ReportBlock[];
  total?: ReportTotal | undefined;
}
export interface ReportSection {
  title?: string | undefined;
  columns: readonly ReportColumn[];
  parts: readonly ReportPart[];
  total?: ReportTotal | undefined;
}
export interface ReportFilter {
  label: string;
  value: string;
  /** The one thing the report is about (the picked customer): large, blue. */
  main?: boolean | undefined;
}
export interface ReportSheet {
  title: string;
  /** From `reportFileName` (ADR-355). */
  fileName: string;
  filters: readonly ReportFilter[];
  /** "4 JWSOs, 9 lines". */
  count: string;
  sections: readonly ReportSection[];
  portrait?: boolean | undefined;
}

const UNITS = 400;
/** A document with more rows than this may run on to the next page. */
const KEEP_ROWS = 8;
/** The most rows one tall box may cover: it must fit on a page. */
const TALL_ROWS = 14;
const PT = 25.4 / 72;
const MAX_PT = 8;
const MIN_PT = 5.5;
/** Left + right padding and line of a box, in mm. */
const BOX_MM = 1.9;
/** Bold is wider than regular. */
const BOLD = 1.07;
/** Spare width (em) of a heading, so a short word never breaks ("JC Qt / y"). */
const HEAD_SPARE = 0.1;
/** Height a landscape page is filled to. The print box may add margins (up to
 *  15 mm); the browser then shrinks the fixed-width sheet by the width it lost,
 *  and a full 210 mm page would run over on to a nearly empty one. */
const LANDSCAPE_PAGE_MM = 192;

/** Width of a text in Times, in em (close enough to share out columns). */
export function textEm(text: string): number {
  let w = 0;
  for (const c of text) {
    if (/[0-9–]/.test(c)) w += 0.5;
    else if (/[A-Z%—]/.test(c)) w += /[MW%—]/.test(c) ? 0.95 : 0.69;
    else if (/[-.,/ :;()|ijlt']/.test(c)) w += 0.31;
    else w += /[mw]/.test(c) ? 0.78 : 0.49;
  }
  return w;
}
const longestWord = (t: string): number => Math.max(0, ...t.split(/\s+/).map(textEm));
/** Widest piece of a value that stays on one line: a long code may wrap after its
 *  own - or /, a document number may not (`boxText`). */
const longestPiece = (t: string): number =>
  Math.max(
    0,
    ...t
      .split(/\s+/)
      .flatMap((w) => (w.includes('-') && w.length <= 16 ? [w] : w.split(/(?<=[-/])(?=\D)/)))
      .map(textEm),
  );
const sumOf = (ns: readonly number[]): number => ns.reduce((a, b) => a + b, 0);
const widestOf = (texts: readonly string[], size: (t: string) => number): number =>
  texts.reduce((a, t) => Math.max(a, size(t)), 0) * BOLD;

/** Column spans (they add up to UNITS) and the type size that fits them. */
export function reportGrid(s: ReportSection, pageMm: number): { spans: number[]; pt: number } {
  const body = s.parts.flatMap((p) => p.blocks.flatMap((b) => b.lines.flat()));
  const totals = [...s.parts.map((p) => p.total), s.total].flatMap((t) => (t ? [t.cells] : []));
  const need = s.columns.map((c, i) => {
    const texts = [...body.map((r) => r[i]?.text ?? ''), ...totals.map((t) => t[i] ?? '')];
    const full = widestOf(texts, textEm);
    const word = Math.min(9, widestOf(texts, longestPiece));
    const min = Math.max(longestWord(c.label) * BOLD + HEAD_SPARE, c.whole ? full : word);
    return { min, want: Math.max(min, Math.min(16, full)) };
  });
  const min = sumOf(need.map((x) => x.min));
  const want = sumOf(need.map((x) => x.want));
  const room = pageMm - need.length * BOX_MM;
  // Whole units each column needs at a type size: never fewer, so no word breaks.
  const leastAt = (size: number): number[] =>
    need.map((x) => Math.ceil(((BOX_MM + x.min * size * PT) / pageMm) * UNITS));
  let pt = Math.max(MIN_PT, Math.min(MAX_PT, room / (min * PT)));
  while (pt > MIN_PT && sumOf(leastAt(pt)) > UNITS) pt = Math.max(MIN_PT, pt - 0.05);
  const em = pt * PT;
  const share = want > min ? Math.min(1, Math.max(0, room - min * em) / ((want - min) * em)) : 0;
  const mm = need.map((x) => BOX_MM + (x.min + (x.want - x.min) * share) * em);
  const all = sumOf(mm);
  // What is over or short comes off or goes to the column with the most to spare;
  // with nothing to spare at the smallest type it comes off the widest one.
  const least = leastAt(pt);
  const spans = mm.map((w, i) => Math.max(least[i] ?? 1, Math.round((w / all) * UNITS)));
  for (let over = sumOf(spans) - UNITS; over !== 0; over -= Math.sign(over)) {
    const spare = spans.map((w, i) => w - (least[i] ?? 1));
    const most = Math.max(...spare);
    const at = most > 0 || over < 0 ? spare.indexOf(most) : spans.indexOf(Math.max(...spans));
    spans[at] = (spans[at] ?? 0) - Math.sign(over);
  }
  return { spans, pt };
}

/** Text of a box. A document number never breaks at its own hyphens. */
const boxText = (text: string): string =>
  esc(text).replace(/[^\s-]+(?:-[^\s-]+)+/g, (w) =>
    w.length <= 16 ? `<span class="one">${w}</span>` : w,
  );

const attr = (name: string, on: boolean): string => (on ? ` ${name}` : '');
const alignClass = (c: ReportColumn | undefined): string =>
  c?.right ? 'rgt' : c?.ctr ? 'ctr' : '';

function sectionHtml(s: ReportSection, si: number, pageMm: number): string {
  const { spans, pt } = reportGrid(s, pageMm);
  const size = ` style="font-size:${pt.toFixed(2)}pt"`;
  const span = (from: number, to: number): number => sumOf(spans.slice(from, to));
  const n = s.columns.length;
  // Paginator keys: the rows a new page repeats (headings, customer, document).
  const colsKey = `c${si}`;
  const out: string[] = [];

  if (s.title)
    out.push(
      `<tr class="part" data-head-for="${colsKey}" data-keep-next><td colspan="${UNITS}">${esc(s.title)}</td></tr>`,
    );
  if (s.columns.some((c) => c.group)) {
    const bands: { label: string; from: number; to: number }[] = [];
    s.columns.forEach((c, i) => {
      const last = bands[bands.length - 1];
      if (last && last.label === (c.group ?? '')) last.to = i + 1;
      else bands.push({ label: c.group ?? '', from: i, to: i + 1 });
    });
    out.push(
      `<tr class="band" data-head-for="${colsKey}" data-keep-next${size}>${bands
        .map((b) => `<td colspan="${span(b.from, b.to)}">${esc(b.label)}</td>`)
        .join('')}</tr>`,
    );
  }
  out.push(
    `<tr class="hd" data-head-for="${colsKey}" data-keep-next${size}>${s.columns
      .map((c, i) => `<td colspan="${spans[i]}">${esc(c.label)}</td>`)
      .join('')}</tr>`,
  );

  const total = (t: ReportTotal, cls: string, keys: string, keep: boolean): void => {
    const first = t.cells.findIndex((c) => c !== '');
    const lead = Math.max(1, first < 0 ? n : first);
    const cells = [`<td colspan="${span(0, lead)}">${esc(t.label)}</td>`];
    for (let i = lead; i < n; ) {
      let to = i + 1;
      if (!t.cells[i]) while (to < n && !t.cells[to]) to++;
      const align = alignClass(s.columns[i]);
      cells.push(
        `<td${attr(`class="${align}"`, !!align)} colspan="${span(i, to)}">${esc(t.cells[i] ?? '')}</td>`,
      );
      i = to;
    }
    out.push(
      `<tr class="${cls}" data-carry-head="${keys}"${attr('data-keep-next', keep)}${size}>${cells.join('')}</tr>`,
    );
  };
  const cellHtml = (c: ReportCell | null, i: number): string => {
    if (!c) return '';
    const cls = `${alignClass(s.columns[i])} ${s.columns[i]?.whole ? 'one' : ''}`.trim();
    const rows = c.rows ?? 1;
    return `<td${attr(`class="${cls}"`, !!cls)} colspan="${spans[i]}"${attr(`rowspan="${rows}"`, rows > 1)}>${
      c.bold ? `<b>${boxText(c.text)}</b>` : boxText(c.text)
    }</td>`;
  };

  s.parts.forEach((p, pi) => {
    const partKey = `p${si}-${pi}`;
    const partKeys = p.title ? `${colsKey} ${partKey}` : colsKey;
    if (p.title)
      out.push(
        `<tr class="part" data-contd data-keep-next data-head-for="${partKey}" data-carry-head="${colsKey}"><td colspan="${UNITS}">${esc(p.title)}<i></i></td></tr>`,
      );
    p.blocks.forEach((b, bi) => {
      const lastBlock = bi === p.blocks.length - 1;
      const key = `b${si}-${pi}-${bi}`;
      const keys = b.heading ? `${partKeys} ${key}` : partKeys;
      if (b.heading)
        out.push(
          `<tr class="doc-hd" data-contd data-keep-next data-head-for="${key}" data-carry-head="${partKeys}"${size}><td colspan="${UNITS}"><b>${esc(b.heading.title)}</b>${b.heading.facts
            .map((f) => `<i class="fact">${esc(f)}</i>`)
            .join('')}<i></i></td></tr>`,
        );
      const short = !!b.heading && sumOf(b.lines.map((l) => l.length)) <= KEEP_ROWS;
      b.lines.forEach((l, li) => {
        const lastLine = li === b.lines.length - 1;
        l.forEach((r, ri) => {
          // A line is never cut; a short document stays whole; the part's last
          // line keeps the total beside it.
          const keep =
            ri < l.length - 1 || (lastLine ? lastBlock && !!(p.total ?? s.total) : short);
          out.push(
            `<tr data-carry-head="${keys}"${attr('data-keep-next', keep)}${size}>${r.map(cellHtml).join('')}</tr>`,
          );
        });
      });
    });
    if (p.total) total(p.total, 'tot', partKeys, pi === s.parts.length - 1 && !!s.total);
  });
  if (s.total) total(s.total, 'tot grand', colsKey, false);
  return out.join('');
}

/** A tall box may not be cut by a page end, so a line with very many documents
 *  prints as several; its own facts (`lineCells`) stand on the first one only. */
export function splitTallLine(
  rows: readonly (readonly ReportCell[])[],
  lineCells: ReadonlySet<number>,
  max = TALL_ROWS,
): (ReportCell | null)[][][] {
  const out: (ReportCell | null)[][][] = [];
  for (let at = 0; at < rows.length; at += max) {
    const part = rows.slice(at, at + max);
    out.push(
      part.map((r, ri) =>
        r.map((c, i) => {
          if (!lineCells.has(i)) return c;
          if (ri > 0) return null;
          return at === 0 ? { ...c, rows: part.length } : { text: '', rows: part.length };
        }),
      ),
    );
  }
  return out;
}

/** Rows grouped by a key, groups in the order their first row comes. */
export function groupInOrder<T>(rows: readonly T[], key: (r: T) => string): T[][] {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const g = m.get(k);
    if (g) g.push(r);
    else m.set(k, [r]);
  }
  return [...m.values()];
}

const REPORT_STYLE = `
  .sheet[data-report] .rp-top{display:flex;align-items:center;justify-content:space-between;
    border-bottom:1.6pt solid var(--brand);padding-bottom:1.5mm}
  .sheet[data-report] .rp-top > *{flex:1;margin:0}
  .sheet[data-report] .rp-top img{height:10mm;width:auto;display:block}
  .sheet[data-report] .rp-top .rp-title{flex:none;font-size:14pt;font-weight:700;letter-spacing:.08em}
  .sheet[data-report] .rp-co{font-size:12pt;font-weight:700;color:var(--brand);text-align:right}
  .sheet[data-report] .rp-meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:.6mm 8mm;
    padding:1.6mm 0;font-size:8.5pt;font-weight:400;text-align:left}
  .sheet[data-report] i{font-style:normal}
  .sheet[data-report] .rp-meta i{color:#555;margin-right:1mm}
  .sheet[data-report] .rp-meta .main{font-size:11pt;color:var(--brand)}
  .sheet[data-report] table.doc{table-layout:fixed;font-size:8pt}
  .sheet[data-report] table.doc > tbody > tr > td{border:.5pt solid #555;padding:.72mm .8mm;
    vertical-align:middle;line-height:1.2;overflow-wrap:anywhere}
  .sheet[data-report] table.doc .ctr{text-align:center}
  .sheet[data-report] table.doc .rgt{text-align:right}
  .sheet[data-report] table.doc .one{white-space:nowrap}
  .sheet[data-report] table.doc > tbody > tr.band > td{background:#dfe6f3;font-weight:700;text-align:center}
  .sheet[data-report] table.doc > tbody > tr.hd > td{background:#f1f1f1;font-weight:700;
    text-align:center;overflow-wrap:break-word}
  .sheet[data-report] table.doc > tbody > tr.part > td{background:#eaf0fb;color:var(--brand);
    font-weight:700;font-size:10.5pt;padding:1mm .8mm}
  .sheet[data-report] table.doc > tbody > tr.doc-hd > td{background:#f5f5f5}
  .sheet[data-report] .fact{margin-left:8mm}
  .sheet[data-report] table.doc > tbody > tr.tot > td{font-weight:700;background:#fafafa}
  .sheet[data-report] table.doc > tbody > tr.grand > td{background:#f1f1f1}
  @media print{
    .sheet[data-report]{width:210mm}
    .sheet[data-report][data-landscape]{width:297mm}
    .sheet[data-report][data-landscape][data-page-foot] .page{min-height:${LANDSCAPE_PAGE_MM - 1}mm}
  }
`;

export function reportSheetHtml(
  r: ReportSheet,
  company: Company | null | undefined,
  now: Date = new Date(),
): string {
  const meta = r.filters
    .map(
      (f) =>
        `<span><i>${esc(f.label)}</i><b${attr('class="main"', !!f.main)}>${esc(f.value)}</b></span>`,
    )
    .join('');
  const foot = `${r.title} · Printed ${fmtDateTime(now.toISOString())} · Innovic ERP`;
  const pageMm = (r.portrait ? 210 : 297) - 18;
  return `<article class="sheet" data-report${attr(`data-landscape data-page-mm="${LANDSCAPE_PAGE_MM}"`, !r.portrait)} data-page-foot="${esc(foot)}">
    <table class="doc">
      <colgroup>${`<col style="width:${100 / UNITS}%">`.repeat(UNITS)}</colgroup>
      <thead><tr><th class="lh" colspan="${UNITS}"><div class="lh-pad">
        <div class="rp-top"><div><img src="${INNOVIC_LOGO_DATA_URI}" alt="INNOVIC"></div>
          <p class="rp-title">${esc(r.title.toUpperCase())}</p>
          <p class="rp-co">${esc(buildDocCompany(company).name)}</p></div>
        <div class="rp-meta">${meta}<span><b>${esc(r.count)}</b></span></div>
      </div></th></tr></thead>
      <tfoot><tr><td class="pgfoot" colspan="${UNITS}"><div></div></td></tr></tfoot>
      <tbody>${r.sections.map((s, i) => sectionHtml(s, i, pageMm)).join('')}</tbody>
    </table>
  </article>`;
}

/** Opens the report in the Preview box. False when it could not open. */
export function openReportSheet(r: ReportSheet, company: Company | null | undefined): boolean {
  // The file name is the page title too: the browser's Save as PDF takes it.
  return openSheetHtmlWindow(
    r.fileName,
    reportSheetHtml(r, company),
    REPORT_STYLE + (r.portrait ? '' : SHEET_LANDSCAPE_STYLE),
    undefined,
    r.fileName,
  );
}
