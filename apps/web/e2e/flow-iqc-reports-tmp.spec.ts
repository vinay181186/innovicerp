/* TEMPORARY - ADR-372 check. Removed at the end of the run. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';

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

async function combo(page: Page, sel: string, search: string, want: RegExp) {
  const b = page.locator(sel);
  await b.click();
  await b.fill(search);
  const o = page.getByRole('option').filter({ hasText: want }).first();
  await o.waitFor();
  await o.click();
}
async function newItem(page: Page, code: string, name: string, pt: 'buy' | 'make') {
  await page.goto('/items/new', { waitUntil: 'domcontentloaded' });
  await page.locator('#name').waitFor();
  await page.waitForTimeout(1500);
  if (await page.locator('#code').isEditable()) await page.locator('#code').fill(code);
  await page.locator('#name').fill(name);
  await page.locator('#uom').selectOption('NOS');
  await page.locator('#itemType').selectOption('component');
  await page.locator('#procurementType').selectOption(pt);
  await snap(page, 'item-' + pt);
  await page.getByRole('button', { name: /Save|Create/ }).last().click();
  await expect(page).not.toHaveURL(/items\/new/);
}

test('s1 items', async ({ page }) => {
  const t = String(Date.now()).slice(-6);
  const buy = `E2E-ADR372-B${t}`;
  const make = `E2E-ADR372-M${t}`;
  await newItem(page, buy, 'E2E_ADR372 bought part', 'buy');
  await newItem(page, make, 'E2E_ADR372 outsourced part', 'make');
  ws({ buy, make });
  log(buy + ' ' + make);
});

test('s2 so', async ({ page }) => {
  const s = rs();
  await page.goto('/sales-orders/new', { waitUntil: 'domcontentloaded' });
  await page.locator('#clientPoNo').waitFor();
  const c = page.getByPlaceholder(/customer|client/i).first();
  await c.click();
  await c.fill('E2E_ADR271');
  await page.getByRole('option').filter({ hasText: 'CLI-012' }).first().click();
  await page.locator('#clientPoNo').fill('E2E_ADR372-' + Date.now());
  await page.locator('#remarks').fill('E2E_ ADR-372 several Incoming QC reports');
  const lines = [[s.buy!, '20'], [s.make!, '4']] as const;
  for (const [i, [code, qty]] of lines.entries()) {
    if (i > 0 && !(await page.locator('#soln-ic-' + i).count()))
      await page.getByRole('button', { name: /Add Line/i }).first().click();
    await combo(page, '#soln-ic-' + i, code, new RegExp(code));
    await page.getByLabel(`Drawing Rev, line ${i + 1}`).fill('0');
    await page.getByLabel(`POL, line ${i + 1}`).fill(String((i + 1) * 10));
    await page.getByPlaceholder('Qty', { exact: true }).nth(i).fill(qty);
    await page.getByPlaceholder('₹ Rate').nth(i).fill('10');
  }
  await snap(page, 'so');
  await page.getByRole('button', { name: /Save SO/ }).last().click();
  try {
    await expect(page).toHaveURL(/sales-orders\/[0-9a-f]{8}-/);
  } finally {
    await snap(page, 'so2');
  }
  await page.waitForTimeout(2500);
  const so = /(IN-)?SO-\d+/.exec(await page.locator('body').innerText())![0];
  ws({ so, soId: page.url().split('/').pop()! });
  log(so);
});

test('s3 look planning', async ({ page }) => {
  const s = rs();
  await page.goto('/planning', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.locator('#content').getByPlaceholder(/Search/i).first().fill(s.so!);
  await page.waitForTimeout(2500);
  await snap(page, 'plan1');
  await page.locator('#content').getByText(s.so!).first().click();
  await page.waitForTimeout(3000);
  log(page.url());
  await snap(page, 'plan2');
  for (const b of await page.getByRole('button', { name: /^Actions for line/ }).all()) {
    await b.click();
    await page.waitForTimeout(500);
    log('MENU ' + (await page.getByRole('menuitem').allInnerTexts()).join(' | '));
    await page.keyboard.press('Escape');
  }
});

const planUrl = () => `/planning?page=1&soId=${rs().soId}`;
async function lineMenu(page: Page, n: number, item: RegExp) {
  await page.goto(planUrl(), { waitUntil: 'domcontentloaded' });
  const b = page.getByRole('button', { name: /^Actions for line/ }).nth(n - 1);
  await b.click();
  await page.getByRole('menuitem', { name: item }).first().click();
  await page.waitForTimeout(1500);
}
async function makePo(page: Page, prCode: string, qty: string, key: string) {
  const prId = rs()[key + 'PrId'];
  await page.goto('/purchase-orders/from-pr' + (prId ? '?prId=' + prId : ''), { waitUntil: 'domcontentloaded' });
  await page.locator('#pof-code').waitFor();
  await page.waitForTimeout(3000);
  if (key === 'buy') await page.locator('#pof-type').selectOption('standard').catch(() => log('type not set'));
  await combo(page, '#pof-vendor', 'VND-004', /VND-004/);
  await page.locator('#pof-delivery-days').fill('14');
  if (!prId) await combo(page, '#pof-pr-0', prCode, new RegExp(prCode));
  await page.waitForTimeout(1500);
  await page.locator('#pof-remarks').fill('E2E_ ADR-372 ' + key);
  await page.getByLabel('Qty, line 1', { exact: true }).fill(qty);
  await page.getByLabel('Rate, line 1', { exact: true }).fill('10');
  await snap(page, 'po-' + key);
  await page.getByRole('button', { name: /^Save PO/ }).last().click();
  try {
    await expect(page).toHaveURL(/purchase-orders\/[0-9a-f-]{36}$/);
  } finally {
    await snap(page, 'po2-' + key);
  }
  await page.waitForTimeout(2500);
  const body = await page.locator('#content').innerText();
  const code = /IN-[A-Z]*PO-\d+/.exec(body)?.[0] ?? '';
  ws({ [key + 'Po']: code, [key + 'PoId']: page.url().split('/').pop()! });
  log(code);
  const ap = page.getByRole('button', { name: /^Approve/ });
  if (await ap.count()) {
    await ap.first().click();
    await page.waitForTimeout(1000);
    const c = page.getByRole('button', { name: 'Approve PO' });
    if (await c.count()) await c.last().click();
    await page.waitForTimeout(2500);
    log('approved clicked');
  }
}
test('s4 raise PR and PO', async ({ page }) => {
  const pr = rs().buyPr!;
  await makePo(page, pr, '20', 'buy');
});
test('s5 full outsource plan', async ({ page }) => {
  await lineMenu(page, 2, /Edit plan/);
  await snap(page, 'fo1');
  const sv = page.getByRole('button', { name: /^Save Plan$/ });
  await page.locator('#edit-plan-type').selectOption('full_outsource');
  await combo(page, '#plan-fo-vend', 'VND-004', /VND-004/);
  await page.getByPlaceholder(/Complete machining/).fill('E2E_ADR372 coating');
  await page.getByPlaceholder('0.00').first().fill('5');
  await snap(page, 'fo3');
  await sv.last().click();
  await page.waitForTimeout(4000);
  await snap(page, 'fo4');
  await page.goto(planUrl(), { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Actions for line/ }).nth(1).click();
  await page.waitForTimeout(700);
  log('MENU ' + (await page.getByRole('menuitem').allInnerTexts()).join(' | '));
  await snap(page, 'fo5');
});

async function grn(page: Page, qty: string, tag: string) {
  const s = rs();
  if (s['g' + tag]) return;
  await page.goto('/goods-receipt-notes/new?poId=' + s.buyPoId, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const box = page.locator('#purchaseOrderId');
  await box.waitFor();
  const r = page.getByLabel('Received, line 1', { exact: true });
  if (!(await r.count())) await combo(page, '#purchaseOrderId', s.buyPo!, new RegExp(s.buyPo!));
  await r.fill(qty);
  await page.locator('#remarks').fill('E2E_ADR372 case ' + tag);
  await page.getByRole('button', { name: /Save GRN/ }).last().click();
  await expect(page).toHaveURL(/goods-receipt-notes\/[0-9a-f-]{36}$/);
  await page.waitForTimeout(1500);
  const code = /IN-GRN-\d+/.exec(await page.locator('#content').innerText())?.[0] ?? '';
  ws({ ['g' + tag]: code, ['g' + tag + 'Id']: page.url().split('/').pop()! });
  log(`case ${tag}: ${code} qty ${qty}`);
}
test('s6 grns', async ({ page }) => {
  for (const [t, q] of [['1', '2'], ['2', '3'], ['3', '2'], ['4', '1'], ['5', '1'], ['6', '1'], ['7', '2'], ['8', '2']]) await grn(page, q!, t!);
});
test('s7 plan menu', async ({ page }) => {
  await page.goto(planUrl(), { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Actions for line/ }).nth(1).click();
  await page.waitForTimeout(800);
  log('MENU ' + (await page.getByRole('menuitem').allInnerTexts()).join(' | '));
  await page.keyboard.press('Escape');
  await page.locator('#content').getByText(/PLN-\d+/).first().click();
  await page.waitForTimeout(3000);
  log(page.url());
  await snap(page, 'pln');
});
test('s8 plan edit', async ({ page }) => {
  await page.goto('/plans/8e47c58b-447c-4a85-b42b-6f6efecdfe24/edit', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const sel = page.locator('#content select');
  for (const x of await sel.all()) log('SELECT ' + (await x.getAttribute('id')) + ' ' + (await x.locator('option').allInnerTexts()).join('/').slice(0, 120));
  await page.locator('#content select').filter({ hasText: 'Full Outsource' }).first().selectOption('full_outsource');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: D + '/ped.png', fullPage: true });
  for (const x of await page.locator('#content input').all()) log('INPUT ' + (await x.getAttribute('id')) + ' ' + (await x.getAttribute('placeholder')) + ' = ' + (await x.inputValue()));
});
