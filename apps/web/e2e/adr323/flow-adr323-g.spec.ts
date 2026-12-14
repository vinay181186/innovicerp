import { test } from '@playwright/test';
// ADR-323 case 11 re-check: wait for the Configure dialog to finish loading.
const SHOT = 'e2e/adr323/shots/';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

test('11 configure (loaded)', async ({ page }) => {
  await page.goto('/access-control', { waitUntil: 'domcontentloaded' });
  await page.getByRole('row').nth(1).waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await page.getByRole('row').nth(1).getByRole('button', { name: /Actions/ }).first().click();
  await page.getByRole('menuitem', { name: /Configure/ }).first().click();
  const d = page.locator('[role=dialog]').last();
  await d.getByText('Drawing Print button').first().waitFor({ timeout: 90_000 });
  await page.waitForTimeout(1500);
  const t = await d.innerText();
  const i = t.indexOf('Drawing Print button');
  log('C11 around drawing switches', flat(t.slice(Math.max(0, i - 400), i + 400)));
  log('C11 "Drawing Release" present', /Drawing Release/i.test(t), '| Drawing Download', /Drawing Download/i.test(t), '| Drawing Print', /Drawing Print/i.test(t));
  await d.getByText('Drawing Print button').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: SHOT + '11-configure.png' });
});
