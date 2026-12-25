import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type BrowserContext,
  expect,
  type Page,
  type Request,
  test as base,
} from '@playwright/test';
import { STORAGE_STATE } from './constants';

/**
 * CLAUDE.md §23 — opens every page on TEST and fails on the crash screen. Read-only.
 * The release script runs it (playwright.page-open.config.ts).
 *
 * Pages come from the route files, so a new page is covered without touching this
 * file. A route with an id in its path ($id) is not opened: it has no fixed address.
 *
 * Each worker keeps ONE signed-in browser store and opens every page in a new tab of it, so the
 * ERP's files are downloaded once per worker instead of once per page. A failed page restarts
 * the worker, so its retry begins with a fresh store.
 */
const test = base.extend<object, { store: BrowserContext }>({
  store: [
    async ({ browser }, use, { project }) => {
      const { baseURL, viewport, userAgent } = project.use;
      const store = await browser.newContext({
        storageState: STORAGE_STATE,
        ...(baseURL ? { baseURL } : {}),
        ...(viewport ? { viewport } : {}),
        ...(userAgent ? { userAgent } : {}),
      });
      await use(store);
      await store.close();
    },
    { scope: 'worker' },
  ],
});

const SRC = join(import.meta.dirname, '..', 'src');
const NOT_A_SCREEN = /^\/?(login|auth\/|__ui-kit)/;
// Screens chosen by ?view= rather than by path.
const VIEWS = ['daylog', 'team', 'pending', 'teams', 'approvals'].map(
  (v) => `/task-board?view=${v}`,
);

function routePaths(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routePaths(path);
    if (!/\.tsx?$/.test(entry.name) || entry.name.includes('.test.')) return [];
    const text = readFileSync(path, 'utf8');
    return [...text.matchAll(/createRoute\(\{[\s\S]{0,300}?path:\s*['"`]([^'"`]+)['"`]/g)].map(
      (m) => m[1] ?? '',
    );
  });
}

const pages = [
  ...new Set([
    ...routePaths(SRC)
      .filter((p) => p && !p.includes('$') && !NOT_A_SCREEN.test(p))
      .map((p) => (p.startsWith('/') ? p : `/${p}`)),
    ...VIEWS,
  ]),
].sort();

/**
 * A crash often comes only when the data arrives, so a page is judged after the API has answered
 * and stayed quiet for a second. `networkidle` is not enough: with the files already downloaded it
 * fires before the page asks for its data. A page the API never answers fails, as it proves nothing.
 */
function watchData(tab: Page): () => Promise<void> {
  const isApi = (r: Request): boolean =>
    new URL(r.url()).hostname.startsWith('api-test') && r.method() !== 'OPTIONS';
  const waiting = new Set<Request>();
  let answers = 0;
  let last = Date.now();
  const done = (r: Request): void => {
    if (waiting.delete(r)) last = Date.now();
  };
  tab.on('request', (r) => {
    if (isApi(r)) waiting.add(r);
  });
  tab.on('requestfinished', (r) => {
    if (waiting.has(r)) answers++;
    done(r);
  });
  tab.on('requestfailed', done);
  return async () => {
    const end = Date.now() + 20_000;
    while (Date.now() < end) {
      if (answers > 0 && waiting.size === 0 && Date.now() - last > 1_000) return;
      await tab.waitForTimeout(100);
    }
    expect(answers, 'the API answered this page').toBeGreaterThan(0);
  };
}

test('the route files were found', () => {
  expect(pages.length).toBeGreaterThan(50);
});

for (const page of pages) {
  test(`opens ${page}`, async ({ store }) => {
    const tab = await store.newPage();
    const dataArrived = watchData(tab);
    await tab.goto(page, { waitUntil: 'domcontentloaded' });
    await dataArrived();
    await expect(tab.getByText(/^Something went wrong!?$/)).toHaveCount(0);
    await tab.close();
  });
}
