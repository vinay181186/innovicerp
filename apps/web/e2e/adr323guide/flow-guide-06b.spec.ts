import { test } from '@playwright/test';
import { dlg, flat, go, log, rd, shot, wr } from './h';

// Diagnostic, nothing saved: is the orange Unverified note shown on Plan pop-up / new PRO form?
test('11b unverified note check', async ({ page }) => {
  const s = rd();
  const net: string[] = [];
  page.on('response', async (r) => {
    const u = r.url();
    if (u.includes('/item-revisions/lookup') || /\/item-revisions\/[0-9a-f-]{36}$/.test(u)) {
      let b = '';
      try {
        b = JSON.stringify(await r.json()).slice(0, 220);
      } catch {
        /* */
      }
      net.push(`${r.status()} ${u.split('/item-revisions')[1]} ${b}`);
    }
  });
  await go(page, '/planning?soId=' + s.soUrl.split('/').pop());
  const line = page.locator('tr').filter({ has: page.getByRole('button', { name: /^Actions for line/ }) }).first();
  await line.waitFor({ timeout: 60_000 });
  log('line', flat(await line.innerText()));
  await line.getByRole('button', { name: /^Actions for line/ }).first().click();
  const m = page.getByRole('menu').first();
  await m.waitFor({ timeout: 10_000 });
  const items = (await m.getByRole('menuitem').allInnerTexts()).map(flat);
  log('line menu', items.join(' | '));
  const planItem = m.getByRole('menuitem', { name: /^Plan \d/ }).first();
  if ((await planItem.count()) && (await planItem.getAttribute('aria-disabled')) !== 'true') {
    await planItem.click();
    const d = dlg(page);
    await d.waitFor({ timeout: 20_000 });
    await page.waitForTimeout(15_000);
    log('plan modal note count', await d.getByText(/is Unverified/).count());
    log('plan modal text', flat(await d.innerText()).slice(0, 300));
    await shot(page, '11f-plan-modal-recheck');
    await d.getByRole('button', { name: 'Cancel' }).first().click();
  } else {
    // plan menu items like "PLN-0023 · Create PRO" — list them
    await page.keyboard.press('Escape');
  }
  log('lookups (plan)', net.join(' ;; ') || 'none');
  net.length = 0;
  // the plan id: from the PRO link in the page
  const proLink = page.getByRole('link', { name: /Create Production Order/ }).first();
  log('create PRO link count', await proLink.count(), (await proLink.count()) ? await proLink.getAttribute('href') : '');
  if (await proLink.count()) {
    const href = (await proLink.getAttribute('href')) ?? '';
    wr({ proHref: href });
    await go(page, href);
  } else {
    await line.getByRole('button', { name: /^Actions for line/ }).first().click();
    const m2 = page.getByRole('menu').first();
    await m2.waitFor();
    log('menu again', (await m2.getByRole('menuitem').allInnerTexts()).map(flat).join(' | '));
    const pro = m2.getByRole('menuitem', { name: /Production Order|PRO/ }).first();
    if (await pro.count()) {
      await pro.click();
      await page.waitForTimeout(4000);
      wr({ proHref: page.url().replace('https://innovic-erp.pages.dev', '') });
    }
  }
  log('pro url', page.url());
  await page.locator('#po-order-qty').waitFor({ timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(15_000);
  log('pro note count', await page.getByText(/is Unverified/).count());
  log('pro text', flat(await page.locator('body').innerText()).slice(300, 1200));
  log('lookups (pro)', net.join(' ;; ') || 'none');
  await shot(page, '11g-pro-form-unverified');
});
