// What a table cell LOOKS like, read from what its column draws (ADR-339), so
// the Excel file takes its words and colours from the screen's own columns.

import { Children, isValidElement } from 'react';
import type { CSSProperties, ReactNode } from 'react';

export interface CellLook {
  text: string;
  /** Theme colour name, e.g. `--red2`. */
  color?: string | undefined;
  /** Chip background: a theme colour name. */
  fill?: string | undefined;
  bold?: boolean | undefined;
  mono?: boolean | undefined;
  /** The pieces of a cell drawn in more than one look (a date and its "Live"). */
  runs?: CellLook[] | undefined;
}
type Style = Omit<CellLook, 'text' | 'runs'>;

/** The classes a table cell is built from (innovic-theme.css). A screen passes
 *  its own classes beside these. */
const CLASS_LOOK: Record<string, Style> = {
  'td-code': { mono: true, bold: true, color: '--blue' },
  mono: { mono: true },
  'fw-700': { bold: true },
  'dt-open': { color: '--blue', bold: true },
  badge: { mono: true, bold: true, color: '--text2', fill: '--bg4' },
  'b-grey': { color: '--text2', fill: '--bg4' },
  'b-green': { color: '--green2', fill: '--green3' },
  'b-amber': { color: '--amber2', fill: '--amber3' },
  'b-blue': { color: '--blue', fill: '--blue3' },
  'b-orange': { color: '--orange2', fill: '--orange3' },
  'b-purple': { color: '--purple2', fill: '--purple3' },
  'b-teal': { color: '--teal2', fill: '--teal3' },
  'b-red': { color: '--red2', fill: '--red3' },
};

export type ClassLook = Readonly<Record<string, Style>>;

export function classStyle(className: unknown, own: ClassLook): Style {
  const out: Style = {};
  if (typeof className === 'string')
    for (const c of className.split(/\s+/)) Object.assign(out, CLASS_LOOK[c], own[c]);
  return out;
}

function inlineStyle(style: CSSProperties | undefined): Style {
  const color = /^var\((--[\w-]+)\)$/.exec(style?.color ?? '')?.[1];
  return {
    ...(color ? { color } : {}),
    ...(Number(style?.fontWeight) >= 700 ? { bold: true } : {}),
  };
}

/** Draws a small component (a status chip) to read it. One that needs React
 *  running (a hook) cannot be drawn here: its children are read instead. */
function drawn(type: unknown, props: object): ReactNode | undefined {
  if (typeof type !== 'function') return undefined;
  try {
    return (type as (p: object) => ReactNode)(props);
  } catch {
    return undefined;
  }
}

/** The words and the look of a drawn node. `<br>` reads as a space. */
export function nodeLook(node: ReactNode, own: ClassLook = {}, depth = 0): CellLook {
  if (typeof node === 'string' || typeof node === 'number') return { text: String(node) };
  if (Array.isArray(node) || (isValidElement(node) && depth <= 12)) {
    const el = isValidElement(node) ? node : null;
    if (el?.type === 'br') return { text: ' ' };
    const props = (el?.props ?? {}) as {
      children?: ReactNode;
      className?: unknown;
      style?: CSSProperties;
    };
    const inside = el ? drawn(el.type, props) : undefined;
    const parts = (
      inside !== undefined ? [inside] : Children.toArray(el ? props.children : (node as ReactNode))
    ).map((n) => nodeLook(n, own, depth + 1));
    const look: CellLook = {
      text: '',
      ...classStyle(props.className, own),
      ...inlineStyle(props.style),
    };
    const told = parts.filter((p) => p.text.trim() !== '');
    // One piece of text: the innermost style wins, as on screen.
    if (told.length === 1) Object.assign(look, told[0]);
    else if (told.length > 1) look.runs = parts.flatMap((p) => p.runs ?? [{ ...look, ...p }]);
    look.text = parts.map((p) => p.text).join('');
    return look;
  }
  return { text: '' };
}

/** The look of a table cell: its column's classes, then what is drawn in it. */
export function cellLook(node: ReactNode, className: string | undefined, own: ClassLook): CellLook {
  return { ...classStyle(className, own), ...nodeLook(node, own) };
}
