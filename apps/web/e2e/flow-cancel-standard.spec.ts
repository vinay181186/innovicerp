import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openRowMenu, closeRowMenu } from './row-menu';

// ADR-353 "one Cancel" — the UI half of the check on TEST.
//
// The job card chain (JWSO → Party GRN → issue → Job Card → op log / QC
// entries / NC decisions) is built by the caller through the app's own API and
// handed in by env, because each case needs a different record:
//
//   T353_JC      job card code, e.g. IN-JC-26-00060
//   T353_LOG     Op Log No. to cancel (Operation Log case)
//   T353_EXPECT  'ok'  → the entry is cancelled
//                'err:<text>' → the server refuses with <text> in the pop-up
//   T353_NC_ID   NC id for the "Cancel decision" case
//   T353_NC_STEP 'request' | 'approve' | 'refuse:<text>'
//
// Run one case at a time with --grep.

// Wide screen so the Cancellation / Cancel Reason columns fit on the FIT table.
test.use({ viewport: { width: 3000, height: 1100 } });

const SHOT = 'C:/Users/Asus/AppData/Local/Temp/claude/s/492061062469/scratchpad/shots';
mkdirSync(SHOT, { recursive: true });

const env = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`missing env ${k}`);
  return v;
};

async function opLogRow(page: Page, jc: string, logNo: string) {
  await page.goto(`/op-log?jcNo=${encodeURIComponent(jc)}`, { waitUntil: 'domcontentloaded' });
  // exact Log No. cell — the REV row's number also contains the old one
  const row = page
    .locator('tr')
    .filter({ has: page.getByText(logNo, { exact: true }) })
    .first();
  await row.waitFor({ timeout: 60_000 });
  return row;
}

test('Operation Log — Cancel entry', async ({ page }) => {
  test.setTimeout(300_000);
  const jc = env('T353_JC');
  const logNo = env('T353_LOG');
  const expectRes = env('T353_EXPECT');

  const row = await opLogRow(page, jc, logNo);
  // C6 — column headings
  await expect(page.getByRole('columnheader', { name: 'Cancellation' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Cancel Reason' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /^Reversal/ })).toHaveCount(0);

  if (expectRes !== 'done') {
    // C6 — the ⋯ item is "Cancel entry", never "Reverse"
    await openRowMenu(page, row);
    const items = await page.getByRole('menuitem').allInnerTexts();
    console.log(`>> menu items on ${logNo}: ${JSON.stringify(items)}`);
    expect(items.some((t) => /Reverse/i.test(t))).toBe(false);
    await page.getByRole('menuitem', { name: 'Cancel entry' }).click();

    const dlg = page.getByRole('dialog');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByText(`Cancel entry ${logNo}`).first()).toBeVisible();
    // footer button with the visible text "Close" (the × icon also has aria-label Close)
    await expect(dlg.getByText('Close', { exact: true })).toBeVisible();
    const go = dlg.getByRole('button', { name: 'Cancel entry', exact: true });
    await expect(go).toBeDisabled(); // reason first
    await dlg.locator('#op-log-reverse-reason').fill('T353 E2E_ wrong QC entry');
    await go.click();
    if (expectRes === 'ok') {
      await dlg.waitFor({ state: 'hidden', timeout: 60_000 });
      await page.screenshot({ path: `${SHOT}/cancel-entry-${logNo}-done.png`, fullPage: true });
    }
  }

  if (expectRes === 'ok' || expectRes === 'done') {
    const again = await opLogRow(page, jc, logNo);
    const cell = await again.innerText();
    console.log(`>> row after: ${cell.replace(/\s+/g, ' ')}`);
    expect(cell).toMatch(/Cancelled by REV-/i);
    const rev = page
      .locator('tr')
      .filter({ hasText: new RegExp(`Cancels ${logNo}`, 'i') })
      .first();
    await expect(rev).toBeVisible({ timeout: 30_000 });
    console.log(`>> new row: ${(await rev.innerText()).replace(/\s+/g, ' ')}`);
    // A second Cancel entry on the same row is not offered.
    let items2: string[] = [];
    if ((await again.getByRole('button', { name: 'Actions' }).count()) > 0) {
      await openRowMenu(page, again);
      items2 = await page.getByRole('menuitem').allInnerTexts();
    }
    console.log(`>> menu after: ${JSON.stringify(items2)}`);
    expect(items2.some((t) => /Cancel entry/.test(t))).toBe(false);
    await closeRowMenu(page);
  } else {
    const dlg = page.getByRole('dialog');
    const want = expectRes.replace(/^err:/, '');
    await expect(dlg.getByText(want, { exact: false }).first()).toBeVisible({ timeout: 60_000 });
    console.log(`>> refusal: ${(await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 400)}`);
    await page.screenshot({ path: `${SHOT}/cancel-entry-${logNo}-refused.png`, fullPage: true });
  }
});

test('NC page — Cancel decision', async ({ page }) => {
  test.setTimeout(300_000);
  const id = env('T353_NC_ID');
  const step = env('T353_NC_STEP');
  await page.goto(`/nc-register/${id}`, { waitUntil: 'domcontentloaded' });
  const actions = page.getByRole('button', { name: /^Actions/ }).first();
  await actions.waitFor({ timeout: 60_000 });
  await actions.click();
  const menuText = await page.locator('body').innerText();
  expect(menuText).not.toMatch(/Undo decision/);
  await page.getByText('Cancel decision', { exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  // wait until the preview has loaded
  await expect(dlg.getByText(/Checking what cancelling/)).toHaveCount(0, { timeout: 60_000 });
  console.log(`>> dialog: ${(await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`);

  if (step === 'request') {
    await dlg.locator('#cancel-doc-reason').fill('T353 E2E_ wrong decision');
    await dlg.getByRole('button', { name: 'Request cancel' }).click();
    await expect(page.getByText('Cancel Request sent').first()).toBeVisible({ timeout: 60_000 });
  } else if (step === 'approve') {
    await dlg.getByRole('button', { name: 'Approve — Cancel now' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(3000);
    console.log(
      `>> after approve: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 900)}`,
    );
  } else {
    const want = step.replace(/^refuse:/, '');
    await expect(dlg.getByText(want, { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  }
  await page.screenshot({
    path: `${SHOT}/nc-${id.slice(0, 8)}-${step.slice(0, 7)}.png`,
    fullPage: true,
  });
});
