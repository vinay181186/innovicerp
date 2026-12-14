import { expect, test } from '@playwright/test';
import { REV, dlg, flat, go, log, rd, shot, wr } from './h';

// Step 12 — verify again, then PRO + Job Card with no warning. Step 9 photo (Item Master) after verify.
test('12 verify again, PRO, JC; 09 item master', async ({ page }) => {
  const s = rd();
  const label = `${s.item}/${REV}`;
  await go(page, '/drawings/' + s.revId);
  await page.getByText(label).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(3000);
  const vbtn = page.getByRole('button', { name: /Verify…/ }).first();
  if (await vbtn.count()) {
    await vbtn.click();
    const d = dlg(page);
    await d.waitFor();
    await d.getByText('PDF:').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    log('12 verify dialog', flat(await d.innerText()));
    await d.getByRole('checkbox').first().check();
    await shot(page, '12a-verify-again-dialog');
    await d.getByRole('button', { name: '✓ Verify' }).click();
    await expect(d).toBeHidden({ timeout: 30_000 });
    await page.waitForTimeout(3000);
  }
  await page.getByRole('button', { name: /Details/ }).first().click().catch(() => undefined);
  await page.waitForTimeout(1500);
  log('12 page', flat(await page.locator('body').innerText()).slice(330, 900));
  await shot(page, '12b-verified-again');

  // Item Master photo (step 9)
  await go(page, '/items/' + s.itemId);
  await page.getByText('Drawing Revs', { exact: true }).first().waitFor({ timeout: 60_000 });
  const t0 = Date.now();
  while (Date.now() - t0 < 40_000 && (await page.getByText('Loading…').count())) await page.waitForTimeout(1000);
  await page.waitForTimeout(2000);
  const g1 = page.getByRole('row').filter({ hasText: 'GUIDE323-DWG' }).first();
  if (await g1.count()) {
    await g1.scrollIntoViewIfNeeded();
    log('9 G1 row', flat(await g1.innerText()));
  } else log('9 no G1 row');
  await shot(page, '09a-item-drawing-revs');

  // PRO + JC
  if (!s.proNo) {
    await go(page, s.proHref ?? `/planning?soId=${s.soUrl.split('/').pop()}`);
    await page.locator('#po-order-qty').waitFor({ timeout: 60_000 });
    await expect(page.locator('#po-route-card')).toBeEnabled({ timeout: 60_000 }).catch(() => undefined);
    await page.waitForTimeout(12_000);
    log('12 PRO note count', await page.getByText(/is Unverified/).count());
    log('12 PRO qty', await page.locator('#po-order-qty').inputValue());
    await page.locator('#po-rm-available').check();
    await page.locator('#po-remarks').fill('GUIDE323 test production order');
    await page.waitForTimeout(800);
    await shot(page, '12c-pro-form-no-warning');
    const btn = page.getByRole('button', { name: /Save Production Order & Create JC/ });
    log('12 save disabled', await btn.isDisabled(), await btn.getAttribute('title'));
    const created = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/production-orders$/.test(new URL(r.url()).pathname),
      { timeout: 120_000 },
    );
    await btn.click();
    const res = await created;
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    log('12 PRO POST', res.status(), JSON.stringify(body).slice(0, 600));
    await page.waitForTimeout(6000);
    log('12 after url', page.url());
    const t = await page.locator('body').innerText();
    const proNo = (/IN-PRO-\d+/.exec(t) ?? [String(body.code ?? '')])[0];
    const jcNo = (/IN-JC-[\d-]+/.exec(t) ?? [''])[0];
    wr({ proNo, jcNo, proUrl: page.url() });
    log('12 PRO page', proNo, jcNo, flat(t).slice(330, 1300));
    await shot(page, '12d-pro-saved');
  }
  const s2 = rd();
  // Job Card
  await go(page, s2.proUrl);
  await page.waitForTimeout(4000);
  const jcLink = page.getByRole('link', { name: /IN-JC-/ }).first();
  if (await jcLink.count()) {
    const jcNo = flat(await jcLink.innerText());
    await jcLink.click();
    await page.waitForTimeout(7000);
    wr({ jcNo, jcUrl: page.url() });
    const t = await page.locator('body').innerText();
    log('12 JC page', page.url(), 'unverified note', /is Unverified/.test(t), flat(t).slice(330, 1100));
    await shot(page, '12e-job-card');
  } else log('12 no JC link on PRO page', flat(await page.locator('body').innerText()).slice(330, 1300));
});
