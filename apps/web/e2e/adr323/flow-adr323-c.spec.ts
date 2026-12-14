import { expect, test, type Page, type Locator } from '@playwright/test';
// ADR-323 cases 8-12 — read-mostly. Nothing is saved here.
const SHOT = 'e2e/adr323/shots/';
const log = (...a: unknown[]): void => console.log('>>', ...a);
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();
type Row = { id: string; itemId: string; itemCode: string; label: string; hasFile: boolean; releaseStatus: string; drawingRev: string };
type Reg = { items: Row[]; total: number };

async function regApi(page: Page, q: string): Promise<Reg> {
  let body: Reg | undefined;
  for (let i = 0; i < 3 && !body; i++) {
    const resP = page.waitForResponse((r) => r.url().includes('/item-revisions/register') && r.status() === 200, { timeout: 60_000 });
    await page.goto('/drawing-register' + q, { waitUntil: 'domcontentloaded' });
    try {
      body = (await (await resP).json()) as Reg;
    } catch {
      await page.goto('about:blank');
    }
  }
  if (!body) throw new Error('register json unreadable');
  return body;
}
async function crashCheck(page: Page): Promise<number> {
  return page.getByText(/Something went wrong/i).count();
}
async function pickIn(page: Page, inputSel: string, code: string): Promise<boolean> {
  const box = page.locator(inputSel);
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
async function newRc(page: Page): Promise<void> {
  await page.goto('/route-cards/new', { waitUntil: 'domcontentloaded' });
  await page.locator('#rc-item').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
}
async function saveState(page: Page): Promise<string> {
  const out: string[] = [];
  for (const n of ['Save', 'Save & Submit']) {
    const b = page.getByRole('button', { name: n, exact: true });
    if (await b.count()) out.push(`${n}: disabled=${await b.first().isDisabled()} title="${await b.first().getAttribute('title')}"`);
  }
  return out.join(' ; ');
}
/** Pick an item on a new Route Card and type a Rev; returns false when the item is not a make item. */
async function rcWith(page: Page, code: string, rev: string): Promise<boolean> {
  await newRc(page);
  if (!(await pickIn(page, '#rc-item', code))) {
    log('C8 item not in picker', code);
    return false;
  }
  const revBox = page.locator('#rc-drawing-rev');
  try {
    await revBox.waitFor({ timeout: 10_000 });
  } catch {
    log('C8 not make (no Drawing Rev box)', code);
    return false;
  }
  await revBox.fill(rev);
  await page.waitForTimeout(4000);
  return true;
}

test.describe.serial('ADR-323 c', () => {
  test('08 route card drawing', async ({ page, context }) => {
    // (a) Item + Rev with a PDF
    const withPdf = await regApi(page, '?pdf=yes&status=unverified');
    const withPdfV = await regApi(page, '?pdf=yes&status=verified');
    const cands = [...withPdf.items, ...withPdfV.items];
    let aDone = false;
    for (const r of cands.slice(0, 6)) {
      if (!(await rcWith(page, r.itemCode, r.drawingRev))) continue;
      const main = flat(await page.locator('form').first().innerText());
      log('C8a', r.label, 'viewDrawing', await page.getByText('View drawing').count(), 'noFile msg', /No drawing file|not in the Drawing Register/.test(main), 'alreadyExists', /already/i.test(main));
      log('C8a save', await saveState(page));
      await page.screenshot({ path: SHOT + '08a-rc-with-pdf.png' });
      aDone = true;
      break;
    }
    log('C8a done', aDone);
    // (b) Rev in register without a PDF
    const noPdf = await regApi(page, '?pdf=no');
    let makeCode = '';
    let makeItemId = '';
    for (const r of noPdf.items.filter((x) => x.releaseStatus !== 'obsolete').slice(0, 8)) {
      if (!(await rcWith(page, r.itemCode, r.drawingRev))) continue;
      makeCode = r.itemCode;
      makeItemId = r.itemId;
      const alert = page.getByRole('alert').filter({ hasText: /No drawing file/ }).first();
      log('C8b', r.label, 'alert', (await alert.count()) ? flat(await alert.innerText()) : 'NONE');
      log('C8b save', await saveState(page));
      const up = page.getByRole('link', { name: 'Click here to upload it' });
      log('C8b upload link', await up.count(), await up.first().getAttribute('href').catch(() => null), await up.first().getAttribute('target').catch(() => null));
      await page.screenshot({ path: SHOT + '08b-rc-no-pdf.png' });
      if (await up.count()) {
        const [tab] = await Promise.all([context.waitForEvent('page'), up.first().click()]);
        await tab.waitForLoadState('domcontentloaded');
        await tab.waitForTimeout(6000);
        const dlg = tab.locator('[role=dialog]');
        log('C8b new tab', tab.url(), 'dialog', await dlg.count(), (await dlg.count()) ? flat(await dlg.last().innerText()).slice(0, 120) : '');
        await tab.screenshot({ path: SHOT + '08b2-upload-tab.png' });
        await tab.close();
      }
      break;
    }
    log('C8b make item used', makeCode, makeItemId);
    // (c) Rev not in the register
    if (makeCode) {
      await rcWith(page, makeCode, 'ADR323ZZ');
      const alert = page.getByRole('alert').filter({ hasText: /not in the Drawing Register/ }).first();
      log('C8c alert', (await alert.count()) ? flat(await alert.innerText()) : 'NONE');
      log('C8c save', await saveState(page));
      const add = page.getByRole('link', { name: 'Click here to add it' });
      log('C8c add link', await add.count(), await add.first().getAttribute('href').catch(() => null), await add.first().getAttribute('target').catch(() => null));
      await page.screenshot({ path: SHOT + '08c-rc-not-in-register.png' });
      if (await add.count()) {
        const [tab] = await Promise.all([context.waitForEvent('page'), add.first().click()]);
        await tab.waitForLoadState('domcontentloaded');
        await tab.waitForTimeout(6000);
        const dlg = tab.locator('[role=dialog]').last();
        const item = await tab.locator('#ndr-item').inputValue().catch(() => 'n/a');
        const rev = await tab.locator('#ndr-rev').inputValue().catch(() => 'n/a');
        log('C8c new tab', tab.url(), 'dialog', await tab.locator('[role=dialog]').count(), 'item', item, 'rev', rev, (await dlg.count()) ? flat(await dlg.innerText()).slice(0, 160) : '');
        await tab.screenshot({ path: SHOT + '08c2-add-tab.png' });
        await tab.close();
      }
    }
  });

  test('09 SO + JWSO forms', async ({ page }) => {
    const reg = await regApi(page, '?pdf=yes');
    const r = reg.items.find((x) => x.drawingRev === 'ADR323A') ?? reg.items[0];
    log('C9 using', r.label);
    for (const f of [
      { url: '/sales-orders/new', item: '#soln-ic-0', rev: page.getByLabel('Drawing Rev, line 1'), dno: 'Drawing No., line 1', shot: '09a-so-new.png' },
      { url: '/job-work-orders/new', item: '#jwln-ic-0', rev: page.getByPlaceholder('Drawing Rev').first(), dno: 'Drawing No., row 1', shot: '09b-jwso-new.png' },
    ]) {
      await page.goto(f.url, { waitUntil: 'domcontentloaded' });
      await page.locator(f.item).waitFor({ timeout: 30_000 });
      await page.waitForTimeout(2000);
      const files = await page.locator('main input[type=file], form input[type=file]').count();
      const body = await page.locator('body').innerText();
      log('C9', f.url, 'file inputs', files, 'Drawing File text', /Drawing File/i.test(body), 'Upload text', /upload/i.test(body), 'Drawing No box', await page.getByLabel(f.dno).count());
      const picked = await pickIn(page, f.item, r.itemCode);
      log('C9', f.url, 'item picked', picked);
      if (picked) {
        await f.rev.fill(r.drawingRev);
        await f.rev.blur();
        await page.waitForTimeout(4000);
        const vd = page.getByText('View drawing');
        log('C9', f.url, 'View drawing count', await vd.count());
        const lineTxt = flat(await page.getByLabel(f.dno).locator('xpath=ancestor::*[self::tr or self::div][3]').innerText().catch(() => ''));
        log('C9', f.url, 'line text', lineTxt.slice(0, 300));
        log('C9', f.url, 'status chip words', /\b(Unverified|Verified|Under Review|Released|Correction)\b/.test(lineTxt));
        log('C9', f.url, 'file inputs after pick', await page.locator('input[type=file]').count());
      }
      log('C9 crash', await crashCheck(page));
      await page.screenshot({ path: SHOT + f.shot, fullPage: true });
    }
  });

  test('10 approvals', async ({ page }) => {
    await page.goto('/approvals', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    const rows = page.getByRole('row').filter({ hasText: 'Drawing to verify' });
    const n = await rows.count();
    log('C10 drawing-to-verify rows', n);
    if (n) {
      const r0 = rows.first();
      log('C10 row0', flat(await r0.innerText()));
      log('C10 row0 buttons', (await r0.locator('button,a').allInnerTexts()).map(flat).join(' | '));
      log('C10 row0 checkbox', await r0.getByRole('checkbox').count());
      await page.screenshot({ path: SHOT + '10a-approvals.png' });
      const open = r0.getByText(/Open drawing to verify/).first();
      if (await open.count()) {
        await open.click();
        await page.waitForTimeout(4000);
        log('C10 opened', page.url());
        await page.screenshot({ path: SHOT + '10b-opened.png' });
      }
    } else await page.screenshot({ path: SHOT + '10a-approvals.png' });
    await page.goto('/approvals', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    for (const v of ['approved', 'rejected']) {
      await page.getByLabel('Show').selectOption(v);
      await page.waitForTimeout(4000);
      log('C10 history', v, 'crash', await crashCheck(page), 'rows', await page.getByRole('row').count(), 'drawing rows', await page.getByRole('row').filter({ hasText: 'Drawing to verify' }).count());
      await page.screenshot({ path: SHOT + `10c-history-${v}.png` });
    }
  });

  test('11 access control configure', async ({ page }) => {
    await page.goto('/access-control', { waitUntil: 'domcontentloaded' });
    await page.getByRole('row').nth(1).waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2000);
    const row = page.getByRole('row').nth(1);
    await row.getByRole('button', { name: /Actions/ }).first().click();
    await page.getByRole('menuitem', { name: /Configure/ }).first().click();
    const d = page.locator('[role=dialog]').last();
    await d.waitFor({ timeout: 20_000 });
    await page.waitForTimeout(2500);
    const t = await d.innerText();
    log('C11 dialog title', flat(t).slice(0, 80), 'Drawing Release present', /Drawing Release/i.test(t), 'Release word', /Release/i.test(t));
    await page.screenshot({ path: SHOT + '11-configure.png' });
  });

  test('12 crash sweep', async ({ page }) => {
    const errs: string[] = [];
    page.on('pageerror', (e) => errs.push(e.message));
    const reg = await regApi(page, '');
    const r = reg.items.find((x) => x.drawingRev === 'ADR323A') ?? reg.items[0];
    const urls = [
      '/drawing-register',
      '/drawings/' + r.id,
      '/items/' + r.itemId,
      '/route-cards/new',
      '/sales-orders/new',
      '/job-work-orders/new',
      '/plans/new',
      '/production-orders/new',
      '/job-cards/new',
      '/',
      '/approvals',
      '/ecrs',
    ];
    for (const u of urls) {
      const before = errs.length;
      await page.goto(u, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(5000);
      let extra = '';
      if (u.startsWith('/items/')) extra = ' drawingRevsPanel=' + (await page.getByText('Drawing Revs', { exact: true }).count());
      log('C12', u, 'crash', await crashCheck(page), 'pageerrors', errs.slice(before).join(' ; ') || 'none', extra);
      const name = u === '/' ? 'home' : u.replace(/^\//, '').replace(/[/$]/g, '_').slice(0, 40);
      await page.screenshot({ path: SHOT + `12-${name}.png` });
    }
    await page.getByLabel('Show').selectOption('approved').catch(() => undefined);
    // ECR detail, if any
    await page.goto('/ecrs', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const link = page.locator('a[href^="/ecrs/"]').filter({ hasNotText: /new/i }).first();
    if (await link.count()) {
      const href = await link.getAttribute('href');
      await page.goto(href ?? '/ecrs', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(5000);
      log('C12 ecr detail', href, 'crash', await crashCheck(page));
      await page.screenshot({ path: SHOT + '12-ecr-detail.png' });
    } else log('C12 no ECR detail link');
    log('C12 all pageerrors', errs.join(' ; ') || 'none');
  });
});
