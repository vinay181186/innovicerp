import { test } from '@playwright/test';
import { REV, flat, go, log, openRegister, rd, shot, wr } from './h';

// Steps 2-3 — Drawing Register row for the new Rev; Home Design checks. Nothing saved.
test('02 register + 03 home', async ({ page }) => {
  const s = rd();
  const label = `${s.item}/${REV}`;
  const rows = await openRegister(page, '?search=' + encodeURIComponent(s.item));
  const r = rows.find((x) => x.label === label);
  log('register row json', JSON.stringify(r));
  if (r) wr({ revId: r.id, itemId: r.itemId });
  const row = page.getByRole('row').filter({ hasText: label }).first();
  await row.waitFor({ timeout: 30_000 });
  log('row text', flat(await row.innerText()));
  await shot(page, '02a-register-row');
  await row.getByRole('button', { name: /Actions/ }).first().click();
  const m = page.getByRole('menu').first();
  await m.waitFor({ timeout: 10_000 });
  log('menu', (await m.getByRole('menuitem').allInnerTexts()).map(flat).join(' | '));
  const v = m.getByRole('menuitem', { name: /Verify/ }).first();
  log('verify aria-disabled', await v.getAttribute('aria-disabled'), 'title', await v.getAttribute('title'));
  await v.hover();
  await page.waitForTimeout(1200);
  log('menu text', flat(await m.innerText()));
  await shot(page, '02b-register-menu');
  await page.keyboard.press('Escape');

  // Step 3 — Home
  await go(page, '/');
  await page.waitForTimeout(8000);
  const body = await page.locator('body').innerText();
  for (const k of ['Open lines with no drawing PDF', 'Drawing Revs to verify', 'Drawing to verify']) {
    log('home has', k, body.includes(k));
  }
  const chk = page.getByText('Open lines with no drawing PDF').first();
  if (await chk.count()) {
    await chk.scrollIntoViewIfNeeded();
    const box = chk.locator('xpath=ancestor::*[self::section or self::div][2]');
    log('check box text', flat(await box.innerText()).slice(0, 600));
    await shot(page, '03a-home-check');
    // open the check's own list, if there is a link
    const link = box.getByRole('link', { name: /View all|Open lines/ }).first();
    if (await link.count()) {
      await link.click();
      await page.waitForTimeout(6000);
      log('check list url', page.url());
      const t = await page.locator('body').innerText();
      log('check list has SO', t.includes(s.soNo), 'has item', t.includes(s.item));
      const mine = page.getByRole('row').filter({ hasText: s.soNo }).first();
      if (await mine.count()) {
        await mine.scrollIntoViewIfNeeded();
        log('my row', flat(await mine.innerText()));
      }
      await shot(page, '03b-check-list');
    }
  } else {
    await shot(page, '03a-home-check', true);
  }
});
