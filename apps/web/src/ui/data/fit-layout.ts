// Fit-engine layout maths (ADR-199). Pure, so it is easy to reason about:
// measured widths + the user's layout + the available width in, the columns
// to draw (and their px widths) and the columns left off screen out.
// Ported from Table-Standard-Prototype.html (`layout()`, `canPin()`).

import type { DataTableColumnKind } from './data-table-types';

/** Room the 📌 marker takes in a pinned column's header, px. */
export const PIN_W = 14;
/** Text columns never get less than this (unless the header / content is narrower). */
export const TEXT_MIN = 120;

export interface ColumnWidth {
  /** Never narrower than this. */
  min: number;
  /** Wants this much when there is spare room (a text column: its full text). */
  ideal: number;
}

export interface LayoutState {
  order: string[];
  pins: string[];
  hidden: string[];
}

export interface FitInput extends LayoutState {
  firstId: string;
  kinds: Record<string, DataTableColumnKind>;
  widths: Record<string, ColumnWidth>;
  /** Width of the wrapper, px. */
  avail: number;
  /** Width the Action column takes (always shown, last), px. 0 when none. */
  actionsW: number;
  /** Width the leading selection tick-box column takes, px. 0 when none. */
  selW: number;
  /** The locked lead block (ui/data/lead-columns.tsx) — never dropped. */
  locked?: readonly string[] | undefined;
}

export interface FitResult {
  visible: string[];
  dropped: string[];
  /** px width per visible column (Action column excluded). */
  w: Record<string, number>;
  /** The pins alone did not fit — the rightmost pin left the screen. */
  warn: boolean;
  /** Width available to the data columns, px. */
  budget: number;
  /** Spare px left once every column shows its full content — given to the
   *  Action column (⋯ held left), or an empty trailing cell when there is no
   *  Action column; never added to a data column. */
  fill: number;
}

/** Measured header + content width -> the column's min / ideal. */
export function columnWidth(
  kind: DataTableColumnKind,
  head: number,
  content: number,
  floor: number,
): ColumnWidth {
  if (kind === 'text') {
    const min = Math.max(head, Math.min(content, TEXT_MIN), floor);
    return { min, ideal: Math.max(min, content) };
  }
  // Every other kind — including `control` (an in-cell input / picker) — takes
  // its exact measured width and never shares the spare room (min === ideal).
  const w = Math.max(head, content, floor);
  return { min: w, ideal: w };
}

/** Columns that must never leave the screen: user-pinned, and `control`
 *  columns (an in-cell input / picker is force-pinned by its kind). */
function undroppable(input: FitInput, id: string): boolean {
  return (
    input.pins.includes(id) ||
    input.kinds[id] === 'control' ||
    (input.locked?.includes(id) ?? false)
  );
}

function minOf(input: FitInput, id: string): number {
  const base = input.widths[id]?.min ?? 0;
  return base + (id !== input.firstId && input.pins.includes(id) ? PIN_W : 0);
}

export function visibleIds(state: LayoutState): string[] {
  return state.order.filter((k) => !state.hidden.includes(k));
}

export function fitColumns(input: FitInput): FitResult {
  const vis = visibleIds(input);
  const budget = Math.max(0, input.avail - input.actionsW - input.selW);
  const need = (list: string[]) => list.reduce((s, k) => s + minOf(input, k), 0);
  const dropped: string[] = [];
  let warn = false;

  // Drop the rightmost droppable column until the minimums fit. Column 0 and
  // `control` columns are never dropped; when only pins (and controls) are
  // left, the rightmost non-control pin goes (warning).
  while (need(vis) > budget) {
    let idx = -1;
    for (let i = vis.length - 1; i > 0; i -= 1) {
      const k = vis[i];
      if (k !== undefined && !undroppable(input, k)) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      // Only pinned / control columns remain: force-drop the rightmost pin, but
      // a control column still never drops.
      for (let i = vis.length - 1; i > 0; i -= 1) {
        const k = vis[i];
        if (k !== undefined && input.kinds[k] !== 'control') {
          idx = i;
          break;
        }
      }
      if (idx < 0) break; // nothing left but control columns (+ column 0)
      warn = true;
    }
    if (idx <= 0) break;
    const [gone] = vis.splice(idx, 1);
    if (gone !== undefined) dropped.unshift(gone);
  }

  const w: Record<string, number> = {};
  for (const k of vis) w[k] = minOf(input, k);
  let spare = budget - need(vis);

  // Spare width goes only to text columns cut with "…", until each shows its
  // full text. Not enough for all: the smallest needs are finished first and
  // the rest is shared evenly, so one very long note cannot starve a short
  // name. No column ever grows past its content: whatever is left is returned
  // as `fill` (empty space after ⋯).
  const wantOf = (k: string) => Math.max(0, (input.widths[k]?.ideal ?? 0) - minOf(input, k));
  const cut = vis
    .filter((k) => input.kinds[k] === 'text' && wantOf(k) > 0)
    .sort((a, b) => wantOf(a) - wantOf(b));
  cut.forEach((k, i) => {
    const left = cut.length - i;
    // The last (largest) one also takes the rounding crumbs.
    const room = Math.max(0, spare);
    const give = Math.min(wantOf(k), left === 1 ? room : Math.floor(room / left));
    w[k] = (w[k] ?? 0) + give;
    spare -= give;
  });
  return { visible: vis, dropped, w, warn, budget, fill: Math.max(0, spare) };
}

/** Side scroll: the px every shown column needs at its minimum width, when that
 *  is more than the wrapper has; 0 = everything fits. */
export function sideScrollWidth(input: FitInput): number {
  const need = visibleIds(input).reduce((s, k) => s + minOf(input, k), 0);
  const total = Math.ceil(need + input.actionsW + input.selW);
  return total > input.avail ? total : 0;
}

/** Side scroll: where column 0 and each pinned column stay, px from the left.
 *  `w` = the drawn widths. A pin that would leave the rest less than TEXT_MIN to
 *  scroll in (a small screen) scrolls with the others. */
export function pinLefts(input: FitInput, w: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  let left = input.selW;
  for (const k of visibleIds(input)) {
    if (k !== input.firstId && !input.pins.includes(k)) continue;
    const right = left + (w[k] ?? 0);
    if (k !== input.firstId && right > input.avail - TEXT_MIN) break;
    out[k] = left;
    left = right;
  }
  return out;
}

/** Would column 0 + every pin + this column still fit? (prototype `canPin`). */
export function canPin(input: FitInput, id: string): boolean {
  if (id === input.firstId || input.pins.includes(id)) return true;
  const keep = visibleIds(input).filter(
    (k) =>
      k === input.firstId ||
      k === id ||
      input.pins.includes(k) ||
      (input.locked?.includes(k) ?? false),
  );
  const total = keep.reduce((s, k) => s + minOf(input, k) + (k === id ? PIN_W : 0), 0);
  return total <= Math.max(0, input.avail - input.actionsW - input.selW);
}
