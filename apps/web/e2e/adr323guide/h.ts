// Shared helpers for the GUIDE323 guide specs (not a spec).
import * as fs from 'node:fs';
import type { Locator, Page } from '@playwright/test';

export const DIR = 'e2e/adr323guide/';
export const SHOT = DIR + 'shots/';
const STATE = DIR + 'state.json';
export const REV = 'G1';
export const DNO = 'GUIDE323-DWG';

export type St = Record<string, string>;
export function rd(): St {
  try {
    return JSON.parse(fs.readFileSync(STATE, 'utf8')) as St;
  } catch {
    return {};
  }
}
export function wr(p: St): St {
  const s = { ...rd(), ...p };
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2));
  return s;
}
export const log = (...a: unknown[]): void => console.log('>>', ...a);
export const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

export async function go(page: Page, path: string): Promise<void> {
  let err: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 90_000 });
      await page.waitForTimeout(2000);
      return;
    } catch (e) {
      err = e;
      await page.waitForTimeout(3000);
    }
  }
  throw err;
}
export async function shot(page: Page, name: string, full = false): Promise<void> {
  await page.waitForTimeout(600);
  await page.screenshot({ path: SHOT + name + '.png', fullPage: full });
  log('SHOT', name);
}
export async function pickIn(box: Locator, term: string, match: RegExp | string): Promise<boolean> {
  const page = box.page();
  await box.click();
  await box.fill(term);
  const opt = page.getByRole('option').filter({ hasText: match }).first();
  try {
    await opt.waitFor({ timeout: 45_000 });
  } catch {
    return false;
  }
  await opt.click();
  await page.waitForTimeout(500);
  return true;
}
export const dlg = (page: Page): Locator => page.locator('[role=dialog],[role=alertdialog]').last();

/** Make a one-page PDF with a big visible title. */
export async function makePdf(page: Page, title: string, path: string): Promise<void> {
  if (fs.existsSync(path)) return;
  const p = await page.context().newPage();
  await p.setContent(
    `<html><body style="font-family:Arial;padding:60px"><h1 style="font-size:40px">${title}</h1>
     <p>Test drawing for the Drawing Register step-by-step guide.</p>
     <svg width="500" height="300"><rect x="20" y="20" width="400" height="200" fill="none" stroke="black" stroke-width="3"/>
     <circle cx="220" cy="120" r="60" fill="none" stroke="black" stroke-width="3"/></svg></body></html>`,
  );
  await p.pdf({ path, format: 'A4' });
  await p.close();
}

export type RegRow = {
  id: string;
  itemId: string;
  itemCode: string;
  label: string;
  hasFile: boolean;
  releaseStatus: string;
  drawingRev: string;
  drawingNo?: string | null;
  verifiedAt?: string | null;
  verifiedByName?: string | null;
};
export async function openRegister(page: Page, q = ''): Promise<RegRow[]> {
  for (let i = 0; i < 3; i++) {
    const resP = page.waitForResponse(
      (r) => r.url().includes('/item-revisions/register') && r.status() === 200,
      { timeout: 60_000 },
    );
    await page.goto('/drawing-register' + q, { waitUntil: 'domcontentloaded' });
    try {
      const b = (await (await resP).json()) as { items: RegRow[] };
      await page.getByRole('columnheader').first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      return b.items;
    } catch {
      await page.goto('about:blank');
    }
  }
  throw new Error('register not readable');
}
