// ADR-327 — My widgets follow each person's access. Pure — no database (the
// access reader and the DB context are replaced); run it via
// `pnpm --filter @innovic/api test:unit`.

import { DASHBOARD_WIDGETS, type EffectiveAccess } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../access-control/service', () => ({ getMyAccess: vi.fn() }));
vi.mock('../../db/with-user-context', () => ({ withUserContext: vi.fn() }));

const { canSeeWidget, widgetLock } = await import('./access');
const { cleanQuickLinks, currentQuickLinks, mergeSavedWidgets } = await import('./config-service');

const widget = (key: string) => {
  const w = DASHBOARD_WIDGETS.find((x) => x.key === key);
  if (!w) throw new Error(`${key} widget missing`);
  return w;
};
const cost = widget('cost_summary');

const dash = (
  departments: EffectiveAccess['departments'],
  forms: Record<string, unknown> = {},
  isAdmin = false,
) => ({
  role: isAdmin ? 'admin' : 'manager',
  isAdmin,
  isManager: !isAdmin,
  eff: {
    fullAccess: false,
    auditor: false,
    drawingDownload: false,
    drawingPrint: false,
    drawingRelease: false,
    undoChain: false,
    departments,
    forms: forms as EffectiveAccess['forms'],
  },
});

describe('widgetLock — department, then page, then price', () => {
  it('no department: dept lock, even though page and price would also fail', () => {
    expect(widgetLock(dash({}), cost)).toEqual({
      reason: 'dept',
      label: 'Needs Purchase access',
    });
  });

  it('department but page hidden: page lock, even though price would also fail', () => {
    const a = dash({ purchase: 'L1' }, { po_create: { viewOff: true } });
    expect(widgetLock(a, cost)).toEqual({
      reason: 'page',
      label: 'Purchase Orders page is not open for you',
    });
  });

  it('department and page, no price right: price lock', () => {
    expect(widgetLock(dash({ purchase: 'L1' }), cost)).toEqual({
      reason: 'price',
      label: 'Needs the price right (Purchase)',
    });
  });

  it('all three pass: no lock; canSeeWidget agrees with widgetLock', () => {
    const a = dash({ purchase: 'L2' });
    expect(widgetLock(a, cost)).toEqual({ reason: null, label: null });
    expect(canSeeWidget(a, cost)).toBe(true);
    expect(canSeeWidget(dash({ purchase: 'L1' }), cost)).toBe(false);
  });

  it('admin sees every widget', () => {
    for (const w of DASHBOARD_WIDGETS) {
      expect(widgetLock(dash({}, {}, true), w).reason).toBeNull();
    }
  });

  it('a store widget names the Store department', () => {
    expect(widgetLock(dash({}), widget('stock_alerts')).label).toBe('Needs Store access');
  });
});

describe('mergeSavedWidgets — save keeps hidden widgets, drops unknown', () => {
  const visible = new Set(['open_sos', 'my_tasks']);
  const canSee = (k: string) => visible.has(k);

  it('sent order first, then saved widgets the person cannot see now', () => {
    expect(
      mergeSavedWidgets(
        ['my_tasks', 'open_sos'],
        ['open_sos', 'stock_alerts', 'po_status'],
        canSee,
      ),
    ).toEqual(['my_tasks', 'open_sos', 'stock_alerts', 'po_status']);
  });

  it('a visible saved widget not sent was switched off — dropped', () => {
    expect(mergeSavedWidgets(['my_tasks'], ['open_sos', 'my_tasks'], canSee)).toEqual(['my_tasks']);
  });

  it('unknown keys dropped (sent or saved), duplicates kept once', () => {
    expect(
      mergeSavedWidgets(['open_sos', 'nope', 'open_sos'], ['gone_widget', 'stock_alerts'], canSee),
    ).toEqual(['open_sos', 'stock_alerts']);
  });

  it('no saved row: only the sent keys', () => {
    expect(mergeSavedWidgets(['open_sos'], null, canSee)).toEqual(['open_sos']);
  });
});

describe('quick links', () => {
  it('old Day Log path reads as the Task Board Day Log view', () => {
    expect(currentQuickLinks(['/daily-task-reports'])).toEqual(['/task-board?view=daylog']);
  });

  it('save maps renamed paths, drops unknown, de-duplicates', () => {
    expect(
      cleanQuickLinks([
        '/daily-task-reports',
        '/task-board?view=daylog',
        '/not-a-page',
        '/qc-dashboard',
      ]),
    ).toEqual(['/task-board?view=daylog', '/qc-call-register']);
  });
});
