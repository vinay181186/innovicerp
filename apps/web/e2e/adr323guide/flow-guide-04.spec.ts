import { expect, test } from '@playwright/test';
import { REV, dlg, flat, go, log, pickIn, rd, shot, wr } from './h';

// Step 6 — Route Card with the PDF now in the register: save, submit, approve. Step 7 — Approvals.
test('06 route card save + 07 approvals', async ({ page }) => {
  const s = rd();
  if (!s.rcNo) {
    await go(page, '/route-cards/new');
    await page.locator('#rc-item').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    expect(await pickIn(page.locator('#rc-item'), s.item, s.item)).toBe(true);
    await page.locator('#rc-drawing-rev').fill(REV);
    await page.getByText('View drawing').first().waitFor({ timeout: 45_000 });
    await page.waitForTimeout(1500);
    log('alerts', await page.getByRole('alert').filter({ hasText: /drawing file|Drawing Register/i }).count());
    await page.getByRole('button', { name: /\+ Add Operation/ }).first().click();
    await page.waitForTimeout(800);
    const mach = page.locator('#rc-mach-0');
    await mach.click();
    await mach.fill('');
    await shot(page, '06a2-rc-view-drawing');
    const opt = page.getByText('cnc-1 — turning', { exact: true }).first();
    await opt.waitFor({ timeout: 30_000 });
    log('machine option', flat(await opt.innerText()));
    await opt.click();
    await page.waitForTimeout(600);
    await page.getByPlaceholder('od turn, mill, drill…').first().fill('Turning');
    await page.getByPlaceholder('min').first().fill('5');
    await page.locator('#rc-remarks').fill('GUIDE323 test route card');
    await page.waitForTimeout(1000);
    const sb = page.getByRole('button', { name: 'Save & Submit', exact: true });
    log('save&submit disabled', await sb.isDisabled(), await sb.getAttribute('title'));
    await shot(page, '06b-rc-ready');
    await sb.click();
    await page.waitForURL(/route-cards\/[0-9a-f]{8}-/, { timeout: 60_000 });
    await page.waitForTimeout(4000);
    const t = await page.locator('body').innerText();
    const rcNo = (/IN-RC-\d+/.exec(t) ?? [''])[0];
    wr({ rcNo, rcUrl: page.url() });
    log('RC saved', rcNo, page.url(), flat(t).slice(0, 600));
    await shot(page, '06c-rc-submitted');
  }
  const s2 = rd();
  await go(page, s2.rcUrl);
  await page.getByText('Operation Sequence').first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  const ap = page.getByRole('button', { name: /Approve$/ }).first();
  log('approve buttons', await ap.count());
  if (await ap.count()) {
    await ap.click();
    const d = dlg(page);
    await d.waitFor();
    await page.waitForTimeout(800);
    log('approve dialog', flat(await d.innerText()));
    await shot(page, '06d-rc-approve-dialog');
    await d.getByRole('button', { name: 'Approve' }).last().click();
    await expect(d).toBeHidden({ timeout: 30_000 });
    await page.waitForTimeout(3000);
  }
  log('RC page', flat(await page.locator('body').innerText()).slice(0, 700));
  await shot(page, '06e-rc-approved');

  // Step 7 — Home › Approvals
  await go(page, '/approvals');
  await page.waitForTimeout(6000);
  const rows = page.getByRole('row').filter({ hasText: 'Drawing to verify' }).filter({ hasText: `${s.item}/${REV}` });
  log('my drawing-to-verify rows', await rows.count());
  if (await rows.count()) {
    const r0 = rows.first();
    await r0.scrollIntoViewIfNeeded();
    log('row', flat(await r0.innerText()));
    log('row buttons', (await r0.locator('button,a').allInnerTexts()).map(flat).join(' | '), 'checkbox', await r0.getByRole('checkbox').count());

  } else {
    log('all drawing rows', await page.getByRole('row').filter({ hasText: 'Drawing to verify' }).count());
    const sb = page.getByPlaceholder(/Search/).first();
    if (await sb.count()) {
      await sb.fill(s.item);
      await page.waitForTimeout(3000);
    }
  }
  await shot(page, '07a-approvals');
});
