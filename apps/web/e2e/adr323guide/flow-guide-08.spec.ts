import { test } from '@playwright/test';
import { DIR, REV, dlg, flat, go, log, pickIn, rd, shot } from './h';

// Step 12 JC photo + step 13 extra checks. Nothing is saved here.
test('12 JC photo + 13 extras', async ({ page, context }) => {
  const s = rd();
  const label = `${s.item}/${REV}`;
  // Job Card
  await go(page, s.proUrl);
  const open = page.getByRole('button', { name: /Open Job Card/ }).or(page.getByRole('link', { name: /Open Job Card/ })).first();
  await open.waitFor({ timeout: 60_000 });
  await open.click();
  await page.waitForURL(/job-cards\/[0-9a-f]{8}-/, { timeout: 60_000 });
  await page.getByText(s.jcNo).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(6000);
  const jt = await page.locator('body').innerText();
  log('JC', page.url(), 'unverified note', /is Unverified/.test(jt), flat(jt).slice(330, 1000));
  await shot(page, '12e-job-card');

  // 13a — Undo verify needs a reason of 5+ letters
  await go(page, '/drawings/' + s.revId);
  await page.getByText(label).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /Undo verify/ }).first().click();
  const d = dlg(page);
  await d.waitFor();
  await d.locator('textarea').fill('abcd');
  await d.getByRole('button', { name: '↺ Undo verify' }).click();
  await page.waitForTimeout(1500);
  log('13a still open', await d.isVisible(), flat(await d.innerText()));
  await shot(page, '13a-undo-short-reason');
  await d.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(1000);

  // 13b — New Route Card with a Rev that is not in the register
  await go(page, '/route-cards/new');
  await page.locator('#rc-item').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await pickIn(page.locator('#rc-item'), s.item, s.item);
  await page.locator('#rc-drawing-rev').fill('G9');
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    const t = (await page.getByRole('button', { name: 'Save', exact: true }).first().getAttribute('title')) ?? '';
    if (!/^Checking /.test(t)) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(2000);
  const al = page.getByRole('alert').filter({ hasText: /Drawing Register|drawing file/i }).first();
  log('13b alert', (await al.count()) ? flat(await al.innerText()) : 'NONE');
  await shot(page, '13b-rc-rev-not-in-register');
  const add = page.getByRole('link', { name: 'Click here to add it' }).first();
  if (await add.count()) {
    const [tab] = await Promise.all([context.waitForEvent('page'), add.click()]);
    await tab.waitForLoadState('domcontentloaded');
    const nd = tab.locator('[role=dialog],[role=alertdialog]').filter({ hasText: 'New Drawing Rev' }).last();
    await nd.waitFor({ timeout: 60_000 });
    await tab.waitForTimeout(8000);
    await nd.getByText('New Drawing Rev', { exact: true }).first().click().catch(() => undefined);
    await tab.waitForTimeout(1500);
    log('13b new tab', tab.url(), 'item', await tab.locator('#ndr-item').inputValue().catch(() => 'n/a'), 'rev', await tab.locator('#ndr-rev').inputValue().catch(() => 'n/a'));
    log('13b dialog', flat(await nd.innerText()).slice(0, 400));
    await tab.screenshot({ path: DIR + 'shots/13c-new-drawing-rev-prefilled.png' });
    await tab.close();
  }

  // 13c — register filters
  await go(page, '/drawing-register');
  await page.getByRole('columnheader').first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  const selects = await page.locator('select').evaluateAll((els) =>
    els.map((e) => `${e.id}|${e.getAttribute('aria-label')}|${Array.from((e as HTMLSelectElement).options).map((o) => o.value + '=' + o.text).join(',')}`),
  );
  log('13c selects', selects.join(' ;; '));
  await page.getByLabel('PDF', { exact: true }).selectOption('no');
  await page.waitForTimeout(4000);
  log('13c url pdf', page.url(), flat(await page.locator('body').innerText()).slice(330, 700));
  await shot(page, '13d-filter-pdf-missing');
  await go(page, '/drawing-register?status=verified&search=' + encodeURIComponent(s.item));
  await page.getByRole('columnheader').first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(4000);
  log('13c url status', page.url(), flat(await page.locator('body').innerText()).slice(330, 900));
  await shot(page, '13e-filter-status-verified');
});
