import { test } from '@playwright/test';
import { connect, log } from './sostatus-api';

test('probe TEST api for ADR-320', async ({ page, request }) => {
  const api = await connect(page, request);
  log('base ' + api.base);
  for (const p of (process.env.PROBE ?? '/sales-orders?search=T0237A27128').split(',')) {
    const r = await api.call('GET', p);
    log(`${p} -> ${r.status} ${r.text.slice(0, 1500)}`);
  }
});
