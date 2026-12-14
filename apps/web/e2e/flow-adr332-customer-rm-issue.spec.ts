import { expect, test, type Page, type Response } from '@playwright/test';
import { STORAGE_STATE } from './constants';
import { openRowMenu, closeRowMenu } from './row-menu';

// ADR-332 — the store issues a Job-Work Job Card's customer -RM from
// Store › Item Issue Register › New Issue (Customer RM mode), and the JC
// Material tab, the Issue Register and Party GRN › Issue all show it.
//
// TEST stack only (https://innovic-erp.pages.dev). Builds its OWN chain — never
// touches a pre-existing JWSO / JC / PGRN:
//   JWSO (CLI-012, item E2E_RC282-A1, qty 4, Client PO No. "E2E_ADR332_<ts>")
//   → Party GRN receive 4 of E2E_RC282-A1-RM (challan "E2E_DC332_<ts>") → Incoming QC accept 4
//   → hand-raised JW Job Card for that line, qty 4 (remarks "E2E_ ADR-332")
//   → Customer RM issues 2 + 2 (purpose "E2E_ turning", issued to "E2E_ Ramesh").
//
// Resume: E2E_JW=IN-JW-xxxxx E2E_JC=IN-JC-26-xxxxx skips the build steps.
//
// Run (from apps/web):
//   npx playwright test --config=playwright.pages.config.ts e2e/flow-adr332-customer-rm-issue.spec.ts --reporter=list

test.describe.configure({ mode: 'serial' });

const CLIENT_CODE = 'CLI-012';
const CLIENT_NAME = 'E2E_ADR271 Client';
const ITEM_CODE = 'E2E_RC282-A1';
const RM_CODE = `${ITEM_CODE}-RM`;
const QTY = 4;
const TS = Date.now();
const TAG = `E2E_ADR332_${TS}`;
const PURPOSE = 'E2E_ turning';
const ISSUED_TO = 'E2E_ Ramesh';
// Pre-existing TEST cards, opened READ-ONLY.
const SO_JC = 'IN-JC-26-00041'; // Sales-Order card (non-JW)
const OLD_JW_JC_ID = 'c19317f7-b0bb-4a46-b844-1f8ff8d5f156'; // IN-JC-26-00040

const state = {
  jwCode: process.env['E2E_JW'] ?? '',
  grnCode: '',
  jcCode: process.env['E2E_JC'] ?? '',
  jcId: process.env['E2E_JC_ID'] ?? '',
  pmi1: '',
  pmi2: '',
};

const log = (m: string): void => {
  // eslint-disable-next-line no-console
  console.log(`>> ${m}`);
};

async function shot(page: Page, name: string): Promise<void> {
  const path = `test-results/adr332-${name}.png`;
  await page.screenshot({ path, fullPage: true });
  log(`screenshot ${path}`);
}

/** SearchableSelect: type, wait for the option, click it, assert it committed. */
async function pick(page: Page, sel: string, term: string, optText: RegExp): Promise<void> {
  const input = page.locator(sel).first();
  await input.click();
  await input.fill(term);
  const listboxId = await input.getAttribute('aria-controls');
  const opt = (
    listboxId ? page.locator(`#${listboxId} [role="option"]`) : page.getByRole('option')
  )
    .filter({ hasText: optText })
    .first();
  await expect(opt, `option ${optText} for ${sel}`).toBeVisible({ timeout: 30_000 });
  await opt.click();
  await page.waitForTimeout(800);
}

const isPost =
  (path: RegExp) =>
  (r: Response): boolean =>
    r.request().method() === 'POST' && path.test(new URL(r.url()).pathname);

async function codeFrom(r: Response, re: RegExp): Promise<string> {
  const body = await r.text();
  return (body.match(re) ?? [''])[0];
}

// ─────────────────────────────────────────────────────────────── build chain

test('01 — create the JWSO (1 line, qty 4)', async ({ page }) => {
  test.skip(Boolean(state.jwCode), 'resumed');
  await page.goto('/job-work-orders/new', { waitUntil: 'domcontentloaded' });
  await pick(page, '#clientId', CLIENT_CODE, new RegExp(CLIENT_NAME));
  await page.locator('#clientPoNo').fill(TAG);
  await page.locator('#remarks').fill('E2E_ ADR-332 customer RM issue check');
  const due = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  await page.locator('#jwDueDate').fill(due);

  if ((await page.locator('#jwln-ic-0').count()) === 0) {
    await page.getByRole('button', { name: /Add Line/i }).first().click();
  }
  await pick(page, '#jwln-ic-0', ITEM_CODE, new RegExp(ITEM_CODE));
  await page.locator('input[name="lines.0.clientPoLineNo"]').fill('1');
  await page.locator('input[name="lines.0.orderQty"]').fill(String(QTY));
  const rate = page.locator('input[name="lines.0.rate"]');
  if (await rate.count()) await rate.fill('10');
  const lineDue = page.locator('input[name="lines.0.dueDate"]');
  if ((await lineDue.inputValue()) === '') await lineDue.fill(due);

  const resP = page.waitForResponse(isPost(/\/job-work-orders\/?$/), { timeout: 60_000 });
  await page.getByRole('button', { name: /^Save JWSO$/ }).click();
  const res = await resP;
  const code = await codeFrom(res, /IN-JW-\d+/);
  log(`JWSO save → HTTP ${res.status()} ${code}`);
  if (!res.ok()) {
    await shot(page, '01-jwso-error');
    throw new Error(`JWSO save refused: ${(await res.text()).slice(0, 400)}`);
  }
  state.jwCode = code;
  expect(state.jwCode).toMatch(/IN-JW-\d+/);
});

test('02 — Party GRN receive 4 of the -RM, Incoming QC accept 4', async ({ page }) => {
  test.skip(Boolean(state.jcCode), 'resumed');
  await page.goto('/party-grn/new', { waitUntil: 'domcontentloaded' });
  await pick(page, '#pgrn-jwso', state.jwCode, new RegExp(state.jwCode));
  await page.locator('#pgrn-dc').fill(`E2E_DC332_${TS}`);
  await page.locator('#pgrn-remarks').fill(`E2E_ ADR-332 ${state.jwCode}`);
  const recv = page.getByLabel('Received Qty, line 1').first();
  await expect(recv).toBeVisible({ timeout: 30_000 });
  await recv.fill(String(QTY));
  await shot(page, '02a-pgrn-form');

  const resP = page.waitForResponse(isPost(/\/party-grn\/?$/), { timeout: 60_000 });
  await page.getByRole('button', { name: /^Save GRN$/ }).click();
  const res = await resP;
  state.grnCode = await codeFrom(res, /IN-PGRN-\d+|PGRN-\d+/);
  const idm = (await res.text()).match(/"id"\s*:\s*"([0-9a-f-]{36})"/);
  log(`Party GRN save → HTTP ${res.status()} ${state.grnCode}`);
  expect(res.ok(), `Party GRN refused: ${(await res.text()).slice(0, 300)}`).toBe(true);
  expect(idm, 'party GRN id in the response').not.toBeNull();

  await page.goto(`/party-grn/${idm![1]}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Actions' }).first().click();
  await page.getByRole('menuitem', { name: /Incoming QC/ }).click();
  const acc = page.getByLabel('Accepted Qty, line 1').first();
  await expect(acc).toBeVisible({ timeout: 30_000 });
  await acc.fill(String(QTY));
  const qcP = page.waitForResponse((r) => r.request().method() !== 'GET' && /party-grn/.test(r.url()), {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: /^Save QC$/ }).click();
  const qc = await qcP;
  log(`Incoming QC save → HTTP ${qc.status()}`);
  expect(qc.ok(), `QC refused: ${(await qc.text()).slice(0, 300)}`).toBe(true);
  await shot(page, '02b-pgrn-after-qc');
});

test('03 — raise the Job-Work Job Card for the line (qty 4)', async ({ page }) => {
  test.skip(Boolean(state.jcCode), 'resumed');
  await page.goto('/job-cards/new', { waitUntil: 'domcontentloaded' });
  await pick(page, '#jc-source', state.jwCode, new RegExp(state.jwCode));
  const qty = page.locator('#jc-qty');
  await qty.fill(String(QTY));
  await page.locator('#jc-remarks').fill('E2E_ ADR-332');
  await page.waitForTimeout(1500);
  await shot(page, '03a-jc-form');
  const resP = page.waitForResponse(isPost(/\/job-cards\/?$/), { timeout: 60_000 });
  await page.getByRole('button', { name: /^Save Job Card$/ }).click();
  const res = await resP.catch(async (e: unknown) => {
    await shot(page, '03-jc-not-saved');
    throw e;
  });
  const body = await res.text();
  log(`Job Card save → HTTP ${res.status()}`);
  expect(res.ok(), `Job Card refused: ${body.slice(0, 300)}`).toBe(true);
  state.jcCode = (body.match(/IN-JC-\d{2}-\d+/) ?? [''])[0];
  state.jcId = (body.match(/"id"\s*:\s*"([0-9a-f-]{36})"/) ?? ['', ''])[1] ?? '';
  log(`Job Card ${state.jcCode} (${state.jcId})`);
  expect(state.jcCode).toMatch(/IN-JC-\d{2}-\d+/);
});

// ─────────────────────────────────────────────────────────────── the feature

async function openIssueForJc(page: Page): Promise<void> {
  await page.goto('/issue-register/new', { waitUntil: 'domcontentloaded' });
  await pick(page, '#si-jc', state.jcCode, new RegExp(state.jcCode));
}

async function rmRowCells(page: Page): Promise<string> {
  const row = page.locator('tr', { hasText: RM_CODE }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return (await row.innerText()).replace(/\s+/g, ' ').trim();
}

test('1 — Customer RM mode opens for the JW card', async ({ page }) => {
  await openIssueForJc(page);
  await expect(page.getByText('Customer RM to issue', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Items to issue', { exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder(/Add item — type item code/)).toHaveCount(0);
  const cells = await rmRowCells(page);
  log(`Customer RM row: "${cells}"`);
  // Customer RM · Item Name · UOM · Required · Issued · Returned · To Issue · Balance · Issue Qty
  const row = page.locator('tr', { hasText: RM_CODE }).first();
  const td = row.locator('td');
  const n = await td.count();
  const vals = await Promise.all(Array.from({ length: n }, (_, i) => td.nth(i).innerText()));
  log(`cells: ${JSON.stringify(vals)}`);
  expect(vals[0]?.trim()).toBe(RM_CODE);
  expect(vals.slice(3, 8).map((v) => v.trim())).toEqual(['4', '0', '0', '4', '4']);
  await expect(page.locator('tr', { hasText: RM_CODE })).toHaveCount(1);
  await expect(page.getByText('Purpose', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Issued To', { exact: true }).first()).toBeVisible();
  await shot(page, '1-customer-rm-panel');
});

test('2 — refusals, then save 2', async ({ page }) => {
  await openIssueForJc(page);
  const qty = page.getByLabel(`Issue Qty for ${RM_CODE}`);
  await expect(qty).toBeVisible({ timeout: 30_000 });
  await page.getByPlaceholder('…or type a name').fill(ISSUED_TO);
  await qty.fill('2');
  const save = page.getByRole('button', { name: 'Save Issue', exact: true });
  await save.click();
  const alert = page.getByRole('alert');
  await expect(alert.filter({ hasText: /Enter the Purpose/ })).toBeVisible({ timeout: 10_000 });
  log(`no-purpose refusal: "${(await alert.filter({ hasText: /Purpose/ }).first().innerText()).trim()}"`);

  await page.locator('#si-purpose').fill(PURPOSE);
  await qty.fill('5');
  await save.click();
  await expect(alert.filter({ hasText: /more than To Issue 4/ })).toBeVisible({ timeout: 10_000 });
  log(`over-qty refusal: "${(await alert.filter({ hasText: /To Issue/ }).first().innerText()).trim()}"`);
  await shot(page, '2a-over-qty-refused');

  await qty.fill('2');
  const resP = page.waitForResponse(isPost(/\/party-material-issues\/?$/), { timeout: 60_000 });
  await save.click();
  const res = await resP;
  expect(res.ok(), `issue refused: ${(await res.text()).slice(0, 300)}`).toBe(true);
  state.pmi1 = await codeFrom(res, /IN-PMI-\d+/);
  log(`PMI #1 ${state.pmi1}`);
  const toast = page.getByText(new RegExp(`${state.pmi1} — 2 of ${RM_CODE} issued to ${state.jcCode}`));
  await expect(toast).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/issue-register(\?|$)/, { timeout: 15_000 });
  await shot(page, '2b-saved-toast');
});

test('3 — Issue Register row, ⋯ menu, link and search', async ({ page }) => {
  await page.goto('/issue-register', { waitUntil: 'domcontentloaded' });
  const search = page.getByPlaceholder('Search issue, item, JC, SO, name…');
  await search.fill('PMI');
  const row = page.locator('tr', { hasText: state.pmi1 }).first();
  await expect(row, 'search "PMI" finds our issue').toBeVisible({ timeout: 30_000 });
  const text = (await row.innerText()).replace(/\s+/g, ' ');
  log(`register row: "${text}"`);
  expect(text).toContain('Customer RM');
  expect(text).toMatch(/\b2\b/);
  const menu = await openRowMenu(page, row);
  const items = (await menu.getByRole('menuitem').allInnerTexts()).map((s) => s.trim());
  log(`⋯ items: ${JSON.stringify(items)}`);
  expect(items).toEqual(['Open in Customer Material']);
  await closeRowMenu(page);
  await shot(page, '3a-register');

  await row.getByRole('link', { name: state.pmi1 }).click();
  await expect(page).toHaveURL(/\/party-grn\?.*tab=issue/, { timeout: 15_000 });
  expect(decodeURIComponent(page.url())).toContain(state.pmi1);

  // 4 — Party GRN › Issue shows Issued To + Purpose
  const prow = page.locator('tr', { hasText: state.pmi1 }).first();
  await expect(prow).toBeVisible({ timeout: 30_000 });
  const ptext = (await prow.innerText()).replace(/\s+/g, ' ');
  log(`Party GRN › Issue row: "${ptext}"`);
  expect(ptext).toContain(ISSUED_TO);
  expect(ptext).toContain(PURPOSE);
  await shot(page, '4-party-grn-issue');
});

test('5 — JC Material tab shows the customer RM after 2 issued', async ({ page }) => {
  await page.goto(`/job-cards/${state.jcId}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^Material/ }).click();
  const row = page.locator('tr', { hasText: RM_CODE }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const vals = (await row.locator('td').allInnerTexts()).map((v) => v.trim());
  log(`JC Material row: ${JSON.stringify(vals)}`);
  expect(vals.slice(3, 8)).toEqual(['4', '2', '0', '2', '2']);
  await shot(page, '5-jc-material');
  const btn = page.getByRole('link', { name: 'Issue from Store' });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page).toHaveURL(/\/issue-register\/new\?.*jobCardId=/, { timeout: 15_000 });
  await expect(page.getByText('Customer RM to issue', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(`Issue Qty for ${RM_CODE}`)).toBeVisible({ timeout: 30_000 });
});

test('6 — double-click Save books ONE issue; then fully issued', async ({ page, browser }) => {
  // Live check (poll mode, 60 s): a second browser context watching the register.
  const other = await browser.newContext({ storageState: STORAGE_STATE });
  const watch = await other.newPage();
  await watch.goto('/issue-register', { waitUntil: 'domcontentloaded' });
  await expect(watch.locator('tr', { hasText: state.pmi1 }).first()).toBeVisible({ timeout: 30_000 });

  await openIssueForJc(page);
  const qty = page.getByLabel(`Issue Qty for ${RM_CODE}`);
  await expect(qty).toBeVisible({ timeout: 30_000 });
  await page.getByPlaceholder('…or type a name').fill(ISSUED_TO);
  await page.locator('#si-purpose').fill(PURPOSE);
  await qty.fill('2');
  const posts: Response[] = [];
  page.on('response', (r) => {
    if (isPost(/\/party-material-issues\/?$/)(r)) posts.push(r);
  });
  await page.getByRole('button', { name: 'Save Issue', exact: true }).dblclick();
  await expect(page).toHaveURL(/\/issue-register(\?|$)/, { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const codes = await Promise.all(posts.map((r) => codeFrom(r, /IN-PMI-\d+/)));
  log(`POSTs seen: ${posts.length} → statuses ${posts.map((r) => r.status()).join(',')} codes ${codes.join(',')}`);
  const distinct = [...new Set(codes.filter(Boolean))];
  expect(distinct.length, 'exactly one new IN-PMI').toBe(1);
  state.pmi2 = distinct[0] ?? '';

  // Register for this JC shows exactly two Customer RM rows.
  await page.getByPlaceholder('Search issue, item, JC, SO, name…').fill(state.jcCode);
  await page.waitForTimeout(2500);
  const rows = page.locator('tr', { hasText: 'Customer RM' }).filter({ hasText: /IN-PMI-/ });
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  await shot(page, '6a-register-two-rows');

  // Second context: new row without reload, within the 60 s poll.
  const t0 = Date.now();
  await expect(watch.locator('tr', { hasText: state.pmi2 }).first()).toBeVisible({ timeout: 75_000 });
  log(`live check: second context showed ${state.pmi2} after ${Math.round((Date.now() - t0) / 1000)} s (no reload)`);
  await other.close();

  // Fully issued now.
  await openIssueForJc(page);
  await expect(
    page.getByText(new RegExp(`${state.jcCode} already has all 4 pieces of material issued\\.`)),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(`Issue Qty for ${RM_CODE}`)).toHaveCount(0);
  const saveBtn = page.getByRole('button', { name: 'Save Issue', exact: true });
  const saveCount = await saveBtn.count();
  const saveState = saveCount ? ((await saveBtn.isDisabled()) ? 'shown, disabled' : 'shown, ENABLED') : 'not shown';
  log(`Save Issue button on a fully-issued JW card: ${saveState}`);
  expect(saveState === 'not shown' || saveState === 'shown, disabled').toBe(true);
  const vals = (await page.locator('tr', { hasText: RM_CODE }).first().locator('td').allInnerTexts()).map((v) => v.trim());
  log(`row after: ${JSON.stringify(vals)}`);
  expect(vals.slice(3, 8)).toEqual(['4', '4', '0', '0', '0']);
  await shot(page, '6b-fully-issued');
});

test('7 — normal mode: SO card and General list no -RM item', async ({ page }) => {
  await page.goto('/issue-register/new', { waitUntil: 'domcontentloaded' });
  await pick(page, '#si-jc', SO_JC, new RegExp(SO_JC));
  await expect(page.getByText('Items to issue', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Customer RM to issue', { exact: true })).toHaveCount(0);

  async function noRmInPicker(label: string): Promise<void> {
    const add = page.getByPlaceholder(/Add item — type item code or name/).first();
    await add.click();
    await add.fill('-RM');
    await page.waitForTimeout(3500);
    const opts = (await page.getByRole('option').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    log(`${label}: item picker options for "-RM": ${opts.length} → ${JSON.stringify(opts.slice(0, 8))}`);
    expect(opts.filter((o) => /-RM\b/i.test(o)), `${label}: no -RM item offered`).toEqual([]);
    // Control: the picker does list ordinary items.
    await add.fill('E2E');
    await page.waitForTimeout(3500);
    const ctl = await page.getByRole('option').count();
    log(`${label}: control search "E2E" → ${ctl} options`);
    await page.keyboard.press('Escape');
  }
  await noRmInPicker('SO card');
  await shot(page, '7a-so-card-normal');
  await page.getByRole('button', { name: 'General', exact: true }).click();
  await noRmInPicker('General');
  await shot(page, '7b-general-normal');
});

test('8 — read-only: an existing TEST JW card Material tab loads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/job-cards/${OLD_JW_JC_ID}`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: /^Material/ }).click();
  await page.waitForTimeout(4000);
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/Something went wrong|Could not load material/i);
  expect(errors, 'no page errors').toEqual([]);
  const cm = /Customer RM/.test(body);
  log(`old JW card Material tab: loaded, Customer RM table shown=${cm}`);
  await shot(page, '8-old-jw-material');
});

test('99 — summary', () => {
  log(`CHAIN jw=${state.jwCode} grn=${state.grnCode} jc=${state.jcCode} (${state.jcId}) pmi=${state.pmi1},${state.pmi2}`);
});
