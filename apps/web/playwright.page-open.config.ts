import { defineConfig, devices } from '@playwright/test';
import { STORAGE_STATE } from './e2e/constants';

// CLAUDE.md §23 — the page-open check. Always TEST: the address is fixed here on
// purpose so this can never be pointed at PRODUCTION. E2E_EMAIL / E2E_PASSWORD come
// from the shell (the release script passes the TEST login).
// PAGE_OPEN_SITE picks one of the two TEST addresses only (VPS move, ADR-334):
// unset / 'vps' = test.innovicerp.com, 'cloud' = the old innovic-erp.pages.dev. Anything else stops.
const TEST_SITES = {
  cloud: 'https://innovic-erp.pages.dev',
  vps: 'https://test.innovicerp.com',
} as const;
const site = process.env['PAGE_OPEN_SITE'] ?? 'vps';
if (site !== 'cloud' && site !== 'vps') {
  throw new Error(`PAGE_OPEN_SITE must be "cloud" or "vps" (a TEST site), not "${site}"`);
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: 8,
  retries: 1, // a network blip on one page must not stop a release
  reporter: 'line',
  timeout: 60_000,
  use: { baseURL: TEST_SITES[site] },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'page-open',
      testMatch: /page-open\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
  ],
});
