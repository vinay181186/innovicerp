// ADR-352 — when a changed Drawing Rev asks for its reason, and what the note
// on the order page says after the save.
import type { ItemRevisionDetail, ItemRevisionLinkedDoc } from '@innovic/shared';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { revReasonNeeded, useRevReasonAsked } from './rev-change-reason';
import { revChangedFacts, revFromParam } from './rev-changed-note';

const SERVER_ASKS = 'Ln 1: give a reason for changing the Drawing Rev';
const saved = (rule: 'free' | 'reason' | 'blocked') => ({
  lineNo: 1,
  revision: '3',
  revChange: { rule, docs: rule === 'free' ? [] : ['PLN-0199'] },
});

const NONE: ReadonlySet<number> = new Set();
const LN1: ReadonlySet<number> = new Set([1]);

describe('revReasonNeeded', () => {
  it('asks only when a Plan / PR exists, up and down alike', () => {
    for (const typed of ['2', '4']) {
      expect(revReasonNeeded(saved('free'), typed, NONE)).toBe(false);
      expect(revReasonNeeded(saved('reason'), typed, NONE)).toBe(true);
      expect(revReasonNeeded(saved('blocked'), typed, NONE)).toBe(false);
    }
  });

  it('asks on the line the server named, and only there', () => {
    expect(revReasonNeeded(saved('free'), '2', LN1)).toBe(true);
    expect(revReasonNeeded(saved('blocked'), '2', LN1)).toBe(true);
    expect(revReasonNeeded({ ...saved('free'), lineNo: 2 }, '2', LN1)).toBe(false);
    expect(revReasonNeeded({ lineNo: 1, revision: '3' }, '2', LN1)).toBe(true);
  });

  it('never asks for a new line, an unchanged Rev or an empty box', () => {
    expect(revReasonNeeded(undefined, '2', LN1)).toBe(false);
    expect(revReasonNeeded(saved('reason'), ' 3 ', LN1)).toBe(false);
    expect(revReasonNeeded(saved('reason'), '', LN1)).toBe(false);
  });
});

describe('useRevReasonAsked', () => {
  it('stays asked after the next Save clears the message', () => {
    const { result, rerender } = renderHook(
      ({ msg }: { msg: string | null }) => useRevReasonAsked(msg),
      { initialProps: { msg: 'Ln 1: PO IN-PO-00012 exists' as string | null } },
    );
    expect([...result.current]).toEqual([]);
    rerender({ msg: SERVER_ASKS });
    expect([...result.current]).toEqual([1]);
    rerender({ msg: null });
    expect([...result.current]).toEqual([1]);
  });
});

describe('revFromParam', () => {
  const line = (id: string, revision: string, itemRevisionId: string | null) => ({
    id,
    lineNo: 1,
    revision,
    itemRevisionId,
  });
  it('names only saved lines whose Rev text changed, with the old Rev record', () => {
    const before = [line('a', '3', 'r3'), line('b', '1', 'r1'), line('c', '5', null)];
    const after = [
      line('a', '2', 'r2'),
      line('b', '1', 'r1'),
      line('c', '4', null),
      line('new', '0', 'r0'),
    ];
    expect(revFromParam(before, after)).toBe('a:r3,c:');
    expect(revFromParam(before, before)).toBeUndefined();
  });
});

describe('revChangedFacts', () => {
  const doc = (
    docType: ItemRevisionLinkedDoc['docType'],
    code: string,
    status: string | null = null,
  ): ItemRevisionLinkedDoc => ({ docType, docId: code, code, lineNo: null, status });
  const rev = (over: Partial<ItemRevisionDetail>): ItemRevisionDetail =>
    ({
      releaseStatus: 'unverified',
      routeCardId: null,
      linkedDocs: [],
      ...over,
    }) as ItemRevisionDetail;
  const line = { revChange: { rule: 'reason' as const, docs: ['PLN-0199', 'IN-PR-00004'] } };

  it("names this line's moved Plan, not another order's Plan on the same Rev", () => {
    const facts = revChangedFacts(
      line,
      rev({ routeCardId: 'rc', linkedDocs: [doc('route_card', 'RC-0050')] }),
      rev({ linkedDocs: [doc('plan', 'PLN-0199'), doc('plan', 'PLN-0007')] }),
    );
    expect(facts.movedPlans.map((d) => d.code)).toEqual(['PLN-0199']);
    expect(facts.oldLeftOver).toBe(true);
    expect(facts.needsRouteCard).toBe(true);
  });

  it('does not call the old Rev left over while another document uses it', () => {
    const facts = revChangedFacts(
      line,
      rev({
        linkedDocs: [
          doc('so_line', 'IN-SO-00012', 'open'),
          doc('so_line', 'IN-SO-00012', 'open'),
          doc('so_line', 'IN-SO-00013', 'cancelled'),
        ],
      }),
      rev({}),
    );
    expect(facts.oldUsedBy.map((d) => d.code)).toEqual(['IN-SO-00012']);
    expect(facts.oldLeftOver).toBe(false);
    expect(facts.needsRouteCard).toBe(false);
  });

  it('does not call the old Rev left over while a BOM or stock carries it', () => {
    expect(revChangedFacts(line, rev({ usedElsewhere: true }), rev({})).oldLeftOver).toBe(false);
  });

  it('says nothing about an old Rev that is already Obsolete', () => {
    expect(revChangedFacts(line, rev({ releaseStatus: 'obsolete' }), rev({})).oldLeftOver).toBe(
      false,
    );
  });
});
