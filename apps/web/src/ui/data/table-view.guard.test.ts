// ADR-336 guard — a Print / PDF / Excel button writes what the table SHOWS.
// The ▾ column filters of a browser-filtered <DataTable> live inside it, so a
// page that exports its own `rows` writes rows the user filtered out (owner
// 15-12-2026: JWSO Line / Qty Status, one customer ticked, PDF had them all).
// A file under modules/ that has such a table AND an export button must pass
// `viewRef`; server-filtered (`sortFilterServer`) and `sortFilter={false}`
// tables cannot have the fault.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const MODULES = join(__dirname, '..', '..', 'modules');

/** Reasons a file may export without `viewRef`. */
const ALLOW: Record<string, string> = {
  'daily-report/routes/list.tsx':
    'permanent: "Print Full Report" and the machine 🖨 print the WHOLE day, read fresh from the server',
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

const SRC = new Map(
  files(MODULES).map((p) => [
    relative(MODULES, p).replace(/\\/g, '/'),
    code(readFileSync(p, 'utf8')),
  ]),
);

/** Without comments: many files name <DataTable …> in their header. */
function code(src: string): string {
  return src.replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

/** The text of each <DataTable …> opening tag (braces balanced, `=>` skipped). */
export function tableTags(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<DataTable(?=[\s<])/g)) {
    let depth = 0;
    let i = m.index + m[0].length;
    if (src[i] === '<') i = src.indexOf('>', i) + 1; // the <Row> type argument
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    out.push(src.slice(m.index, i));
  }
  return out;
}

const filtersInBrowser = (tag: string): boolean =>
  !/\bsortFilterServer=|\bsortFilter=\{false\}|\bgroupRow=|\sdensity="compact"|\seditable\b/.test(
    tag,
  );
const EXPORTS =
  /\bexportSpec=\{|\bonExport=\{|<PrintExportTools\b|label: '(?:Excel|PDF|CSV)'|onClick=\{\(?\)? ?(?:=> )?(?:void )?on(?:Print|Excel|Export)\b/;

describe('ADR-336 — exports follow the screen', () => {
  it('reads the tags it has to judge', () => {
    expect(tableTags('<DataTable<Row>\n a={(r) => r.x > 1}\n viewRef={v}\n/> <p>')).toEqual([
      '<DataTable<Row>\n a={(r) => r.x > 1}\n viewRef={v}\n/',
    ]);
  });

  it('a page with an export button gives every browser-filtered table a viewRef', () => {
    const bad = [...SRC].flatMap(([f, src]) =>
      EXPORTS.test(src) && !(f in ALLOW)
        ? tableTags(src)
            .filter((t) => filtersInBrowser(t) && !/\bviewRef=/.test(t))
            .map((t) => `${f}: ${/tableKey=\{?([\w.]+)/.exec(t)?.[1] ?? 'table'}`)
        : [],
    );
    expect(bad, 'pass viewRef and export view.current.rows (ui/data/table-view.ts)').toEqual([]);
  });

  it('a ListExportSpec built from `rows` also takes the viewRef', () => {
    const bad = [...SRC]
      .filter(
        ([, s]) => /\bListExportSpec</.test(s) && /^\s+rows(?:: a\.rows|: [\w.()]+|),$/m.test(s),
      )
      .filter(([f, s]) => !/\bviewRef\b/.test(s) && !(f in ALLOW))
      .map(([f]) => f);
    expect(bad, 'add viewRef beside rows').toEqual([]);
  });

  it('every ALLOW entry is still a file', () => {
    expect(Object.keys(ALLOW).filter((f) => !SRC.has(f))).toEqual([]);
  });
});
