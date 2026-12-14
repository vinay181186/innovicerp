// ADR-320 SO Status verification — API helper (TEST stack only).
// Not a *.spec.ts. Captures the logged-in browser's API host + bearer token and
// calls the same HTTP API the screens call (server validation applies; no SQL).
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

export const SHOTS = 'C:/Innovic_projects/innovic-erp/wt-sostatus/apps/web/.playwright/sostatus-shots';
mkdirSync(SHOTS, { recursive: true });

export interface Api {
  base: string;
  token: string;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any; text: string }>;
}

export async function connect(page: Page, request: APIRequestContext): Promise<Api> {
  let base = '';
  let token = '';
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.host.includes('railway.app')) {
      base = u.origin;
      const a = r.headers()['authorization'];
      if (a) token = a;
    }
  });
  await page.goto('/sales-orders', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => (base && token ? 'ok' : ''), { timeout: 60_000 }).toBe('ok');
  expect(base, 'REFUSING: not the TEST api').toContain('api-test-');
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await request.fetch(base + path, {
      method,
      headers: { authorization: token, 'content-type': 'application/json' },
      data: body === undefined ? undefined : JSON.stringify(body),
      timeout: 60_000,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not json */
    }
    return { status: res.status(), json, text };
  };
  return { base, token, call };
}

export function log(msg: string): void {
  // eslint-disable-next-line no-console
  console.log('>> ' + msg);
}
