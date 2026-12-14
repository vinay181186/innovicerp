import { expect, test as setup } from '@playwright/test';
setup('authenticate', async ({ page }) => {
  setup.setTimeout(90_000);
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email').fill(process.env.E2E_EMAIL!, { timeout: 30_000 });
  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
  await page.evaluate(() => localStorage.setItem('innovic-erp-e2e-keep-login', '1'));
  await page.context().storageState({ path: 'e2e/adr323guide/.auth.json' });
});
