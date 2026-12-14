import { expect, test, type Page } from '@playwright/test';

// ADR-243 / ADR-244 browser checks on the TEST stack (innovic-erp.pages.dev).
// Reuses the E2E_GST_ records made through the API by the same verification run:
//   CLI-008 E2E_GST_Gujarat_080000 (24), CLI-009 E2E_GST_Maharashtra_080000 (27),
//   IN-SO-00003 (Gujarat, 1 x 10000.55 @18%), IN-JW-00003 (Maharashtra, same).
// Nothing here saves an order. The quick-add test expects a REFUSAL (no save).
//
// Override with env if the records differ: GST_SO_ID, GST_JW_ID.

const SHOT =
  'C:/Users/Asus/AppData/Local/Temp/claude/C--Innovic-projects-innovic-erp/247052e8-8451-46d8-8b50-961fd5d77fa5/scratchpad/adr243';
const SO_ID = process.env.GST_SO_ID ?? '665ca8c2-c9f6-499c-9e66-2505965f6950';
const JW_ID = process.env.GST_JW_ID ?? '370b2ce1-ca94-4b3f-b69b-113cd1137565';
const GUJ = { code: 'CLI-008', name: 'E2E_GST_Gujarat_080000' };
const MAH = { code: 'CLI-009', name: 'E2E_GST_Maharashtra_080000' };

async function snap(page: Page, n: string): Promise<void> {
  await page.screenshot({ path: `${SHOT}/${n}.png`, fullPage: true }).catch(() => {});
}

async function pickCustomer(page: Page, c: { code: string; name: string }): Promise<void> {
  const input = page.getByPlaceholder(/Type customer code or name/i).first();
  await input.click();
  await input.fill(c.name);
  await page.getByText(new RegExp(`${c.code} — ${c.name}`)).first().click({ timeout: 30_000 });
  await page.waitForTimeout(1500);
}

test.describe.configure({ mode: 'serial' });

test('SO create: Gujarat → Place of Supply Gujarat (24), CGST/SGST, Round-off; Maharashtra → IGST', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/sales-orders/new', { waitUntil: 'domcontentloaded' });
  await expect(page.getByPlaceholder(/Type customer code or name/i).first()).toBeVisible({ timeout: 60_000 });
  await pickCustomer(page, GUJ);
  // one line so the money rows carry figures
  const item = page.getByPlaceholder(/Search item code or name/i).first();
  await item.click();
  await item.fill('ITM-0003');
  await page.getByText(/ITM-0003 — Mounting Bracket MS/).first().click({ timeout: 30_000 });
  await page.getByPlaceholder('Qty', { exact: true }).first().fill('1');
  await page.getByPlaceholder('₹ Rate').first().fill('10000.55');
  await page.waitForTimeout(1500);
  await snap(page, '09a-so-create-gujarat');
  const body = page.locator('body');
  await expect(body).toContainText('Gujarat (24)', { timeout: 20_000 });
  await expect(body).toContainText(/CGST @ 9%/);
  await expect(body).toContainText(/SGST @ 9%/);
  await expect(body).toContainText(/Round-off/);
  await expect(body).toContainText(/11,801\.00/);
  await expect(body).not.toContainText(/IGST @ 18%/);

  await pickCustomer(page, MAH);
  await page.waitForTimeout(1500);
  await snap(page, '09b-so-create-maharashtra');
  await expect(body).toContainText('Maharashtra (27)', { timeout: 20_000 });
  await expect(body).toContainText(/IGST @ 18%/);
  await expect(body).not.toContainText(/CGST @ 9%/);
  await expect(body).toContainText(/11,801\.00/);
});

test('SO detail shows the API figures (IN-SO-00003)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`/sales-orders/${SO_ID}`, { waitUntil: 'domcontentloaded' });
  const body = page.locator('body');
  await expect(body).toContainText(/IN-SO-\d+/, { timeout: 60_000 });
  await expect(body).toContainText(/Grand Total/, { timeout: 30_000 });
  await snap(page, '09c-so-detail');
  await expect(body).toContainText('Gujarat (24)');
  await expect(body).toContainText(/₹10,000\.55/);
  await expect(body).toContainText(/CGST @ 9%/);
  await expect(body).toContainText(/₹900\.05/);
  await expect(body).toContainText(/\+0\.35/);
  await expect(body).toContainText(/₹11,801\.00/);
});

test('SO Preview print shows CGST/SGST, Round-off, Grand Total 11,801.00', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`/sales-orders/${SO_ID}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toContainText(/Grand Total/, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Actions/ }).click();
  await page.locator('.action-menu').getByText('Preview', { exact: true }).click();
  const frame = page.frameLocator('iframe').first();
  // The print labels the last row "Total" (screen says "Grand Total") — wait on Round-off.
  await expect(frame.locator('body')).toContainText(/Round-off/, { timeout: 60_000 });
  await page.waitForTimeout(1000);
  await snap(page, '09d-so-preview');
  const text = await frame.locator('body').innerText();
  console.log('PREVIEW TEXT (money part):', text.slice(Math.max(0, text.search(/Sub ?total/i) - 50), text.search(/Sub ?total/i) + 500));
  await expect(frame.locator('body')).toContainText(/CGST/);
  await expect(frame.locator('body')).toContainText(/SGST/);
  await expect(frame.locator('body')).toContainText(/Round/i);
  await expect(frame.locator('body')).toContainText(/11,801\.00/);
});

test('JWSO detail shows the totals strip (IN-JW-00003, IGST)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`/job-work-orders/${JW_ID}`, { waitUntil: 'domcontentloaded' });
  const body = page.locator('body');
  await expect(body).toContainText(/IN-JW-\d+/, { timeout: 60_000 });
  await expect(body).toContainText(/Grand Total/, { timeout: 30_000 });
  await snap(page, '09e-jwso-detail');
  await expect(body).toContainText('Maharashtra (27)');
  await expect(body).toContainText(/IGST @ 18%/);
  await expect(body).toContainText(/₹1,800\.10/);
  await expect(body).toContainText(/\+0\.35/);
  await expect(body).toContainText(/₹11,801\.00/);
});

test('Quick-add customer on SO create refuses Registered Regular with blank GSTIN', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/sales-orders/new', { waitUntil: 'domcontentloaded' });
  await expect(page.getByPlaceholder(/Type customer code or name/i).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: '+ New' }).first().click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  await dlg.getByLabel('Customer').fill('E2E_GST_QuickAdd_NoGstin');
  await dlg.getByLabel('GST Category').selectOption('registered_regular');
  await dlg.getByRole('button', { name: /Add Customer/ }).click();
  await page.waitForTimeout(2500);
  await snap(page, '09f-quickadd-refused');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText(/GSTIN/);
  console.log('QUICK-ADD DIALOG TEXT:', (await dlg.innerText()).slice(0, 800));
});
