import { expect, test, type Page } from '@playwright/test';
import { DIR, REV, dlg, flat, go, log, rd, shot, wr } from './h';

// Steps 8-10 — Verify from Approvals; Item Master Drawing Revs; Replace drawing on a Verified Rev.
async function waitViewer(page: Page): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < 25_000 && (await page.getByText('Opening drawing…').count())) await page.waitForTimeout(1000);
  await page.waitForTimeout(1500);
}
const head = async (page: Page): Promise<string> =>
  flat(await page.locator('body').innerText()).split('Pop-ups')[0].slice(330, 1000);

test('08 verify, 09 item master, 10 replace', async ({ page }) => {
  const s = rd();
  const label = `${s.item}/${REV}`;
  // Step 8 — from Approvals
  await go(page, '/approvals');
  const row = page.getByRole('row').filter({ hasText: 'Drawing to verify' }).filter({ hasText: label }).first();
  await row.waitFor({ timeout: 60_000 });
  await row.getByText('Open drawing to verify').first().click();
  await page.waitForURL(/\/drawings\//, { timeout: 30_000 });
  await page.getByText(label).first().waitFor({ timeout: 30_000 });
  await waitViewer(page);
  log('8 drawing page', await head(page));
  await shot(page, '08a-drawing-page');
  await page.getByRole('button', { name: /Verify…/ }).first().click();
  let d = dlg(page);
  await d.waitFor();
  await d.getByText('PDF:').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  const vb = d.getByRole('button', { name: '✓ Verify' });
  log('8 dialog', flat(await d.innerText()), '| verify disabled before tick', await vb.isDisabled());
  log('8 open-pdf link', (await d.getByRole('link').allInnerTexts()).map(flat).join(' | '));
  await shot(page, '08b-verify-dialog-before-tick');
  await d.getByRole('checkbox').first().check();
  log('8 verify disabled after tick', await vb.isDisabled());
  await shot(page, '08c-verify-dialog-ticked');
  await vb.click();
  await expect(d).toBeHidden({ timeout: 30_000 });
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: /Details/ }).first().click().catch(() => undefined);
  await page.waitForTimeout(1500);
  log('8 after verify', await head(page));
  await shot(page, '08d-verified');

  // Step 9 — Item Master › item detail
  await go(page, '/items/' + s.itemId);
  await page.getByText('Drawing Revs', { exact: true }).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(4000);
  const panel = page.locator('.panel').filter({ hasText: 'Drawing Revs' }).first();
  const g1 = page.getByRole('row').filter({ hasText: /\bG1\b/ }).first();
  if (await g1.count()) {
    await g1.scrollIntoViewIfNeeded();
    log('9 G1 row', flat(await g1.innerText()));
  }
  if (await panel.count()) log('9 panel', flat(await panel.innerText()).slice(0, 500));
  await shot(page, '09a-item-drawing-revs');

  // Step 10 — Replace drawing on the Verified Rev
  await go(page, '/drawings/' + s.revId);
  await page.getByText(label).first().waitFor({ timeout: 30_000 });
  await waitViewer(page);
  await page.getByRole('button', { name: /Replace drawing/ }).first().click();
  d = dlg(page);
  await d.waitFor();
  await page.waitForTimeout(1500);
  log('10 dialog', flat(await d.innerText()));
  await d.locator('input[type=file]').first().setInputFiles(DIR + 'GUIDE323-drawing-G1-v2.pdf');
  await page.waitForTimeout(1500);
  await expect(d.locator('input[type=file]').first()).toBeEnabled({ timeout: 90_000 });
  const reason = d.locator('textarea').first();
  if (await reason.count()) await reason.fill('GUIDE323 new drawing v2 from customer');
  await page.waitForTimeout(800);
  log('10 dialog filled', flat(await d.innerText()));
  await shot(page, '10a-replace-dialog');
  await d.getByRole('button', { name: /Replace drawing/ }).last().click();
  await expect(d).toBeHidden({ timeout: 60_000 });
  await page.waitForTimeout(5000);
  await waitViewer(page);
  log('10 after replace', await head(page));
  await shot(page, '10b-after-replace');
  wr({ replaced: 'yes' });
});
