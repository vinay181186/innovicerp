import { test, type Page } from '@playwright/test';
// ADR-323 case 9 re-check (fixed long wait, two Item+Rev pairs) + case 12 ECR detail. Nothing saved.
const SHOT = 'e2e/adr323/shots/';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

async function pickIn(page: Page, sel: string, code: string): Promise<boolean> {
  const box = page.locator(sel);
  await box.click();
  await box.fill(code);
  const opt = page.getByRole('option').filter({ hasText: code }).first();
  try {
    await opt.waitFor({ timeout: 30_000 });
  } catch {
    return false;
  }
  await opt.click();
  return true;
}

test.describe.serial('ADR-323 h', () => {
  for (const pair of [
    { code: 'TRC-PART', rev: '1', tag: 'trc' },
    { code: 'E2E_ADR271-P2', rev: 'ADR323A', tag: 'e2e' },
  ]) {
    test(`09 SO + JWSO ${pair.code}/${pair.rev}`, async ({ page }) => {
      const net: string[] = [];
      page.on('response', (r) => {
        if (r.url().includes('/item-revisions/lookup') || r.url().includes('/item-revisions?') || r.url().includes('lookup'))
          net.push(`${r.status()} ${r.url().split('.app')[1] ?? r.url()}`);
      });
      for (const f of [
        { url: '/sales-orders/new', item: '#soln-ic-0', rev: () => page.getByLabel('Drawing Rev, line 1'), shot: `09a-so-${pair.tag}.png` },
        { url: '/job-work-orders/new', item: '#jwln-ic-0', rev: () => page.getByPlaceholder('Drawing Rev').first(), shot: `09b-jwso-${pair.tag}.png` },
      ]) {
        net.length = 0;
        await page.goto(f.url, { waitUntil: 'domcontentloaded' });
        await page.locator(f.item).waitFor({ timeout: 30_000 });
        await page.waitForTimeout(2000);
        log('C9', f.url, pair.code, 'picked', await pickIn(page, f.item, pair.code));
        await f.rev().fill(pair.rev);
        await f.rev().blur();
        for (const s of [5, 15, 30]) {
          await page.waitForTimeout(s === 5 ? 5000 : s === 15 ? 10_000 : 15_000);
          const txt = flat(await page.locator('form').first().innerText());
          const i = txt.indexOf(pair.code);
          log('C9', f.url, `t=${s}s`, 'View drawing', await page.getByText('View drawing').count(), '| checking', /checking/i.test(txt), '| near item:', txt.slice(Math.max(0, i - 20), i + 160));
        }
        log('C9', f.url, 'lookup calls', net.join(' ; ') || 'none');
        await page.screenshot({ path: SHOT + f.shot, fullPage: true });
      }
    });
  }

  test('12 ECR detail', async ({ page }) => {
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto('/ecrs', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(8000);
    const hrefs = await page.locator('a[href^="/ecrs/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    const det = hrefs.find((h) => h && !/\/ecrs\/new/.test(h));
    log('C12 ECR hrefs', hrefs.slice(0, 5).join(', '), '| rows', await page.getByRole('row').count());
    if (det) {
      await page.goto(det, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(8000);
      log('C12 ECR detail', det, 'crash', await page.getByText(/Something went wrong/i).count(), 'pageerrors', errs.join(' ; ') || 'none');
      await page.screenshot({ path: SHOT + '12-ecr-detail.png' });
    } else {
      const firstRow = page.getByRole('row').nth(1);
      log('C12 ECR first row', (await firstRow.count()) ? flat(await firstRow.innerText()).slice(0, 160) : 'none');
      await page.screenshot({ path: SHOT + '12-ecr-list.png' });
    }
  });
});
