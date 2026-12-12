// ADR-335 — requireDeleteRight with and without a page. getMyAccess is
// replaced so the file never touches a database; run it via
// `pnpm --filter @innovic/api test:unit`.

import type { EffectiveAccess } from '@innovic/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../db/with-user-context';

const access = vi.hoisted(() => ({ current: null as EffectiveAccess | null }));

vi.mock('../modules/access-control/service', () => ({
  getMyAccess: vi.fn(async () => access.current),
}));

const { requireDeleteRight, hasDeleteRight } = await import('./access');
const { AuthorizationError } = await import('./errors');

const user = (role: AuthContext['role'] = 'manager'): AuthContext => ({
  id: 'u1',
  email: 'u1@innovic.test',
  companyId: '00000000-0000-0000-0000-0000000000c1',
  role,
  isActive: true,
});

const base: EffectiveAccess = {
  fullAccess: false,
  auditor: false,
  drawingDownload: false,
  drawingPrint: false,
  drawingRelease: false,
  undoChain: false,
  departments: { store: 'L4' },
  forms: {},
};
const withTick = (formKey: string): EffectiveAccess => ({
  ...base,
  forms: { [formKey]: { view: true, delete: true } as never },
});

beforeEach(() => {
  access.current = base;
});

describe('requireDeleteRight — ADR-335', () => {
  it('a non-L6 with the Item Master Delete tick may delete Items', async () => {
    access.current = withTick('item_create');
    await expect(requireDeleteRight(user(), 'Items', 'item_create')).resolves.toBeUndefined();
  });

  it('without the tick, the refusal names the page and the tick', async () => {
    await expect(requireDeleteRight(user(), 'Items', 'item_create')).rejects.toThrow(
      'You need the Delete tick on',
    );
    await expect(requireDeleteRight(user(), 'Items', 'item_create')).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('a tick on one master does not open another', async () => {
    access.current = withTick('client_create');
    expect(await hasDeleteRight(user(), 'vendor_create')).toBe(false);
    expect(await hasDeleteRight(user(), 'client_create')).toBe(true);
  });

  it('with no page it stays L6 only, even with a tick', async () => {
    access.current = withTick('item_create');
    await expect(requireDeleteRight(user(), 'Route Cards')).rejects.toThrow(
      'Only an L6 Super Admin can delete Route Cards',
    );
    access.current = { ...base, fullAccess: true };
    await expect(requireDeleteRight(user(), 'Route Cards')).resolves.toBeUndefined();
  });

  it('an L7 Auditor never deletes, tick or not', async () => {
    access.current = { ...withTick('item_create'), auditor: true };
    expect(await hasDeleteRight(user(), 'item_create')).toBe(false);
  });

  it('admin role passes without reading access', async () => {
    access.current = null;
    expect(await hasDeleteRight(user('admin'), 'item_create')).toBe(true);
  });
});
