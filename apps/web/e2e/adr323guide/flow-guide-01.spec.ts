import { expect, test } from '@playwright/test';
import { DIR, DNO, REV, flat, go, log, makePdf, openRegister, pickIn, rd, shot, wr } from './h';

// Step 1 — new Sales Order with Drawing No. + Rev G1 (no drawing file box).
const ITEM = process.env.GUIDE_ITEM ?? 'RVC-ITM-01';

test('01 sales order', async ({ page }) => {
  await makePdf(page, 'GUIDE323 drawing G1', DIR + 'GUIDE323-drawing-G1.pdf');
  await makePdf(page, 'GUIDE323 drawing G1 v2', DIR + 'GUIDE323-drawing-G1-v2.pdf');
  if (rd().soNo) {
    log('SO already made', rd().soNo);
    return;
  }
  const pre = await openRegister(page, '?search=' + encodeURIComponent(ITEM));
  log('pre register rows', pre.map((r) => `${r.label} ${r.releaseStatus} file=${r.hasFile}`).join(' | '));
  expect(pre.find((r) => r.label === `${ITEM}/${REV}`), 'Rev G1 must be new').toBeUndefined();

  await go(page, '/sales-orders/new');
  await page.locator('#soln-ic-0').waitFor({ timeout: 60_000 });
  const cust = page.getByPlaceholder(/Type customer code or name/).first();
  await cust.click();
  await cust.fill('Nova');
  const opt = page.getByText(/CLI-006 — Nova Precision Industries/).first();
  await opt.waitFor({ timeout: 30_000 });
  await opt.click();
  await page.waitForTimeout(800);
  await page.locator('#clientPoNo').fill('GUIDE323-01');
  const due = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  await page.locator('#soDueDate').fill(due);
  expect(await pickIn(page.locator('#soln-ic-0'), ITEM, ITEM), 'item in picker').toBe(true);
  await page.getByLabel('Drawing Rev, line 1').fill(REV);
  await page.getByLabel('Drawing No., line 1').fill(DNO);
  await page.getByLabel('POL, line 1').fill('1');
  await page.getByPlaceholder('Qty', { exact: true }).first().fill('10');
  await page.getByLabel('Remarks, line 1').fill('GUIDE323 test line');
  await page.getByLabel('Drawing No., line 1').click();
  await page.waitForTimeout(3000);
  const body = await page.locator('body').innerText();
  log('file inputs', await page.locator('input[type=file]').count(), 'Drawing File text', /Drawing File/i.test(body));
  const line = page.getByRole('row').filter({ has: page.locator('#soln-ic-0') }).first();
  if (await line.count()) log('line text', flat(await line.innerText()).slice(0, 300));
  await line.scrollIntoViewIfNeeded().catch(() => undefined);
  await shot(page, '01a-so-form');
  await shot(page, '01a-so-form-full', true);
  const saveBtn = page.getByRole('button', { name: /^Save SO$/ });
  log('save disabled', await saveBtn.isDisabled(), await saveBtn.getAttribute('title'));
  await saveBtn.click();
  await expect(page).toHaveURL(/sales-orders\/[0-9a-f]{8}-/, { timeout: 60_000 });
  await page.waitForTimeout(4000);
  const txt = await page.locator('body').innerText();
  const soNo = (/IN-SO-[\d-]+/.exec(txt) ?? [''])[0];
  wr({ soNo, soUrl: page.url(), item: ITEM, due });
  log('SO saved', soNo, page.url());
  await shot(page, '01b-so-saved');
  await shot(page, '01b-so-saved-full', true);
});
