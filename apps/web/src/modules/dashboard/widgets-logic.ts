// ADR-327 — My widgets: the pure rules behind the view and the Customize
// pop-up, kept out of the components so they are tested on their own
// (widgets-logic.test.ts). The server decides access (hasAccess); these only
// order, pick and compose what it sent.

import type { DashboardConfigScreen, DashCheckDeptBlock } from '@innovic/shared';

/** Department colour tokens that exist in tokens.css (`--dept-<key>`). */
const DEPT_TOKENS = new Set([
  'planning',
  'sales',
  'store',
  'design',
  'production',
  'qc',
  'purchase',
  'finance',
  'tasks',
  'system',
]);

/** A card's / chip's colour: its department token, never the server hex. */
export function deptColor(dept: string | null): string {
  return dept && DEPT_TOKENS.has(dept) ? `var(--dept-${dept})` : 'var(--text2)';
}

export interface WidgetDraft {
  /** Ticked widget keys, in the order they show. */
  widgets: string[];
  /** Ticked Quick Access page paths. */
  quickLinks: string[];
}

/** Reset to default: every widget the person may have, in registry order, and
 *  every Quick Access link that opens for them. */
export function defaultDraft(screen: DashboardConfigScreen): WidgetDraft {
  return {
    widgets: screen.widgets.filter((w) => w.hasAccess).map((w) => w.key),
    quickLinks: screen.quickLinks.filter((l) => l.hasAccess).map((l) => l.page),
  };
}

/** The pop-up's starting point: the saved layout (null = default), keeping
 *  only what the person can see today — the Save sends nothing else. */
export function initialDraft(screen: DashboardConfigScreen): WidgetDraft {
  const def = defaultDraft(screen);
  const okW = new Set(def.widgets);
  const okL = new Set(def.quickLinks);
  const savedW = screen.config.widgets;
  const savedL = screen.config.quickLinks;
  return {
    widgets: savedW ? savedW.filter((k, i) => okW.has(k) && savedW.indexOf(k) === i) : def.widgets,
    quickLinks: savedL
      ? savedL.filter((p, i) => okL.has(p) && savedL.indexOf(p) === i)
      : def.quickLinks,
  };
}

/** ▲ / ▼: swap a ticked key with its neighbour; unchanged at the ends or when
 *  the key is not ticked. */
export function moveKey(order: readonly string[], key: string, dir: -1 | 1): string[] {
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const next = [...order];
  next[i] = order[j]!;
  next[j] = key;
  return next;
}

/** Tick on = add at the end; tick off = remove. */
export function toggleKey(list: readonly string[], key: string, on: boolean): string[] {
  if (on) return list.includes(key) ? [...list] : [...list, key];
  return list.filter((k) => k !== key);
}

/** The Customize left list: ticked widgets in their order, then the rest the
 *  person may have, in registry order. */
export function customizeOrder(screen: DashboardConfigScreen, ticked: readonly string[]): string[] {
  const rest = screen.widgets
    .filter((w) => w.hasAccess && !ticked.includes(w.key))
    .map((w) => w.key);
  return [...ticked, ...rest];
}

export interface AlertRow {
  dept: DashCheckDeptBlock['dept'];
  total: number;
}

/** My Alerts: one row per department block with checks waiting — the same
 *  totals as the left-menu badges. */
export function alertRows(blocks: readonly DashCheckDeptBlock[]): {
  rows: AlertRow[];
  sum: number;
} {
  const rows = blocks.filter((b) => b.total > 0).map((b) => ({ dept: b.dept, total: b.total }));
  return { rows, sum: rows.reduce((s, r) => s + r.total, 0) };
}

/** A figure as the card prints it: numbers in Indian grouping. */
export function fmtStat(v: number | string): string {
  return typeof v === 'number' ? v.toLocaleString('en-IN') : v;
}

/** The tone words the server sends → the readable-text class suffix. */
const TONES = new Set(['red', 'green', 'amber', 'blue', 'cyan', 'purple', 'grey']);
export function toneClass(tone: string | null): string {
  return tone && TONES.has(tone) ? `wg-t-${tone}` : '';
}
