import { expect, test, type Page, type Locator } from '@playwright/test';
// ADR-323 cases 5 -> 4 -> 6/7 on the test Rev E2E_ADR271-P2/ADR323A (created by flow-adr323-b test 03).
const SHOT = 'e2e/adr323/shots/';
const LABEL = 'E2E_ADR271-P2/ADR323A';
const REV_ID = '19c87817-54c7-4e73-af9a-5c0e1aa70051';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();
type Row = { id: string; label: string; hasFile: boolean; releaseStatus: string; verifiedAt: string | null; verifiedByName: string | null };

async function openRegister(page: Page, q = ''): Promise<Row[]> {
  let body: { items: Row[] } | undefined;
  for (let i = 0; i < 3 && !body; i++) {
    const resP = page.waitForResponse((r) => r.url().includes('/item-revisions/register') && r.status() === 200, { timeout: 60_000 });
    await page.goto('/drawing-register' + q, { waitUntil: 'domcontentloaded' });
    try {
      body = (await (await resP).json()) as { items: Row[] };
    } catch {
      await page.goto('about:blank');
    }
  }
  if (!body) throw new Error('register json unreadable');
  await page.getByRole('columnheader').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  return body.items;
}
const dlg = (page: Page): Locator => page.locator('[role=dialog],[role=alertdialog]').last();
async function myRow(page: Page): Promise<Row | undefined> {
  return (await openRegister(page, '?search=ADR323A')).find((i) => i.label === LABEL);
}
async function menu(page: Page): Promise<Locator> {
  const row = page.getByRole('row').filter({ hasText: LABEL }).first();
  await row.waitFor({ timeout: 30_000 });
  await row.getByRole('button', { name: /Actions/ }).first().click();
  const m = page.getByRole('menu').first();
  await m.waitFor({ timeout: 10_000 });
  return m;
}
const rowCells = async (page: Page): Promise<string> =>
  flat(await page.getByRole('row').filter({ hasText: LABEL }).first().innerText());

test.describe.serial('ADR-323 d', () => {
  test('05 replace on verified', async ({ page }) => {
    const before = await myRow(page);
    log('C5 before', JSON.stringify(before));
    const m = await menu(page);
    log('C5 menu', (await m.getByRole('menuitem').allInnerTexts()).map(flat).join(' | '));
    await m.getByRole('menuitem', { name: /Replace drawing/ }).first().click();
    const d = dlg(page);
    await d.waitFor();
    await page.waitForTimeout(1500);
    log('C5 dialog text', flat(await d.innerText()));
    const warn = d.getByText(/Verified/).first();
    if (await warn.count()) {
      log('C5 warn colour', await warn.evaluate((e) => {
        const s = getComputedStyle(e);
        const p = getComputedStyle(e.parentElement as Element);
        return `${s.color} bg ${s.backgroundColor} parent ${p.backgroundColor} border ${p.borderColor}`;
      }));
    }
    const fileBox = d.locator('input[type=file]').first();
    await fileBox.setInputFiles('e2e/adr323/ADR323A-drawing-v2.pdf');
    await page.waitForTimeout(1000);
    await expect(fileBox).toBeEnabled({ timeout: 90_000 });
    await page.waitForTimeout(1000);
    log('C5 upload error shown', await d.getByText(/Could not upload/).count());
    const reason = d.locator('textarea').first();
    if (await reason.count()) await reason.fill('ADR323 test replace with v2');
    await page.screenshot({ path: SHOT + '05a-replace-dialog.png' });
    await d.getByRole('button', { name: /Replace drawing/ }).last().click();
    await expect(d).toBeHidden({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    const after = await myRow(page);
    log('C5 after', JSON.stringify(after));
    log('C5 row cells', await rowCells(page));
    await page.screenshot({ path: SHOT + '05b-after-replace.png' });
  });

  test('04 verify', async ({ page }) => {
    await myRow(page);
    const m = await menu(page);
    await m.getByRole('menuitem', { name: /Verify/ }).first().click();
    const d = dlg(page);
    await d.waitFor();
    await page.waitForTimeout(400);
    log('C4 dialog right after open', flat(await d.innerText()));
    await d.getByText('PDF:').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    log('C4 dialog text', flat(await d.innerText()));
    const btn = d.getByRole('button', { name: '✓ Verify' });
    log('C4 tick count', await d.getByRole('checkbox').count(), 'verify disabled before tick', await btn.isDisabled());
    await page.screenshot({ path: SHOT + '04a-verify-dialog.png' });
    if (!(await btn.isDisabled())) {
      await btn.click();
      await page.waitForTimeout(1500);
      log('C4 clicked without tick: dialog open', await d.isVisible(), flat(await d.innerText()).slice(-160));
      await page.screenshot({ path: SHOT + '04b-verify-without-tick.png' });
    }
    await d.getByRole('checkbox').first().check();
    log('C4 verify disabled after tick', await btn.isDisabled());
    await btn.click();
    await expect(d).toBeHidden({ timeout: 20_000 });
    await page.waitForTimeout(2000);
    log('C4 after', JSON.stringify(await myRow(page)));
    log('C4 row cells', await rowCells(page));
    await page.screenshot({ path: SHOT + '04c-verified-row.png' });
  });

  test('06-07 drawing page', async ({ page }) => {
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    const btns = async (): Promise<string> =>
      (await page.locator('main button, main a.btn').allInnerTexts()).map(flat).filter(Boolean).join(' | ');
    const strip = async (): Promise<string> => {
      const s = page.getByText(/^Unverified — /).first();
      if (!(await s.count())) return 'none';
      return (await s.innerText()) + ' :: ' + (await s.evaluate((e) => {
        let el: Element | null = e;
        for (let i = 0; i < 4 && el; i++) {
          const bg = getComputedStyle(el).backgroundColor;
          if (bg && bg !== 'rgba(0, 0, 0, 0)') return `color ${getComputedStyle(e).color} bg ${bg}`;
          el = el.parentElement;
        }
        return `color ${getComputedStyle(e).color}`;
      }));
    };
    await page.goto('/drawings/' + REV_ID, { waitUntil: 'domcontentloaded' });
    await page.getByText(LABEL).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(3000);
    log('C6 VERIFIED buttons', await btns());
    log('C6 tabs', (await page.getByRole('tab').allInnerTexts()).map(flat).join(' | '));
    log('C6 correction text', await page.getByText(/correction/i).count(), 'strip', await strip());
    await page.screenshot({ path: SHOT + '06a-page-verified.png' });
    // C7 undo verify — reason too short, then valid
    await page.getByRole('button', { name: /Undo verify/ }).first().click();
    let d = dlg(page);
    await d.waitFor();
    await d.locator('textarea').fill('abcd');
    await d.getByRole('button', { name: '↺ Undo verify' }).click();
    await page.waitForTimeout(1500);
    log('C7 undo 4-letter reason: still open', await d.isVisible(), flat(await d.innerText()).slice(-160));
    await page.screenshot({ path: SHOT + '07a-undo-short.png' });
    await d.locator('textarea').fill('ADR323 undo test');
    await d.getByRole('button', { name: '↺ Undo verify' }).click();
    await expect(d).toBeHidden({ timeout: 20_000 });
    await page.waitForTimeout(2500);
    log('C6 UNVERIFIED buttons', await btns(), 'strip', await strip());
    await page.screenshot({ path: SHOT + '06b-page-unverified.png' });
    // C7 obsolete — short reason, then Cancel (do not obsolete)
    await page.getByRole('button', { name: /Mark Obsolete/ }).first().click();
    d = dlg(page);
    await d.waitFor();
    await d.locator('textarea').fill('abcd');
    await d.getByRole('button', { name: 'Mark Obsolete' }).click();
    await page.waitForTimeout(1500);
    log('C7 obsolete 4-letter reason: still open', await d.isVisible(), flat(await d.innerText()).slice(-160));
    await page.screenshot({ path: SHOT + '07b-obsolete-short.png' });
    await d.getByRole('button', { name: 'Cancel' }).click();
    // C6 ?upload=1
    await page.goto('/drawings/' + REV_ID + '?upload=1', { waitUntil: 'domcontentloaded' });
    await page.getByText(LABEL).first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(4000);
    const dd = page.locator('[role=dialog],[role=alertdialog]');
    log('C6 upload=1 dialogs', await dd.count(), (await dd.count()) ? flat(await dd.last().innerText()).slice(0, 140) : '', 'url', page.url());
    await page.screenshot({ path: SHOT + '06c-upload-param.png' });
    log('C6 crash', await page.getByText(/Something went wrong/i).count(), 'pageerrors', errs.join(' ; ') || 'none');
  });
});
