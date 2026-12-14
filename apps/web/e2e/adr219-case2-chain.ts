// ADR-219 CASE 2 — shared chain state + step helpers.
//
// TEST STACK ONLY (https://innovic-erp.pages.dev → api-test-…railway.app).
// Not a *.spec.ts, so Playwright never runs it as a test.
//
// Case 2 target state, on ONE brand-new job-work order:
//   ordered 10 · 5 sent on an outward challan · those 5 received · all 5 failed
//   Incoming QC · the deviation disposed "Return to Vendor" · NO return challan.
// So: fresh still owed = 5, waiting to go back = 5.
//
// Every free-text value carries the prefix ZZ-A219A- so these records can never
// be confused with the Case 1 agent's chain (which owns ZZ-A219B-, and the
// pre-existing IN-JWPO-00005/R1 + NC-00005 — never touched from here).

import { expect, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const TAG = 'ZZ-A219A-';
export const ORDER_QTY = 10;
export const SEND_QTY = 5;

/** The standing E2E vendor on the test stack (e2e/FIXTURES.md). */
export const VENDOR_CODE = 'VND-959';
/** The customer the chain's sales order is placed for (a master, read only). */
export const CLIENT_SEARCH = 'Adani';

const WEB = 'C:/Innovic_projects/innovic-erp/wt-dcscreens/apps/web';
// v2: the first attempt built its sales order on an EXISTING item, before we
// knew the Route Card is now the only author of an outsource operation
// (ADR-170/204/218). That chain cannot be continued — its item's route card
// belongs to somebody else and must not be touched — so the state starts again
// under a new name rather than relying on anyone remembering to delete a file.
// The abandoned sales order is named in the report for cleanup.
export const STATE_FILE = WEB + '/.playwright/adr219a-state-v2.json';
export const SHOT_DIR = WEB + '/.playwright/adr219a-shots';
mkdirSync(WEB + '/.playwright', { recursive: true });
mkdirSync(SHOT_DIR, { recursive: true });

export interface ChainState {
  apiBase?: string;
  /** One stamp for the whole chain, so a resumed run keeps the same names. */
  stamp?: string;
  itemCode?: string;
  itemUrl?: string;
  rcCode?: string;
  rcUrl?: string;
  soCode?: string;
  soUrl?: string;
  internalSoNo?: string;
  planCode?: string;
  proCode?: string;
  proUrl?: string;
  jcCode?: string;
  jcUrl?: string;
  opName?: string;
  poId?: string;
  poCode?: string;
  dcId?: string;
  dcCode?: string;
  grnId?: string;
  grnCode?: string;
  qcDone?: boolean;
  ncCode?: string;
  ncUrl?: string;
  ncId?: string;
  disposed?: boolean;
}

export function readState(): ChainState {
  if (!existsSync(STATE_FILE)) return {};
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as ChainState;
}
export function saveState(patch: ChainState): ChainState {
  const next = { ...readState(), ...patch };
  writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}
export function log(msg: string): void {
  // eslint-disable-next-line no-console
  console.log('>> ' + msg);
}
export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true }).catch(() => {});
}

export const today = (): string => new Date().toISOString().slice(0, 10);
/** The whole page as one line — for logging and loose matching. */
export const norm = async (page: Page): Promise<string> =>
  (await page.locator('body').innerText()).replace(/\s+/g, ' ');

/** Refuse to write anywhere but the TEST api. */
export async function assertTestStack(page: Page): Promise<string> {
  const hosts = new Set<string>();
  page.on('request', (r) => hosts.add(new URL(r.url()).origin));
  await page.goto('/purchase-orders', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const api = [...hosts].find((h) => h.includes('railway.app'));
  const where = `url=${page.url()} · hosts=${[...hosts].join(', ')} · body="${(
    await norm(page)
  ).slice(0, 300)}"`;
  log(where);
  expect(api, 'no API host seen at all — ' + where).toBeTruthy();
  expect(api, 'REFUSING TO WRITE: api host is ' + api).toContain('api-test-');
  expect(page.url(), 'REFUSING TO WRITE: not the pages.dev test site').toContain(
    'innovic-erp.pages.dev',
  );
  return api!;
}

/** Pick a row out of a SearchableSelect by its element id. */
export async function pickFromCombo(
  page: Page,
  id: string,
  search: string,
  want: RegExp,
): Promise<void> {
  const box = page.locator('#' + id);
  await box.click();
  await box.fill(search);
  const option = page.getByRole('option').filter({ hasText: want }).first();
  await option.waitFor({ state: 'visible', timeout: 45_000 });
  await option.click();
  await page.waitForTimeout(400);
}

/** Pick the first real option a searchable box offers; returns its label. */
export async function pickFirst(page: Page, input: Locator, term: string): Promise<string> {
  await input.click();
  await input.fill(term);
  const opt = page
    .locator('[role="option"]')
    .filter({ hasNotText: /Loading/i })
    .first();
  await opt.waitFor({ state: 'visible', timeout: 45_000 });
  const label = (await opt.innerText()).replace(/\s+/g, ' ').trim();
  await opt.click();
  await page.waitForTimeout(400);
  return label;
}

/** Column index of a header inside a table (0-based). */
export async function colIndex(table: Locator, header: RegExp): Promise<number> {
  const ths = table.locator('thead th');
  const n = await ths.count();
  const seen: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const t = (await ths.nth(i).innerText()).trim();
    seen.push(t);
    if (header.test(t)) return i;
  }
  throw new Error(`no column matching ${header} — headers were: ${seen.join(' | ')}`);
}

/** Regex-safe form of a document code (they carry - . /). */
export function reCode(code: string): RegExp {
  return new RegExp(code.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&'));
}

// ── the API, read with the browser's own bearer. READS ONLY ──────────────────
// Used to assert the chain's end state in numbers rather than from pixels; the
// documents themselves are all created through the app's own screens.

let cachedBearer: string | null = null;
async function bearer(page: Page): Promise<string> {
  if (cachedBearer) return cachedBearer;
  const state = await page.context().storageState();
  for (const origin of state.origins) {
    for (const item of origin.localStorage) {
      if (item.name.startsWith('sb-') && item.name.endsWith('-auth-token')) {
        const parsed = JSON.parse(item.value) as { access_token?: string };
        if (parsed.access_token) {
          cachedBearer = parsed.access_token;
          return cachedBearer;
        }
      }
    }
  }
  throw new Error('no Supabase session token in the storage state');
}

export async function apiGet<T>(page: Page, path: string): Promise<T> {
  const base = readState().apiBase;
  expect(base, 'the guard (A0) must have recorded the api base').toBeTruthy();
  const res = await page.request.get(base + path, {
    headers: { authorization: 'Bearer ' + (await bearer(page)) },
  });
  if (res.status() !== 200) {
    throw new Error(
      `GET ${path} -> HTTP ${res.status()} ${(await res.text()).slice(0, 300)}`,
    );
  }
  return (await res.json()) as T;
}

export interface PoListItem {
  id: string;
  code: string;
  poType: string;
  status: string;
  totalQty: number;
  dcSentQty: number;
  rtvAwaitingChallanQty?: number;
  vendorName?: string | null;
}
export interface JcOpApi {
  id: string;
  opSeq: number;
  operation: string;
  opType: string;
  readyToSendQty: number;
  atVendorQty: number;
}
export interface NcApi {
  id: string;
  code: string;
  status: string;
  disposition: string | null;
  rejectedQty: number | string;
  clearedQty: number | string;
  failedQty: number | string;
  rtvSentQty: number | string;
  poCode?: string | null;
  sourceDeliveryChallanCode?: string | null;
  deliveryChallanId?: string | null;
}

/** Our job-work order as the +New DC picker's own list sees it. */
export async function poFromList(page: Page, poCode: string): Promise<PoListItem> {
  const list = await apiGet<{ items: PoListItem[] }>(page, '/purchase-orders?limit=200&offset=0');
  const po = list.items.find((p) => p.code === poCode);
  expect(po, `${poCode} is in the list the +New DC picker reads`).toBeTruthy();
  return po!;
}
