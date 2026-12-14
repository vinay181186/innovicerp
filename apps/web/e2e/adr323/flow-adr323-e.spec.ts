import { test, type Page } from '@playwright/test';
// ADR-323 case 6/7 follow-up: does Undo verify on the drawing page save, and does the page refresh?
const SHOT = 'e2e/adr323/shots/';
const LABEL = 'E2E_ADR271-P2/ADR323A';
const REV_ID = '19c87817-54c7-4e73-af9a-5c0e1aa70051';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

async function regState(page: Page): Promise<string> {
  const resP = page.waitForResponse((r) => r.url().includes('/item-revisions/register') && r.status() === 200, { timeout: 60_000 });
  await page.goto('/drawing-register?search=ADR323A', { waitUntil: 'domcontentloaded' });
  const b = (await (await resP).json()) as { items: { label: string; releaseStatus: string; verifiedAt: string | null; updatedAt: string }[] };
  const r = b.items.find((i) => i.label === LABEL);
  return `${r?.releaseStatus} verifiedAt=${r?.verifiedAt} updatedAt=${r?.updatedAt}`;
}
async function openPage(page: Page, q = ''): Promise<void> {
  await page.goto('/drawings/' + REV_ID + q, { waitUntil: 'domcontentloaded' });
  await page.getByText(LABEL).first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(3000);
}
const head = async (page: Page): Promise<string> =>
  flat(await page.locator('body').innerText()).split('Drawing History')[0].slice(-420);

test('06-07 follow-up', async ({ page }) => {
  const net: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/item-revisions/') && r.request().method() === 'POST') net.push(`${r.status()} ${r.url().split('/item-revisions/')[1]}`);
  });
  log('E register now', await regState(page));
  await openPage(page);
  log('E page head (fresh load)', await head(page));
  await page.screenshot({ path: SHOT + '06d-page-fresh.png' });
  if (/✓ Verify…/.test(await page.locator('body').innerText())) {
    await page.getByRole('button', { name: /Verify…/ }).first().click();
    const v = page.locator('[role=dialog],[role=alertdialog]').last();
    await v.waitFor();
    await v.getByText('PDF:').first().waitFor({ timeout: 30_000 });
    await v.getByRole('checkbox').first().check();
    await v.getByRole('button', { name: '✓ Verify' }).click();
    await v.waitFor({ state: 'hidden', timeout: 20_000 });
    await page.waitForTimeout(3000);
    log('E POSTs', net.join(' ; '));
    log('E page head right after VERIFY (no reload)', await head(page));
    await page.screenshot({ path: SHOT + '06g-after-verify-no-reload.png' });
    await page.waitForTimeout(5000);
    log('E page head after verify +5s', await head(page));
    log('E register after verify', await regState(page));
    await openPage(page);
  }
  const status = await page.locator('body').innerText();
  if (/Undo verify/.test(status)) {
    await page.getByRole('button', { name: /Undo verify/ }).first().click();
    const d = page.locator('[role=dialog],[role=alertdialog]').last();
    await d.waitFor();
    await d.locator('textarea').fill('ADR323 undo test two');
    await d.getByRole('button', { name: '↺ Undo verify' }).click();
    await d.waitFor({ state: 'hidden', timeout: 20_000 });
    await page.waitForTimeout(3000);
    log('E POSTs', net.join(' ; '));
    log('E page head right after undo (no reload)', await head(page));
    await page.screenshot({ path: SHOT + '06e-after-undo-no-reload.png' });
    await page.waitForTimeout(5000);
    log('E page head +5s', await head(page));
    await openPage(page);
    log('E page head after reload', await head(page));
    await page.screenshot({ path: SHOT + '06f-after-undo-reload.png' });
    log('E register after', await regState(page));
  }
});
