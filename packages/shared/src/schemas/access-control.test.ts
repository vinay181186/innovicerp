// ADR-231 — the Advance right. These pin the access model itself: the tier
// table, the per-page cascade and the effective-perms union every screen and
// every server gate reads. Before ADR-231 none of this had a unit test.
import { describe, expect, it } from 'vitest';
import { ACCESS_TIERS, accessTier, tierPermsForDept } from '../enums/access-control';
import {
  accessFormPermsSchema,
  canAdvanceForm,
  canDeleteForm,
  canDeleteRecords,
  activityLogUserIds,
  canUndoChain,
  cascadeFormPerms,
  effectiveAccessSchema,
  effectiveFormPerms,
  emptyFormPerms,
  type AccessFormPerms,
  type EffectiveAccess,
} from './access-control';

function access(over: Partial<EffectiveAccess> = {}): EffectiveAccess {
  return {
    fullAccess: false,
    auditor: false,
    drawingDownload: false,
    drawingPrint: false,
    drawingRelease: false,
    undoChain: false,
    departments: {},
    forms: {},
    ...over,
  };
}

function ticks(over: Partial<AccessFormPerms>): AccessFormPerms {
  return { ...emptyFormPerms(), ...over };
}

// prodorder_create (Production Orders) and nc_dispose (NC Register) are the
// two pages the change was made for; both sit in a different department.
const PRO = 'prodorder_create' as const;
const NC = 'nc_dispose' as const;

describe('tier table', () => {
  it('gives Advance to L2, L3, L4 and L5 — not L1', () => {
    const adv = Object.fromEntries(ACCESS_TIERS.map((t) => [t.key, t.perms.advance]));
    expect(adv).toEqual({ L1: false, L2: true, L3: true, L4: true, L5: true });
  });

  it('leaves Edit where it was — L2 and L4 still cannot change a saved record', () => {
    expect(accessTier('L2').perms.edit).toBe(false);
    expect(accessTier('L4').perms.edit).toBe(false);
    expect(accessTier('L4').perms.entry).toBe(false);
  });

  it('carries Advance through tierPermsForDept', () => {
    expect(tierPermsForDept('production', 'L2').advance).toBe(true);
    expect(tierPermsForDept('production', 'L1').advance).toBe(false);
  });
});

describe('stored per-page ticks', () => {
  it('reads a row saved before Advance existed as "not ticked", with no backfill', () => {
    const old = accessFormPermsSchema.parse({ view: true, entry: true, edit: false });
    expect(old.advance).toBe(false);
    expect(old.advanceOff).toBe(false);
  });
});

describe('cascade', () => {
  it('Edit includes Advance, so an old Edit tick still grants Close', () => {
    const c = cascadeFormPerms(ticks({ edit: true }));
    expect(c).toMatchObject({ view: true, entry: true, advance: true, edit: true });
  });

  it('Entry does NOT include Advance', () => {
    const c = cascadeFormPerms(ticks({ entry: true }));
    expect(c).toMatchObject({ view: true, entry: true, advance: false, edit: false });
  });

  it('Advance alone includes View and nothing else', () => {
    const c = cascadeFormPerms(ticks({ advance: true }));
    expect(c).toMatchObject({ view: true, entry: false, advance: true, edit: false });
  });

  it('Entry + Advance, no Edit — the owner example', () => {
    const c = cascadeFormPerms(ticks({ entry: true, advance: true }));
    expect(c).toMatchObject({ view: true, entry: true, advance: true, edit: false });
  });

  it('passes advanceOff through untouched', () => {
    expect(cascadeFormPerms(ticks({ edit: true, advanceOff: true })).advanceOff).toBe(true);
  });
});

describe('effective perms', () => {
  it('Production L2, no ticks: can close a Production Order, cannot edit one', () => {
    const p = effectiveFormPerms(access({ departments: { production: 'L2' } }), PRO);
    expect(p).toMatchObject({ view: true, entry: true, advance: true, edit: false });
  });

  it('QC L2: can dispose an NC, cannot scrap (no Approve)', () => {
    const p = effectiveFormPerms(access({ departments: { qc: 'L2' } }), NC);
    expect(p.advance).toBe(true);
    expect(p.approve).toBe(false);
  });

  it('QC L4: can dispose AND scrap, still cannot create or edit', () => {
    const p = effectiveFormPerms(access({ departments: { qc: 'L4' } }), NC);
    expect(p).toMatchObject({ entry: false, advance: true, edit: false, approve: true });
  });

  it('L1 Viewer: no Advance', () => {
    expect(canAdvanceForm(access({ departments: { production: 'L1' } }), PRO)).toBe(false);
  });

  it("only the page's own department counts", () => {
    // Production L2 says nothing about NC Register (QC).
    expect(canAdvanceForm(access({ departments: { production: 'L2' } }), NC)).toBe(false);
  });

  it('an Advance tick grants it below the tier, on that page only', () => {
    const eff = access({
      departments: { production: 'L1' },
      forms: { [PRO]: ticks({ advance: true }) },
    });
    expect(canAdvanceForm(eff, PRO)).toBe(true);
    expect(canAdvanceForm(eff, 'jc_create')).toBe(false);
  });

  it('"No advance" takes Advance away from the tier — and only Advance', () => {
    const eff = access({
      departments: { production: 'L2' },
      forms: { [PRO]: ticks({ advanceOff: true }) },
    });
    const p = effectiveFormPerms(eff, PRO);
    expect(p).toMatchObject({ view: true, entry: true, advance: false });
    // other pages in the same department keep it
    expect(canAdvanceForm(eff, 'jc_create')).toBe(true);
  });

  it('"No edit" on an L3 leaves Advance — can close, cannot correct', () => {
    const eff = access({
      departments: { production: 'L3' },
      forms: { [PRO]: ticks({ editOff: true }) },
    });
    expect(effectiveFormPerms(eff, PRO)).toMatchObject({ advance: true, edit: false });
  });

  it('"Hide page" removes Advance with everything else', () => {
    const eff = access({
      departments: { production: 'L5' },
      forms: { [PRO]: ticks({ viewOff: true }) },
    });
    expect(effectiveFormPerms(eff, PRO)).toMatchObject({
      view: false,
      advance: false,
      edit: false,
    });
  });

  it('an old Edit tick on an L1 still grants Advance', () => {
    const eff = access({
      departments: { production: 'L1' },
      forms: { [PRO]: ticks({ edit: true }) },
    });
    expect(canAdvanceForm(eff, PRO)).toBe(true);
  });

  it('Full Access ignores "No advance"', () => {
    const eff = access({ fullAccess: true, forms: { [PRO]: ticks({ advanceOff: true }) } });
    expect(canAdvanceForm(eff, PRO)).toBe(true);
  });

  it('an Auditor reads but never advances', () => {
    const p = effectiveFormPerms(access({ auditor: true }), PRO);
    expect(p.view).toBe(true);
    expect(p.advance).toBe(false);
  });

  it('no access loaded yet → nothing', () => {
    expect(canAdvanceForm(null, PRO)).toBe(false);
  });
});

// ADR-232 — Access Control ticks alone decide; the derived role no longer
// gates writes, so these two rules must hold in the matrix itself.
describe('ADR-232 auditor and delete', () => {
  it('gives an Auditor view only, even with a stored write tier and ticks', () => {
    const eff = access({
      auditor: true,
      departments: { qc: 'L5' },
      forms: { [NC]: ticks({ entry: true, edit: true, approve: true, advance: true }) },
    });
    const p = effectiveFormPerms(eff, NC);
    expect(p.view).toBe(true);
    expect([p.entry, p.advance, p.edit, p.approve]).toEqual([false, false, false, false]);
  });

  it('lets an all-L1 user use the one page they were ticked on', () => {
    const eff = access({
      departments: { qc: 'L1', production: 'L1' },
      forms: { [NC]: ticks({ entry: true }) },
    });
    expect(effectiveFormPerms(eff, NC).entry).toBe(true);
    expect(effectiveFormPerms(eff, PRO).entry).toBe(false);
  });

  it('gives Delete to Super Admin only — never to an L5 head', () => {
    expect(canDeleteRecords(access({ fullAccess: true }))).toBe(true);
    expect(canDeleteRecords(access({ departments: { qc: 'L5' } }))).toBe(false);
    expect(canDeleteRecords(access({ auditor: true }))).toBe(false);
    expect(canDeleteRecords(null)).toBe(false);
  });
});

describe('canUndoChain (migration 0266)', () => {
  it('is false with no access row', () => {
    expect(canUndoChain(null)).toBe(false);
    expect(canUndoChain(undefined)).toBe(false);
  });
  it('is false by default, true when ticked', () => {
    expect(canUndoChain(access())).toBe(false);
    expect(canUndoChain(access({ undoChain: true }))).toBe(true);
  });
  it('L6 Full Access always holds it', () => {
    expect(canUndoChain(access({ fullAccess: true }))).toBe(true);
  });
  it('L7 Auditor does not get it from the level', () => {
    expect(canUndoChain(access({ auditor: true }))).toBe(false);
  });
  it('a stored payload without the field parses to false', () => {
    const parsed = effectiveAccessSchema.parse({ fullAccess: false, departments: {}, forms: {} });
    expect(parsed.undoChain).toBe(false);
  });
});

// ADR-335 (owner 2026-12-12): the 🗑 Delete tick per page replaces "delete = L6 only".
describe('Delete tick (ADR-335)', () => {
  const ITEM = 'item_create' as const;
  const GRN = 'grn_create' as const;

  it('no tier grants Delete — not even L5', () => {
    for (const t of ['L1', 'L2', 'L3', 'L4', 'L5'] as const) {
      expect(canDeleteForm(access({ departments: { store: t } }), ITEM)).toBe(false);
    }
  });

  it('the page tick grants Delete on THAT page only', () => {
    const eff = access({
      departments: { store: 'L2' },
      forms: { [ITEM]: ticks({ delete: true }) },
    });
    expect(canDeleteForm(eff, ITEM)).toBe(true);
    expect(canDeleteForm(eff, GRN)).toBe(false);
  });

  it('Delete implies View (cascade) — a Delete-only tick can open the page', () => {
    const eff = access({ forms: { [ITEM]: ticks({ delete: true }) } });
    expect(effectiveFormPerms(eff, ITEM).view).toBe(true);
    expect(cascadeFormPerms(ticks({ delete: true })).view).toBe(true);
    expect(cascadeFormPerms(ticks({ edit: true, delete: true })).delete).toBe(true);
    expect(cascadeFormPerms(ticks({ edit: true })).delete).toBe(false);
  });

  it('Hide page beats the Delete tick', () => {
    const eff = access({
      departments: { store: 'L3' },
      forms: { [ITEM]: ticks({ delete: true, viewOff: true }) },
    });
    expect(canDeleteForm(eff, ITEM)).toBe(false);
  });

  it('the L7 Auditor never deletes, even with the tick', () => {
    const eff = access({ auditor: true, forms: { [ITEM]: ticks({ delete: true }) } });
    expect(canDeleteForm(eff, ITEM)).toBe(false);
  });

  it('L6 Super Admin deletes everywhere; canDeleteRecords stays L6-only', () => {
    expect(canDeleteForm(access({ fullAccess: true }), ITEM)).toBe(true);
    expect(canDeleteRecords(access({ fullAccess: true }))).toBe(true);
    expect(
      canDeleteRecords(
        access({ departments: { store: 'L5' }, forms: { [ITEM]: ticks({ delete: true }) } }),
      ),
    ).toBe(false);
  });

  it('the tick works only on Item, Customer and Vendor Master', () => {
    const SO = 'so_create' as const;
    const MACHINE = 'machine_create' as const;
    const eff = access({
      departments: { sales: 'L5', production: 'L5' },
      forms: { [SO]: ticks({ delete: true }), [MACHINE]: ticks({ delete: true }) },
    });
    expect(canDeleteForm(eff, SO)).toBe(false);
    expect(canDeleteForm(eff, MACHINE)).toBe(false);
    for (const k of ['item_create', 'client_create', 'vendor_create'] as const) {
      expect(canDeleteForm(access({ forms: { [k]: ticks({ delete: true }) } }), k)).toBe(true);
    }
    expect(canDeleteForm(access({ fullAccess: true }), SO)).toBe(true);
  });

  it('a row stored before ADR-335 parses with delete false', () => {
    const old = accessFormPermsSchema.parse({ view: true, entry: true, edit: true });
    expect(old.delete).toBe(false);
  });
});

describe('activityLogUserIds (ADR-345)', () => {
  const me = { id: 'me', role: 'manager' };
  const eff = { fullAccess: false, auditor: false };
  it('own entries only when nothing is set, and with no access row', () => {
    expect(activityLogUserIds(eff, me)).toEqual(['me']);
    expect(activityLogUserIds(null, me)).toEqual(['me']);
  });
  it('the chosen users plus own, each once', () => {
    expect(activityLogUserIds({ ...eff, activityLogUsers: ['a', 'me', 'a'] }, me)).toEqual([
      'me',
      'a',
    ]);
  });
  it('everyone for All users, L6, L7 Auditor and admin', () => {
    expect(activityLogUserIds({ ...eff, activityLogAll: true }, me)).toBeNull();
    expect(activityLogUserIds({ ...eff, fullAccess: true }, me)).toBeNull();
    expect(activityLogUserIds({ ...eff, auditor: true }, me)).toBeNull();
    expect(activityLogUserIds(eff, { id: 'x', role: 'admin' })).toBeNull();
  });
});
