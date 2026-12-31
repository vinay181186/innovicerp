/* TEMPORARY - ADR-372 check. Removed at the end of the run. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { type Locator, type Page, expect, test } from '@playwright/test';

const D = process.env.IQC_DIR!;
const SF = D + '/state.json';
const rs = (): Record<string, string> =>
  existsSync(SF) ? JSON.parse(readFileSync(SF, 'utf8')) : {};
const ws = (p: Record<string, string>) =>
  writeFileSync(SF, JSON.stringify({ ...rs(), ...p }, null, 1));
const log = (m: string) => console.log('>> ' + m);
const snap = (page: Page, n: string) => page.screenshot({ path: `${D}/${n}.png` });

function watch(page: Page) {
  page.setDefaultTimeout(30_000);
  page.on('console', (m) => {
    if (m.type() === 'error') log('CONSOLE ' + m.text().slice(0, 250));
  });
  page.on('pageerror', (e) => log('PAGEERROR ' + e.message.slice(0, 250)));
  page.on('response', (r) => {
    if (r.status() >= 400)
      log(`HTTP ${r.status()} ${r.request().method()} ${r.url().slice(0, 140)}`);
  });
}
test.beforeEach(({ page }) => watch(page));

const L: Record<string, string> = {
  '1': '9e2673e1-d11b-4fa4-adf8-775e1ad3324d',
  '2': 'b9c380a1-4e27-4c5b-93d9-41efb32c3feb',
  '3': 'a77579cc-ba8d-421c-bb6f-55815773a3d2',
  '4': '3c5f8875-ed7a-4687-835f-78e08632c56e',
  '5': 'e58ce523-b4ee-4a07-9760-20347ab0fe64',
  '6': '8afd141c-8dba-4f87-80fe-145611c513d8',
  '7': '3a5f1a79-9480-46da-b9bf-ae673baed106',
  '8': 'e1ce11d5-7a2d-4370-9b1b-86e88051e9a9',
};
const pdf = (name: string) => {
  const t = `BT /F1 18 Tf 20 100 Td (${name}) Tj ET`;
  const o = [
    '%PDF-1.4',
    '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
    `4 0 obj<</Length ${t.length}>>stream`,
    t,
    'endstream endobj',
    '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
    'trailer<</Root 1 0 R>>',
    '%%EOF',
  ];
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(o.join('\n')) };
};
const dlg = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Submit Inspection' });
const submit = (page: Page) => dlg(page).getByRole('button', { name: /Submit Inspection/ });
async function openQc(page: Page, c: string, base = '/incoming-qc') {
  await page.goto(`${base}?line=${L[c] ?? c}`, { waitUntil: 'domcontentloaded' });
  await submit(page).waitFor();
  await page.waitForTimeout(800);
}
async function qty(page: Page, a: string, d = '0', h = '0') {
  const n = dlg(page).locator('input[type="number"]');
  await n.nth(0).fill(a);
  await n.nth(1).fill(d);
  await n.nth(2).fill(h);
}
async function attach(page: Page, names: string[]) {
  const before = await dlg(page).getByText('✓ Attached').count();
  await dlg(page).locator('input[type="file"]').setInputFiles(names.map(pdf));
  await expect(dlg(page).getByText('✓ Attached')).toHaveCount(before + names.length);
}
const posts: string[] = [];
function countPosts(page: Page) {
  posts.length = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /incoming-qc\/.*inspect/.test(r.url()))
      posts.push(r.postData() ?? '');
  });
}
async function save(page: Page) {
  await submit(page).click();
  await expect(dlg(page)).toHaveCount(0);
}
const alerts = async (page: Page) =>
  (await dlg(page).getByRole('alert').allInnerTexts()).join(' | ');

async function openAll(page: Page, b: Locator, n: number) {
  const url = page.url();
  await expect(b).toHaveText(new RegExp(`Reports \\(${n}\\)`));
  await b.click();
  const m = page
    .getByRole('dialog')
    .filter({ hasText: `Reports (${n})` })
    .last();
  const items = m.locator('button', { hasText: '📄' });
  await expect(items).toHaveCount(n);
  log('pop-up order: ' + (await items.allInnerTexts()).join(' > ').replace(/\n/g, ' '));
  await snap(page, 'popup-' + n);
  for (let i = 0; i < n; i++) {
    const name = (await items.nth(i).getAttribute('title'))!;
    await items.nth(i).click();
    const pv = page.getByRole('dialog').last();
    await expect(pv).toContainText(name);
    const view = pv.locator('iframe,embed,object,canvas,img').first();
    await expect(view).toBeVisible();
    await page.waitForTimeout(900);
    await snap(page, 'preview-' + name);
    log('opened ' + name + ' in ' + (await view.evaluate((e) => e.tagName)));
    await pv.getByRole('button', { name: /close/i }).first().click();
    await page.waitForTimeout(400);
  }
  expect(page.url()).toBe(url);
  await m.getByRole('button', { name: /close/i }).first().click();
}
async function completed(page: Page, code: string, n: number, base = '/incoming-qc') {
  await page.goto(`${base}?search=${code}`, { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('button', { name: /^Completed/ })
    .or(page.getByRole('tab', { name: /^Completed/ }))
    .first()
    .click();
  const row = page.locator('tbody tr').filter({ hasText: code }).first();
  await row.waitFor();
  const b = row.locator('button', { hasText: /Report/ });
  if (n && !(await b.count())) {
    log('Report column not on screen, tick it in Columns');
    await page.getByRole('button', { name: /^Columns/ }).click();
    await page.getByRole('checkbox', { name: 'Report', exact: true }).or(page.locator('[data-f="cb:report"]')).first().click();
    await snap(page, 'columns');
    await page.keyboard.press('Escape');
    await b.first().waitFor();
  }
  log(`${base} Completed ${code} report cell: "${(await b.allInnerTexts()).join('|')}"`);
  await snap(page, `done-${code}`);
  if (n > 1) await openAll(page, b.first(), n);
}
async function grnPages(page: Page, id: string, tag: string, n: number) {
  await page.goto('/goods-receipt-notes/' + id, { waitUntil: 'domcontentloaded' });
  await page.locator('button.dt-exp').first().click();
  const b = page.locator('#content').locator('button', { hasText: '📄 Report' }).first();
  await b.waitFor();
  await snap(page, `grn-${tag}`);
  await openAll(page, b, n);
  await page.goto('/goods-receipt-notes/' + id + '/edit', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const more = page.locator('#content').getByRole('button', { name: /More/ });
  if (await more.count()) await more.first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${D}/grnedit-${tag}.png`, fullPage: true });
  const t = await page.locator('#content').innerText();
  const vals = await page
    .locator('#content input')
    .evaluateAll((e) => e.map((x) => (x as HTMLInputElement).value));
  log(
    'GRN edit names: ' +
      JSON.stringify(t.split('\n').filter((v) => v.includes('.pdf'))) +
      JSON.stringify(vals.filter((v) => v.includes('.pdf'))),
  );
}

test.use({ viewport: { width: 1600, height: 900 } });
test('v1 completed lists', async ({ page }) => {
  const s = rs();
  await page.goto(`/incoming-qc?search=${s.g1}`, { waitUntil: 'domcontentloaded' });
  for (const [k, n] of [['g1', 2], ['g2', 3], ['g3', 2], ['g6', 2], ['g7', 2], ['g8', 2], ['g4', 0]] as const)
    await completed(page, s[k]!, n);
});
test('v2 grn pages', async ({ page }) => {
  await grnPages(page, rs().g1Id!, '1', 2);
  await grnPages(page, rs().g2Id!, '2', 3);
});
test('v3 stale third try', async ({ page, context }) => {
  const c = await context.newPage();
  watch(c);
  await openQc(page, '5');
  await openQc(c, '5');
  for (const [n, p] of [['A', page], ['stale', c]] as const) {
    await qty(p, '1');
    await attach(p, [`c5-${n}.pdf`]);
  }
  await c.route('**/qc-history/**', (r) => r.abort());
  await c.route('**/incoming-qc/**', (r) => (r.request().method() === 'GET' ? r.abort() : r.continue()));
  await save(page);
  await c.waitForTimeout(1500);
  log('stale form still open: ' + (await dlg(c).count()));
  if (await dlg(c).count()) {
    await submit(c).click();
    await c.waitForTimeout(2500);
    log('stale submit: ' + ((await dlg(c).count()) ? await alerts(c) : 'form closed'));
  }
  await snap(c, 'stale');
});
test('v4 so status', async ({ page }) => {
  await page.goto('/qc-docs?view=status&search=' + rs().so, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await snap(page, 'st1');
  log((await page.locator('#content tbody tr').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).join('\n   ').slice(0, 500));
  const row = page.locator('#content tbody tr').filter({ hasText: rs().buy! }).first();
  await row.locator('td').nth(4).click();
  const h = page.getByText('Incoming Material QC');
  await expect(h).toBeVisible();
  const g = page.locator('table.innovic-table tbody tr').filter({ hasText: 'IN-GRN-000' });
  for (const r of await g.all()) {
    const t = (await r.innerText()).replace(/\s+/g, ' ');
    if (!t.includes('IN-SO')) log('  ' + t);
  }
  await snap(page, 'st2');
  const b = g.filter({ hasText: rs().g2! }).last().locator('button', { hasText: 'Reports (3)' });
  await openAll(page, b, 3);
  await expect(h).toBeVisible();
  log('row still open after the pop-up');
  await row.locator('td').nth(4).click();
  await expect(h).toHaveCount(0);
  log('second click closed the row');
});
test('v5 so 79', async ({ page }) => {
  await page.goto('/qc-docs?view=status&search=IN-SO-00079', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const row = page.locator('#content tbody tr').filter({ hasText: 'E2E-ADR371' }).first();
  await row.locator('td').nth(4).click();
  await page.waitForTimeout(1000);
  for (const h of ['Incoming Material QC', 'TPI (Third Party', '📄 QC Documents']) log(h + ': ' + (await page.getByText(h).count()));
  await snap(page, 'st79');
  const b = page.locator('button', { hasText: /Reports \(\d+\)/ });
  if (await b.count()) await openAll(page, b.first(), Number(/\d+/.exec(await b.first().innerText())![0]));
  log('open after pop-up: ' + (await page.getByText('TPI (Third Party').count()));
  await row.locator('td').nth(4).click();
  await page.waitForTimeout(500);
  log('after second click: ' + (await page.getByText('TPI (Third Party').count()));
});
test('v6 regression forms', async ({ page }) => {
  await page.goto('/qc-call-register', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const row = page.locator('tbody tr').filter({ hasText: /IN-JC-/ }).filter({ has: page.getByRole('button', { name: 'Actions' }) }).first();
  log('row ' + (await row.innerText()).replace(/\s+/g, ' '));
  await row.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Inspect' }).click();
  await page.waitForTimeout(2000);
  const d = page.getByRole('dialog').last();
  const f = d.locator('input[type="file"]');
  log(`in-process form: file boxes ${await f.count()} multiple=${await f.first().getAttribute('multiple')} button=` + (await d.locator('button', { hasText: 'Attach' }).allInnerTexts()).join('|'));
  await snap(page, 'proc');
  await page.goto('/incoming-qc', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const pr = page.locator('tbody tr').filter({ hasText: /PGRN-/ }).first();
  log('row ' + (await pr.innerText()).replace(/\s+/g, ' '));
  await pr.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Inspect' }).click();
  await page.waitForTimeout(2000);
  const e = page.getByRole('dialog').last();
  log('Party GRN pop-up: file boxes ' + (await e.locator('input[type="file"]').count()) + ' text report=' + /report/i.test(await e.innerText()));
  await snap(page, 'pgrn');
});
test('v7 activity log', async ({ page }) => {
  await page.goto('/activity-log', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.locator('#content').getByPlaceholder(/Search/i).first().fill(rs().g1!);
  await page.waitForTimeout(3000);
  for (const t of await page.locator('#content tbody tr').allInnerTexts()) log('LOG ' + t.replace(/\s+/g, ' ').slice(0, 260));
  await snap(page, 'log');
});
