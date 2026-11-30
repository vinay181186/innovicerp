// Dashboard config service — per-user home layout preference (widgets +
// quick links). Mirror of legacy _dashConfigScreen / _dashSaveConfig.

import type {
  DashboardConfig,
  DashboardConfigScreen,
  RegistryQuickLink,
  RegistryWidget,
  SaveDashboardConfigInput,
} from '@innovic/shared';
import { DASHBOARD_QUICK_LINKS, DASHBOARD_WIDGETS } from '@innovic/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { dashboardConfig } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError } from '../../lib/errors';
import { canSeeLink, type DashAccess, loadAccess, widgetLock } from './access';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

async function loadRow(
  tx: DbTransaction,
  companyId: string,
  userId: string,
): Promise<typeof dashboardConfig.$inferSelect | undefined> {
  const rows = await tx
    .select()
    .from(dashboardConfig)
    .where(
      and(
        eq(dashboardConfig.companyId, companyId),
        eq(dashboardConfig.userId, userId),
        isNull(dashboardConfig.deletedAt),
      ),
    )
    .limit(1);
  return rows[0];
}

// Quick links are saved per user by PATH. Pages that were renamed since keep
// their old path in saved configs; read them as the new one so the user's
// chips do not silently vanish from the home page.
const RENAMED_QUICK_LINKS: Readonly<Record<string, string>> = {
  '/qc-dashboard': '/qc-call-register',
  '/qc-documents': '/qc-docs',
  '/bom-master': '/bom-masters',
  '/shop-floor': '/production-dashboard',
  // ADR-327: the Day Log is a Task Board view now.
  '/daily-task-reports': '/task-board?view=daylog',
};

export function currentQuickLinks(saved: string[] | null | undefined): string[] | null {
  if (!saved) return null;
  return [...new Set(saved.map((p) => RENAMED_QUICK_LINKS[p] ?? p))];
}

export function rowToConfig(row: typeof dashboardConfig.$inferSelect | undefined): DashboardConfig {
  return {
    widgets: row?.widgets ?? null,
    quickLinks: currentQuickLinks(row?.quickLinks),
  };
}

export async function getConfig(user: AuthContext): Promise<DashboardConfig> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => rowToConfig(await loadRow(tx, companyId, user.id)));
}

function widgetRegistry(a: DashAccess): RegistryWidget[] {
  return DASHBOARD_WIDGETS.map((w) => {
    // ADR-327: one rule (widgetLock) gives both hasAccess and the reason.
    const lock = widgetLock(a, w);
    return {
      key: w.key,
      label: w.label,
      desc: w.desc,
      icon: w.icon,
      color: w.color,
      dept: w.dept,
      navPage: w.navPage,
      hasAccess: lock.reason === null,
      lockReason: lock.reason,
      lockLabel: lock.label,
    };
  });
}

function quickLinkRegistry(a: DashAccess): RegistryQuickLink[] {
  return DASHBOARD_QUICK_LINKS.map((l) => ({
    page: l.page,
    label: l.label,
    icon: l.icon,
    color: l.color,
    dept: l.dept,
    hasAccess: canSeeLink(a, l.dept, l.page),
  }));
}

export async function getConfigScreen(user: AuthContext): Promise<DashboardConfigScreen> {
  const companyId = requireCompany(user);
  const a = await loadAccess(user);
  return withUserContext(user, async (tx) => ({
    config: rowToConfig(await loadRow(tx, companyId, user.id)),
    widgets: widgetRegistry(a),
    quickLinks: quickLinkRegistry(a),
  }));
}

const WIDGET_KEYS: ReadonlySet<string> = new Set(DASHBOARD_WIDGETS.map((w) => w.key));
const QUICK_LINK_PAGES: ReadonlySet<string> = new Set(DASHBOARD_QUICK_LINKS.map((l) => l.page));

/**
 * ADR-327 — the widget list to store. Pure (unit-tested).
 *  - `sent` is the order the person chose; the web sends only widgets they can
 *    see. Unknown keys are dropped, duplicates kept once.
 *  - Widgets in the previously saved list that the person cannot see NOW are
 *    kept (appended after the sent order) so they come back when access does.
 *    A saved widget they can see but did not send was switched off — dropped.
 */
export function mergeSavedWidgets(
  sent: readonly string[],
  previous: readonly string[] | null | undefined,
  canSee: (key: string) => boolean,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (k: string): void => {
    if (!WIDGET_KEYS.has(k) || seen.has(k)) return;
    seen.add(k);
    out.push(k);
  };
  for (const k of sent) push(k);
  for (const k of previous ?? []) if (!canSee(k)) push(k);
  return out;
}

/** ADR-327 — the quick links to store: renamed paths read as today's path,
 *  unknown paths dropped, duplicates kept once. Pure (unit-tested). */
export function cleanQuickLinks(sent: readonly string[]): string[] {
  return (currentQuickLinks([...sent]) ?? []).filter((p) => QUICK_LINK_PAGES.has(p));
}

export async function saveConfig(
  input: SaveDashboardConfigInput,
  user: AuthContext,
): Promise<DashboardConfig> {
  const companyId = requireCompany(user);
  const a = await loadAccess(user);
  return withUserContext(user, async (tx) => {
    const previous = await loadRow(tx, companyId, user.id);
    const canSee = (key: string): boolean => {
      const def = DASHBOARD_WIDGETS.find((w) => w.key === key);
      return def ? widgetLock(a, def).reason === null : false;
    };
    const widgets = mergeSavedWidgets(input.widgets, previous?.widgets, canSee);
    const quickLinks = cleanQuickLinks(input.quickLinks);
    // CLAUDE.md §20 — ONE statement on the partial unique index
    // dashboard_config_company_user_uq (company_id, user_id) WHERE deleted_at IS
    // NULL: a double-click or a retry lands on the same single row, never a
    // second insert. The hidden-widget merge above reads the saved row first;
    // two saves racing both keep the hidden keys they read, so the last write
    // still holds them (layout preference — last save wins by design).
    await tx
      .insert(dashboardConfig)
      .values({
        companyId,
        userId: user.id,
        widgets,
        quickLinks,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .onConflictDoUpdate({
        target: [dashboardConfig.companyId, dashboardConfig.userId],
        targetWhere: sql`deleted_at is null`,
        set: { widgets, quickLinks, updatedBy: user.id, updatedAt: new Date() },
      });
    return rowToConfig(await loadRow(tx, companyId, user.id));
  });
}
