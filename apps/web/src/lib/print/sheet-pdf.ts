// ⬇ Download PDF for a print sheet (owner 2026-10-17: "direct symbol for
// download"). A drawing downloads because a stored file exists; a print sheet
// is built from data, so it is turned into an A4 PDF here, in the browser, at
// the click. jsPDF + html2canvas load only on that click (dynamic import), so
// they never weigh on the app's own load.

import { drawPageAsText, isPlainText } from './sheet-pdf-text';
import { buildSheetHtml, sheetDocumentHtml, type SheetPrintModel } from './sheet-print';

/** Screen-only chrome the preview and the PDF must not carry: the window's
 *  buttons, the page padding, and the sheet's on-screen shadow, border and
 *  padding (the print side padding instead, as on paper). */
export const SHEET_EMBED_STYLE =
  '.no-print{display:none!important}body{margin:0;padding:0;background:#fff}' +
  '.sheet{margin:0 auto;box-shadow:none;border:none;padding:0 9mm}';

/** The sheet as a full HTML document for an iframe (preview and PDF). */
export function sheetEmbedHtml(model: SheetPrintModel): string {
  return sheetDocumentHtml(model.windowTitle, buildSheetHtml(model), SHEET_EMBED_STYLE);
}

/** `IN-PO-00123` → a safe file name (no slashes or other path characters). */
export function pdfFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
}

const A4_SHORT = 210;
const A4_LONG = 297;
const MARGIN = 9;

/** Render the sheet off-screen and save it as `<fileName>.pdf`. */
export function downloadSheetPdf(model: SheetPrintModel, fileName: string): Promise<void> {
  return downloadHtmlPdf(sheetEmbedHtml(model), fileName);
}

/** Render a whole print document (as the preview shows it) off-screen and save
 *  it as `<fileName>.pdf`. */
export async function downloadHtmlPdf(html: string, fileName: string): Promise<void> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ]);
  const frame = document.createElement('iframe');
  // Off-screen at paper width; not display:none, which would give it no layout.
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0';
  // onload + srcdoc BEFORE the iframe joins the page, so the about:blank load
  // some browsers fire on insert can never be mistaken for the sheet's.
  const loaded = new Promise<void>((resolve) => {
    frame.onload = () => resolve();
  });
  frame.srcdoc = html;
  document.body.appendChild(frame);
  // html2canvas finds a font's baseline from an inline <img> it puts in OUR page
  // (body > div > img). Tailwind makes every img a block, so the baseline came
  // out too low and the PDF's text was drawn low and cut off (ADR-336).
  const baseline = document.createElement('style');
  baseline.textContent = 'body > div > img{display:inline !important}';
  document.head.appendChild(baseline);
  try {
    await loaded;
    const doc = frame.contentDocument;
    if (!doc?.body) throw new Error('Could not prepare the document. Try again.');
    await doc.fonts?.ready;
    // ADR-336: a data-landscape sheet is A4 on its side (ADR-342: a print-window
    // register too, which marks its title).
    const wide = doc.querySelector('[data-landscape]') !== null;
    const PAGE_W = wide ? A4_LONG : A4_SHORT;
    const PAGE_H = wide ? A4_SHORT : A4_LONG;
    if (wide) {
      frame.style.width = `${A4_LONG}mm`;
      frame.style.height = `${A4_SHORT}mm`;
      // A register whose table is wider than the paper: lay the whole document
      // out that wide, so the letterhead and the table shrink together.
      const need = doc.documentElement.scrollWidth;
      if (!doc.querySelector('.sheet') && need > frame.clientWidth) {
        frame.style.width = `${need}px`;
      }
    }

    // The sheet paginator split the rows into one `.page` per sheet of paper
    // (each with its own letterhead); each becomes one PDF page, so no row is
    // cut and the count matches the "1 of N" in the document box. A document
    // without pages is one picture, sliced into A4 pages.
    const pages = [...doc.querySelectorAll<HTMLElement>('.page')];
    const pdf = new jsPDF({
      unit: 'mm',
      format: 'a4',
      orientation: wide ? 'landscape' : 'portrait',
      compress: true,
    });
    // ADR-338: a report sheet goes in as real text. A letter the PDF's own font
    // does not have (₹, Gujarati) sends the document the picture way below.
    if (
      pages.length > 0 &&
      doc.querySelector('.sheet[data-report]') &&
      pages.every((p) => isPlainText(p.textContent ?? ''))
    ) {
      pages.forEach((page, i) => {
        if (i > 0) pdf.addPage();
        drawPageAsText(pdf, page, MARGIN);
      });
      pdf.save(`${pdfFileName(fileName)}.pdf`);
      return;
    }
    const maxW = PAGE_W - 2 * MARGIN;
    const maxH = PAGE_H - 2 * MARGIN;
    if (pages.length > 0) {
      for (let i = 0; i < pages.length; i++) {
        const canvas = await html2canvas(pages[i]!, { scale: 2, backgroundColor: '#ffffff' });
        const ratio = Math.min(maxW / canvas.width, maxH / canvas.height);
        if (i > 0) pdf.addPage();
        pdf.addImage(
          canvas.toDataURL('image/jpeg', 0.95),
          'JPEG',
          MARGIN,
          MARGIN,
          canvas.width * ratio,
          canvas.height * ratio,
        );
      }
    } else {
      const whole = doc.querySelector<HTMLElement>('.sheet') ?? doc.body;
      // A long register drawn at 2× can pass the browser's canvas limit
      // (~16k px) and come out blank: shrink the scale to stay under it.
      const scale = Math.max(0.5, Math.min(2, 15000 / Math.max(1, whole.scrollHeight)));
      const canvas = await html2canvas(whole, { scale, backgroundColor: '#ffffff' });
      const imgH = (canvas.height * maxW) / canvas.width;
      const img = canvas.toDataURL('image/jpeg', 0.95);
      for (let y = 0, page = 0; y < imgH - 0.5; y += maxH, page++) {
        if (page > 0) pdf.addPage();
        pdf.addImage(img, 'JPEG', MARGIN, MARGIN - y, maxW, imgH);
        // Mask what falls into the margins of this page.
        pdf.setFillColor(255, 255, 255);
        pdf.rect(0, 0, PAGE_W, MARGIN, 'F');
        pdf.rect(0, PAGE_H - MARGIN, PAGE_W, MARGIN, 'F');
      }
    }
    pdf.save(`${pdfFileName(fileName)}.pdf`);
  } finally {
    baseline.remove();
    frame.remove();
  }
}
