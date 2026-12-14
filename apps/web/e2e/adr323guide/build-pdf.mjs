// Builds Drawing_Register_Verify_Test_Guide.pdf from guide-content.mjs + shots/*.png.
// Run from apps/web:  node e2e/adr323guide/build-pdf.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { cover, overview, steps, problems, data } from './guide-content.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const img = (name) => {
  const p = path.join(here, 'shots', name + '.png');
  if (!fs.existsSync(p)) throw new Error('missing shot ' + name);
  return 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// **bold** in plain text
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

const css = `
@page { size: A4; margin: 12mm 12mm 14mm 12mm; }
* { box-sizing: border-box; }
body { font-family: 'Segoe UI', Arial, sans-serif; color: #1d2433; font-size: 10.5pt; margin: 0; }
.page { page-break-after: always; }
.page:last-child { page-break-after: auto; }
h1 { font-size: 24pt; margin: 0 0 6px; color: #0b3d91; }
h2 { font-size: 15pt; margin: 0 0 8px; color: #0b3d91; border-bottom: 2px solid #0b3d91; padding-bottom: 4px; }
h3 { font-size: 11pt; margin: 10px 0 4px; }
.sub { color: #555; font-size: 11pt; margin-bottom: 18px; }
.lead { font-size: 11.5pt; line-height: 1.5; }
.box { border: 1px solid #c9d2e3; border-radius: 6px; padding: 10px 14px; margin: 12px 0; background: #f7f9fc; }
.chips { display: flex; gap: 10px; margin-top: 8px; }
.chip { flex: 1; border-radius: 6px; padding: 8px 10px; font-size: 10pt; line-height: 1.35; }
.chip b { display: inline-block; padding: 1px 8px; border-radius: 4px; margin-bottom: 4px; letter-spacing: .5px; }
.or { background: #fff4e6; border: 1px solid #f59f00; } .or b { background: #fff0d6; color: #b35c00; border: 1px solid #f59f00; }
.gr { background: #ebfbee; border: 1px solid #2f9e44; } .gr b { background: #d3f9d8; color: #1b6e2c; border: 1px solid #2f9e44; }
.rd { background: #fff5f5; border: 1px solid #e03131; } .rd b { background: #ffe3e3; color: #b01e1e; border: 1px solid #e03131; }
.flow { display: flex; align-items: stretch; gap: 4px; margin: 14px 0 6px; }
.fbox { flex: 1; border: 2px solid #0b3d91; border-radius: 6px; padding: 8px 6px; text-align: center; font-weight: 700; font-size: 10pt; background: #eef3fc; }
.fbox small { display: block; font-weight: 400; font-size: 8.5pt; color: #444; margin-top: 4px; line-height: 1.3; }
.arrow { align-self: center; font-size: 16pt; color: #0b3d91; }
table.t { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin-top: 8px; }
table.t th, table.t td { border: 1px solid #c9d2e3; padding: 5px 7px; text-align: left; vertical-align: top; }
table.t th { background: #eef3fc; }
.step-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 6px; }
.num { background: #0b3d91; color: #fff; border-radius: 50%; width: 30px; height: 30px; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13pt; flex: none; }
.title { font-size: 14pt; font-weight: 700; color: #0b3d91; }
.where { color: #666; font-size: 9.5pt; margin-left: auto; }
.shot { width: 100%; border: 1px solid #9aa7bd; border-radius: 4px; display: block; margin: 4px 0 2px; }
.fig { margin: 0 0 4px; width: 100%; }
.clip { overflow: hidden; border: 1px solid #9aa7bd; border-radius: 4px; margin: 4px 0 2px; }
.fig.half { width: 49.3%; display: inline-block; vertical-align: top; }
.fig.half + .fig.half { margin-left: 1%; }
.cap { font-size: 8.5pt; color: #666; margin-bottom: 6px; }
.cols { display: flex; gap: 14px; margin-top: 4px; }
.cols > div { flex: 1; }
ol, ul { margin: 2px 0 0 18px; padding: 0; } li { margin: 1px 0; line-height: 1.35; }
.result { border: 1.5px solid #333; border-radius: 4px; padding: 5px 10px; margin-top: 8px; font-size: 10pt; display: flex; gap: 22px; }
.result span.n { color: #666; flex: 1; border-bottom: 1px dotted #999; }
.warn { background: #fff4e6; border-left: 4px solid #f59f00; padding: 6px 10px; margin-top: 6px; font-size: 9.5pt; }
.foot { position: fixed; bottom: -8mm; left: 0; right: 0; text-align: center; font-size: 8pt; color: #888; }
`;

function stepHtml(s) {
  const shots = s.shots
    .map((x) => `<figure class="fig${x.half ? ' half' : ''}">${x.crop ? `<div class="clip" style="aspect-ratio:1440/${Math.round(900 * (x.crop[1] - x.crop[0]))}"><img src="${img(x.name)}" style="width:100%;display:block;margin-top:-${(x.crop[0] * 62.5).toFixed(2)}%"></div>` : `<img class="shot" src="${img(x.name)}">`}<figcaption class="cap">${esc(x.cap)}</figcaption></figure>`)
    .join('');
  return `<section class="page">
  <div class="step-head"><span class="num">${s.n}</span><span class="title">${esc(s.title)}</span><span class="where">${esc(s.where ?? '')}</span></div>
  ${shots}
  <div class="cols">
    <div><h3>Do this:</h3><ol>${s.doThis.map((x) => `<li>${md(x)}</li>`).join('')}</ol></div>
    <div><h3>You should see:</h3><ul>${s.see.map((x) => `<li>${md(x)}</li>`).join('')}</ul></div>
  </div>
  ${s.note ? `<div class="warn">${md(s.note)}</div>` : ''}
  <div class="result"><b>Result:</b> <span>☐ OK</span> <span>☐ Problem</span> <span class="n">Note:</span></div>
</section>`;
}

const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>
<div class="foot">Drawing Register — Step-by-Step Test Guide · TEST site innovic-erp.pages.dev · 27-11-2026</div>
<section class="page">${cover}</section>
<section class="page">${overview}</section>
${steps.map(stepHtml).join('\n')}
<section class="page">${problems}${data}</section>
</body></html>`;

fs.writeFileSync(path.join(here, 'guide.html'), html);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
const out = path.join(here, 'Drawing_Register_Verify_Test_Guide.pdf');
await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log('PDF written', out);
