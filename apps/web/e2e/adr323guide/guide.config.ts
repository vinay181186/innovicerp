import { defineConfig, devices } from '@playwright/test';
// GUIDE323 test guide — TEST site only (innovic-erp.pages.dev). Creds from the jinal login file.
try {
  process.loadEnvFile('C:/Innovic_projects/innovic-erp/wt-dcscreens/apps/web/.env.e2e');
} catch {
  /* shell env */
}
export default defineConfig({
  testDir: '.',
  outputDir: './results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 600_000,
  use: {
    baseURL: 'https://innovic-erp.pages.dev',
    screenshot: 'only-on-failure',
    trace: 'off',
    actionTimeout: 60_000,
  },
  projects: [
    { name: 'setup', testMatch: /guide-auth\.setup\.ts/ },
    {
      name: 'chromium',
      testMatch: /flow-guide.*\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: 'e2e/adr323guide/.auth.json',
        permissions: ['notifications'],
      },
      dependencies: ['setup'],
    },
  ],
});
