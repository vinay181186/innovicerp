import { expect, test, type Page } from '@playwright/test';
import { DIR, REV, dlg, flat, go, log, pickIn, rd, shot, wr } from './h';

// Steps 3-6a — Home Design checks; New Route Card message; upload from the link; message gone.
async function saveState(page: Page): Promise<string> {
  const out: string[] = [];
  for (const n of ['Save', 'Save & Submit']) {
    const b = page.getByRole('button', { name: n, exact: true });
    if (await b.count())
      out.push(`${n}: disabled=${await b.first().isDisabled()} title="${await b.first().getAttribute('title')}"`);
  }
  return out.join(' ; ');
}
async function waitChecked(page: Page): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    const t = (await page.getByRole('button', { name: 'Save', exact: true }).first().getAttribute('title')) ?? '';
    if (!/^Checking /.test(t)) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(1500);
}

test('03 home + 04-06 route card', async ({ page, context }) => {
  const s = rd();
  // Step 3 — Home › Design department
  await go(page, '/');
  await page.waitForTimeout(4000);
  await page.getByText('Design', { exact: true }).last().click();
  await page.waitForTimeout(8000);
  const home = await page.locator('body').innerText();
  for (const k of ['Open lines with no drawing PDF', 'Drawing Revs to verify']) log('home design has', k, home.includes(k));
  log('home design text', flat(home).slice(0, 1500));
  await shot(page, '03a-home-design');

  // Step 4 — New Route Card
  await go(page, '/route-cards/new');
  await page.locator('#rc-item').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  expect(await pickIn(page.locator('#rc-item'), s.item, s.item)).toBe(true);
  await page.locator('#rc-drawing-rev').waitFor({ timeout: 15_000 });
  await page.locator('#rc-drawing-rev').fill(REV);
  await waitChecked(page);
  const alert = page.getByRole('alert').filter({ hasText: /drawing file|Drawing Register/i }).first();
  log('rc alert', (await alert.count()) ? flat(await alert.innerText()) : 'NONE');
  log('rc save', await saveState(page));
  await shot(page, '04a-rc-no-pdf');

  // Step 5 — Click here to upload it → new tab
  const up = page.getByRole('link', { name: 'Click here to upload it' }).first();
  const [tab] = await Promise.all([context.waitForEvent('page'), up.click()]);
  await tab.waitForLoadState('domcontentloaded');
  const d = tab.locator('[role=dialog],[role=alertdialog]').last();
  await d.waitFor({ timeout: 60_000 });
  await tab.waitForTimeout(3000);
  log('tab url', tab.url(), 'dialog', flat(await d.innerText()).slice(0, 300));
  await tab.screenshot({ path: DIR + 'shots/05a-upload-dialog.png' });
  await d.locator('input[type=file]').first().setInputFiles(DIR + 'GUIDE323-drawing-G1.pdf');
  await tab.waitForTimeout(1500);
  const fileBox = d.locator('input[type=file]').first();
  await expect(fileBox).toBeEnabled({ timeout: 90_000 });
  await tab.waitForTimeout(1500);
  log('dialog after pick', flat(await d.innerText()).slice(0, 300));
  await tab.screenshot({ path: DIR + 'shots/05b-upload-picked.png' });
  await d.getByRole('button', { name: /Upload drawing/ }).last().click();
  await expect(d).toBeHidden({ timeout: 60_000 });
  await tab.waitForTimeout(5000);
  const tb = await tab.locator('body').innerText();
  log('drawing page after upload', flat(tb).slice(0, 700));
  await tab.screenshot({ path: DIR + 'shots/05c-drawing-page-uploaded.png' });

  // Step 6a — back to the Route Card tab: message should go by itself
  await page.bringToFront();
  await page.waitForTimeout(6000);
  let a2 = page.getByRole('alert').filter({ hasText: /drawing file|Drawing Register/i });
  log('rc alert after upload (no click)', await a2.count(), 'View drawing', await page.getByText('View drawing').count());
  if (await a2.count()) {
    await page.waitForTimeout(10_000);
    a2 = page.getByRole('alert').filter({ hasText: /drawing file|Drawing Register/i });
    log('rc alert after +10s', await a2.count(), 'View drawing', await page.getByText('View drawing').count());
  }
  log('rc save', await saveState(page));
  await shot(page, '06a-rc-pdf-found');
  wr({ rcTabNote: 'checked' });

  // Look at the operation row (not saved here)
  await page.getByRole('button', { name: /\+ Add Operation/ }).first().click();
  await page.waitForTimeout(1500);
  const opRow = page.locator('tr').filter({ has: page.locator('#rc-mach-0') }).first();
  log('op row inputs', await opRow.locator('input,select').evaluateAll((els) =>
    els.map((e) => `${e.tagName}#${e.id} ph=${e.getAttribute('placeholder')} aria=${e.getAttribute('aria-label')}`).join(' | '),
  ));
  await shot(page, '06x-rc-op-row');
  void dlg;
});
