// ADR-335 — the Access Control save lock for the 🗑 Delete tick. The helpers
// live in delete-tick.ts (no db / env), so this file never connects; run it via
// `pnpm --filter @innovic/api test:unit`.

import type { AccessFormPerms, AccessFormsMap } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { AuthorizationError } from '../../lib/errors';
import {
  assertDeleteTickLock,
  deleteTickChanges,
  deleteTickLogDetail,
  stripNonTickDeletes,
} from './delete-tick';

const acc = (forms: AccessFormsMap, over: { auditor?: boolean } = {}) => ({
  fullAccess: false,
  auditor: false,
  departments: {},
  forms,
  ...over,
});

const p = (x: Partial<AccessFormPerms>): AccessFormPerms => ({
  view: false,
  entry: false,
  advance: false,
  edit: false,
  approve: false,
  price: false,
  priceOff: false,
  viewOff: false,
  entryOff: false,
  advanceOff: false,
  editOff: false,
  approveOff: false,
  delete: false,
  ...x,
});

describe('Delete tick save lock — ADR-335', () => {
  it('a non-L6 admin who GIVES a Delete tick is refused', () => {
    const changes = deleteTickChanges(
      acc({}),
      acc({ item_create: p({ view: true, delete: true }) }),
    );
    expect(changes.given).toEqual(['item_create']);
    expect(() => assertDeleteTickLock(changes.given, false)).toThrow(AuthorizationError);
    expect(() => assertDeleteTickLock(changes.given, false)).toThrow(
      'Only a Super Admin can give the Delete tick.',
    );
  });

  it('a non-L6 admin may REMOVE a Delete tick (also by a tier change wiping it)', () => {
    const stored: AccessFormsMap = { vendor_create: p({ view: true, delete: true }) };
    const removedByUntick = deleteTickChanges(
      acc(stored),
      acc({ vendor_create: p({ view: true }) }),
    );
    const removedByWipe = deleteTickChanges(acc(stored), acc({}));
    expect(removedByUntick).toEqual({ given: [], removed: ['vendor_create'] });
    expect(removedByWipe).toEqual({ given: [], removed: ['vendor_create'] });
    expect(() => assertDeleteTickLock(removedByWipe.given, false)).not.toThrow();
  });

  it('a non-L6 admin re-saving a tick that is already stored is fine', () => {
    const stored: AccessFormsMap = { item_create: p({ view: true, delete: true }) };
    const changes = deleteTickChanges(acc(stored), acc(stored));
    expect(changes).toEqual({ given: [], removed: [] });
    expect(() => assertDeleteTickLock(changes.given, false)).not.toThrow();
  });

  it('an L6 Super Admin may give it', () => {
    const changes = deleteTickChanges(acc({}), acc({ client_create: p({ delete: true }) }));
    expect(() => assertDeleteTickLock(changes.given, true)).not.toThrow();
  });

  it('a Delete tick on a page outside DELETE_TICK_FORMS is dropped, not stored', () => {
    const out = stripNonTickDeletes({
      rc_create: p({ delete: true }),
      item_create: p({ delete: true }),
    });
    expect(out.rc_create?.delete).toBe(false);
    expect(out.rc_create?.view).toBe(false); // dropped before the cascade, so no View either
    expect(out.item_create?.delete).toBe(true);
    // and so it can never count as "given"
    expect(deleteTickChanges(acc({}), acc(out)).given).toEqual(['item_create']);
  });

  it('the activity log says which ticks were given and removed', () => {
    const detail = deleteTickLogDetail({ given: ['item_create'], removed: ['vendor_create'] });
    expect(detail).toMatch(/^; Delete tick \+.+ −.+$/);
    expect(deleteTickLogDetail({ given: [], removed: [] })).toBe('');
  });

  it('reviving a stored but inactive tick (Auditor removed) still needs an L6', () => {
    const forms = { item_create: p({ view: true, delete: true }) };
    const changes = deleteTickChanges(acc(forms, { auditor: true }), acc(forms));
    expect(changes.given).toEqual(['item_create']);
    expect(() => assertDeleteTickLock(changes.given, false)).toThrow(AuthorizationError);
  });

  it('reviving a tick held back by Hide page still needs an L6', () => {
    const changes = deleteTickChanges(
      acc({ client_create: p({ delete: true, viewOff: true }) }),
      acc({ client_create: p({ view: true, delete: true }) }),
    );
    expect(changes.given).toEqual(['client_create']);
  });
});
