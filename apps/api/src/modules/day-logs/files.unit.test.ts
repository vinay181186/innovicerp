// Day Log files (ADR-341) — the two rules that need no database.

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db/client', () => ({ db: {} }));
vi.mock('../../lib/supabase-admin', () => ({ supabaseAdmin: {} }));

import { isGone, safeName } from './files';

describe('safeName', () => {
  it('never holds "..", also when the 100-character cut ends on a dot', () => {
    for (const name of [`${'a'.repeat(99)}.rev2-final.pdf`, 'a..b...pdf', '..pdf']) {
      expect(safeName(name)).not.toContain('..');
      expect(safeName(name).endsWith('.pdf')).toBe(true);
    }
  });
});

describe('isGone', () => {
  it('is true only when the store says it holds no such file', () => {
    expect(isGone({ status: 400, statusCode: '404' })).toBe(true);
    expect(isGone({ status: 404 })).toBe(true);
    expect(isGone({ status: 500, statusCode: '500' })).toBe(false);
    expect(isGone({})).toBe(false);
  });
});
