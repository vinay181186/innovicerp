// Writes a laid-out sheet page into the PDF as real text and thin lines
// (ADR-338): sharp at any zoom, searchable, small. The browser has already
// placed everything; this reads where each word and box stands and puts the
// same thing on paper, so the PDF is the preview. Times in the PDF has the same
// letter widths as Times New Roman, so no line breaks differently.

import type { jsPDF } from 'jspdf';

const PX = 25.4 / 96; // mm in one CSS px
const PT = 72 / 96; // pt in one CSS px
/** Top of the text box to the baseline, in em (Times New Roman). */
const ASCENT = 0.891;
/** Table lines are drawn this thin (mm); CSS cannot go under one screen dot. */
const HAIRLINE = 0.18;

/** The PDF's built-in Times holds only these letters (no ₹, no Gujarati). */
export function isPlainText(text: string): boolean {
  return /^[\t\n\r -~\xa0-\xff–—‘’“”•…€™]*$/.test(text);
}

type Rgb = [number, number, number];
/** "rgb(1, 2, 3)" → its numbers; null when nothing would be painted. */
export function parseColor(css: string): Rgb | null {
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

interface Run {
  text: string;
  left: number;
  top: number;
}

/** The words of a text node, joined per printed line. */
function runsOf(node: Text): Run[] {
  const range = node.ownerDocument.createRange();
  const out: Run[] = [];
  const add = (text: string, box: DOMRect, gap: boolean): void => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.top - box.top) < 1) last.text += (gap ? ' ' : '') + text;
    else out.push({ text, left: box.left, top: box.top });
  };
  const boxesOf = (from: number, to: number): DOMRect[] => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()].filter((b) => b.width > 0);
  };
  for (const m of node.data.matchAll(/\S+/g)) {
    const at = m.index ?? 0;
    const word = m[0];
    const boxes = boxesOf(at, at + word.length);
    if (boxes.length === 1 && boxes[0]) add(word, boxes[0], true);
    else if (boxes.length > 1)
      // A long code broken inside the word: letter by letter.
      for (let i = 0; i < word.length; i++) {
        const box = boxesOf(at + i, at + i + 1)[0];
        if (box) add(word.charAt(i), box, i === 0);
      }
  }
  return out;
}

/** Draws `page` (an element of the print document) with its corner at `margin` mm. */
export function drawPageAsText(pdf: jsPDF, page: HTMLElement, margin: number): void {
  const win = page.ownerDocument.defaultView;
  if (!win) throw new Error('Could not prepare the document. Try again.');
  const origin = page.getBoundingClientRect();
  const x = (px: number): number => margin + (px - origin.left) * PX;
  const y = (px: number): number => margin + (px - origin.top) * PX;

  type Edge = { x1: number; y1: number; x2: number; y2: number; color: Rgb; width: number };
  const edges = new Map<string, Edge>();
  const later: (() => void)[] = [];

  const walk = (el: Element): void => {
    const css = win.getComputedStyle(el);
    if (css.display === 'none' || css.visibility === 'hidden') return;
    const box = el.getBoundingClientRect();
    const fill = parseColor(css.backgroundColor);
    if (fill && el !== page) {
      pdf.setFillColor(...fill);
      pdf.rect(x(box.left), y(box.top), box.width * PX, box.height * PX, 'F');
    }
    const cell = el.tagName === 'TD' || el.tagName === 'TH';
    const edge = (
      [width, style, color]: [string, string, string],
      [x1, y1, x2, y2]: [number, number, number, number],
    ): void => {
      const rgb = parseColor(color);
      const px = parseFloat(width);
      if (!rgb || !(px > 0) || style === 'none' || style === 'hidden') return;
      // Two boxes share an edge: the same line is drawn once.
      const key = [x1, y1, x2, y2].map((v) => v.toFixed(2)).join(' ');
      edges.set(key, { x1, y1, x2, y2, color: rgb, width: cell ? HAIRLINE : px * PX });
    };
    const [l, t, r, b] = [x(box.left), y(box.top), x(box.right), y(box.bottom)];
    edge([css.borderTopWidth, css.borderTopStyle, css.borderTopColor], [l, t, r, t]);
    edge([css.borderBottomWidth, css.borderBottomStyle, css.borderBottomColor], [l, b, r, b]);
    edge([css.borderLeftWidth, css.borderLeftStyle, css.borderLeftColor], [l, t, l, b]);
    edge([css.borderRightWidth, css.borderRightStyle, css.borderRightColor], [r, t, r, b]);
    if (el.tagName === 'IMG') {
      later.push(() => pdf.addImage(el as HTMLImageElement, l, t, r - l, b - t));
      return;
    }
    const px = parseFloat(css.fontSize);
    const bold = Number(css.fontWeight) >= 600;
    const ink = parseColor(css.color) ?? [0, 0, 0];
    const space = parseFloat(css.letterSpacing) || 0;
    for (const child of el.childNodes) {
      // nodeType, not instanceof: the page lives in another frame.
      if (child.nodeType === 1) walk(child as Element);
      else if (child.nodeType === 3)
        for (const run of runsOf(child as Text))
          later.push(() => {
            pdf.setFont('times', bold ? 'bold' : 'normal');
            pdf.setFontSize(px * PT);
            pdf.setTextColor(...ink);
            pdf.text(run.text, x(run.left), y(run.top) + ASCENT * px * PX, {
              charSpace: space * PX,
            });
          });
    }
  };

  walk(page);
  for (const e of edges.values()) {
    pdf.setDrawColor(...e.color);
    pdf.setLineWidth(e.width);
    pdf.line(e.x1, e.y1, e.x2, e.y2);
  }
  for (const draw of later) draw();
}
