// ADR-327 — the pure rules behind My widgets and Customize widgets.
import type {
  DashboardConfigScreen,
  DashCheckDeptBlock,
  RegistryQuickLink,
  RegistryWidget,
} from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import {
  alertRows,
  customizeOrder,
  defaultDraft,
  deptColor,
  initialDraft,
  moveKey,
  toggleKey,
} from './widgets-logic';

const w = (key: string, hasAccess: boolean): RegistryWidget => ({
  key,
  label: key,
  desc: '',
  icon: '',
  color: '',
  dept: 'sales',
  navPage: '/sales-orders',
  hasAccess,
  lockReason: hasAccess ? null : 'dept',
  lockLabel: hasAccess ? null : 'Needs Sales & CRM access',
});
const l = (page: string, hasAccess: boolean): RegistryQuickLink => ({
  page,
  label: page,
  icon: '',
  color: '',
  dept: 'sales',
  hasAccess,
});

function screen(config: DashboardConfigScreen['config']): DashboardConfigScreen {
  return {
    config,
    widgets: [w('a', true), w('b', true), w('locked', false), w('c', true)],
    quickLinks: [l('/x', true), l('/no', false), l('/y', true)],
  };
}

describe('moveKey', () => {
  it('moves up and down', () => {
    expect(moveKey(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveKey(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
  });
  it('does nothing at the ends or for an unticked key', () => {
    expect(moveKey(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moveKey(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
    expect(moveKey(['a', 'b'], 'z', 1)).toEqual(['a', 'b']);
  });
});

describe('toggleKey', () => {
  it('adds once at the end and removes', () => {
    expect(toggleKey(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleKey(['a', 'b'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleKey(['a', 'b'], 'a', false)).toEqual(['b']);
  });
});

describe('defaultDraft (Reset to default)', () => {
  it('is every widget and link the person may have, registry order', () => {
    expect(defaultDraft(screen({ widgets: ['c'], quickLinks: [] }))).toEqual({
      widgets: ['a', 'b', 'c'],
      quickLinks: ['/x', '/y'],
    });
  });
});

describe('initialDraft', () => {
  it('null config = default', () => {
    expect(initialDraft(screen({ widgets: null, quickLinks: null }))).toEqual({
      widgets: ['a', 'b', 'c'],
      quickLinks: ['/x', '/y'],
    });
  });
  it('keeps the saved order, drops what is locked, unknown or repeated', () => {
    expect(
      initialDraft(
        screen({ widgets: ['c', 'locked', 'gone', 'a', 'c'], quickLinks: ['/no', '/y'] }),
      ),
    ).toEqual({ widgets: ['c', 'a'], quickLinks: ['/y'] });
  });
});

describe('customizeOrder', () => {
  it('ticked first in their order, then the rest the person may have', () => {
    expect(customizeOrder(screen({ widgets: null, quickLinks: null }), ['c', 'a'])).toEqual([
      'c',
      'a',
      'b',
    ]);
  });
});

describe('alertRows (My Alerts)', () => {
  const block = (dept: DashCheckDeptBlock['dept'], total: number): DashCheckDeptBlock => ({
    dept,
    total,
    checks: [],
  });
  it('one row per department with checks waiting, and their sum', () => {
    expect(alertRows([block('sales', 3), block('store', 0), block('purchase', 7)])).toEqual({
      rows: [
        { dept: 'sales', total: 3 },
        { dept: 'purchase', total: 7 },
      ],
      sum: 10,
    });
  });
  it('nothing waiting = no rows', () => {
    expect(alertRows([block('qc', 0)])).toEqual({ rows: [], sum: 0 });
  });
});

describe('deptColor', () => {
  it('uses the department token, never a hex', () => {
    expect(deptColor('store')).toBe('var(--dept-store)');
    expect(deptColor(null)).toBe('var(--text2)');
    expect(deptColor('unknown')).toBe('var(--text2)');
  });
});
