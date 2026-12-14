import { test, type Page } from '@playwright/test';
// ADR-323 cases 8 + 9 re-check with long waits for the Drawing Register look-up. Nothing saved.
const SHOT = 'e2e/adr323/shots/';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

async function pickIn(page: Page, sel: string, code: string): Promise<boolean> {
  const box = page.locator(sel);
  await box.click();
  await box.fill(code);
  const opt = page.getByRole('option').filter({ hasText: code }).first();
  try {
    await opt.waitFor({ timeout: 30_000 });
  } catch {
    return false;
  }
  await opt.click();
  return true;
}
async function saveTitle(page: Page): Promise<string> {
  const b = page.getByRole('button', { name: 'Save', exact: true }).first();
  return `disabled=${await b.isDisabled()} title="${await b.getAttribute('title')}"`;
}
/** Wait until the Route Card Save is no longer "Checking …" (max 45 s); returns seconds waited. */
async function waitChecked(page: Page): Promise<number> {
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    const t = (await page.getByRole('button', { name: 'Save', exact: true }).first().getAttribute('title')) ?? '';
    if (!/^Checking /.test(t)) break;
    await page.waitForTimeout(1000);
  }
  return Math.round((Date.now() - t0) / 1000);
}
async function rc(page: Page, code: string, rev: string): Promise<void> {
  await page.goto('/route-cards/new', { waitUntil: 'domcontentloaded' });
  await page.locator('#rc-item').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  if (!(await pickIn(page, '#rc-item', code))) throw new Error('item not in picker ' + code);
  await page.locator('#rc-drawing-rev').waitFor({ timeout: 15_000 });
  await page.locator('#rc-drawing-rev').fill(rev);
  log('C8', `${code}/${rev}`, 'look-up took ~s', await waitChecked(page));
  await page.waitForTimeout(1000);
}
const alertText = async (page: Page): Promise<string> => {
  const a = page.getByRole('alert').filter({ hasText: /Drawing Register|drawing file/i });
  return (await a.count()) ? flat(await a.first().innerText()) : 'NONE';
};

test.describe.serial('ADR-323 f', () => {
  test('08 route card (long wait)', async ({ page, context }) => {
    // (a) TRC-PART/1 — register row with a PDF (make item)
    await rc(page, 'TRC-PART', '1');
    log('C8a alert', await alertText(page), '| View drawing', await page.getByText('View drawing').count(), '| save', await saveTitle(page));
    log('C8a identity', flat(await page.locator('form').first().innerText()).slice(0, 260));
    await page.screenshot({ path: SHOT + '08a-rc-with-pdf.png' });
    // (b) RVC-ITM-01/3 — in register, no PDF
    await rc(page, 'RVC-ITM-01', '3');
    log('C8b alert', await alertText(page), '| save', await saveTitle(page));
    await page.screenshot({ path: SHOT + '08b-rc-no-pdf.png' });
    // (c) RVC-ITM-01/ADR323ZZ — not in register
    await rc(page, 'RVC-ITM-01', 'ADR323ZZ');
    log('C8c alert', await alertText(page), '| save', await saveTitle(page));
    await page.screenshot({ path: SHOT + '08c-rc-not-in-register.png' });
    const add = page.getByRole('link', { name: 'Click here to add it' });
    if (await add.count()) {
      const [tab] = await Promise.all([context.waitForEvent('page'), add.first().click()]);
      await tab.waitForLoadState('domcontentloaded');
      const d = tab.locator('[role=dialog],[role=alertdialog]').filter({ hasText: 'New Drawing Rev' }).last();
      await d.waitFor({ timeout: 30_000 });
      await tab.waitForTimeout(10_000);
      await d.getByText('New Drawing Rev', { exact: true }).first().click(); // move focus off the item box
      await tab.waitForTimeout(1500);
      log('C8c new tab url', tab.url());
      log('C8c dialog item box value', await tab.locator('#ndr-item').inputValue().catch(() => 'n/a'), '| rev', await tab.locator('#ndr-rev').inputValue());
      log('C8c dialog text', flat(await d.innerText()).slice(0, 300));
      await tab.screenshot({ path: SHOT + '08c2-add-tab.png' });
      await tab.close();
    } else log('C8c no add link');
  });

  test('09 SO + JWSO (long wait)', async ({ page }) => {
    for (const f of [
      { url: '/sales-orders/new', item: '#soln-ic-0', rev: () => page.getByLabel('Drawing Rev, line 1'), shot: '09a-so-new.png' },
      { url: '/job-work-orders/new', item: '#jwln-ic-0', rev: () => page.getByPlaceholder('Drawing Rev').first(), shot: '09b-jwso-new.png' },
    ]) {
      await page.goto(f.url, { waitUntil: 'domcontentloaded' });
      await page.locator(f.item).waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2000);
      const files = page.locator('input[type=file]');
      const n = await files.count();
      const labels: string[] = [];
      for (let i = 0; i < n; i++) {
        labels.push(
          await files.nth(i).evaluate((e) => {
            const id = e.id;
            const lab = id ? document.querySelector(`label[for="${id}"]`)?.textContent : null;
            let p: Element | null = e.parentElement;
            for (let k = 0; k < 4 && p && !(p.textContent ?? '').trim(); k++) p = p.parentElement;
            return `id=${id} label=${lab ?? ''} near="${(p?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)}"`;
          }),
        );
      }
      log('C9', f.url, 'file inputs:', labels.join(' || '));
      await pickIn(page, f.item, 'E2E_ADR271-P2');
      await f.rev().fill('ADR323A');
      await f.rev().blur();
      const t0 = Date.now();
      while (Date.now() - t0 < 45_000 && (await page.getByText(/checking E2E_ADR271-P2\/ADR323A/i).count())) await page.waitForTimeout(1000);
      await page.waitForTimeout(1500);
      log('C9', f.url, 'look-up ~s', Math.round((Date.now() - t0) / 1000), 'View drawing', await page.getByText('View drawing').count());
      const row = page.getByRole('row').filter({ has: page.locator(f.item) }).first();
      const rowTxt = (await row.count()) ? flat(await row.innerText()) : flat(await page.locator('form').first().innerText()).slice(0, 400);
      log('C9', f.url, 'line', rowTxt.slice(0, 300));
      log('C9', f.url, 'chip words on line', /\b(UNVERIFIED|VERIFIED|Unverified|Verified|Under Review|Released)\b/.test(rowTxt));
      await page.screenshot({ path: SHOT + f.shot, fullPage: true });
    }
  });

  test('12b item detail, ECR detail, approvals history', async ({ page }) => {
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    const crash = async (): Promise<number> => page.getByText(/Something went wrong/i).count();
    await page.goto('/items/762c71d7-3a25-471b-bd59-877f3d7af005', { waitUntil: 'domcontentloaded' });
    await page.getByText('Drawing Revs', { exact: true }).first().waitFor({ timeout: 60_000 }).catch(() => undefined);
    await page.waitForTimeout(4000);
    const panel = page.locator('.panel').filter({ hasText: 'Drawing Revs' }).first();
    log('C12 item detail crash', await crash(), 'Drawing Revs panel', await page.getByText('Drawing Revs', { exact: true }).count(), (await panel.count()) ? flat(await panel.innerText()).slice(0, 300) : '');
    await page.screenshot({ path: SHOT + '12-item-detail.png', fullPage: true });
    await page.goto('/ecrs', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row').nth(1).waitFor({ timeout: 60_000 }).catch(() => undefined);
    await page.waitForTimeout(3000);
    const link = page.locator('a[href^="/ecrs/"]').first();
    if (await link.count()) {
      const href = await link.getAttribute('href');
      await page.goto(href ?? '/ecrs', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(8000);
      log('C12 ecr detail', href, 'crash', await crash());
      await page.screenshot({ path: SHOT + '12-ecr-detail.png' });
    } else log('C12 ECR list rows', await page.getByRole('row').count(), 'no detail link');
    await page.goto('/approvals', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Show').waitFor({ timeout: 60_000 });
    await page.getByLabel('Show').selectOption('approved');
    await page.waitForTimeout(6000);
    log('C12 approvals history crash', await crash(), 'rows', await page.getByRole('row').count());
    log('C12 pageerrors', errs.join(' ; ') || 'none');
  });
});
