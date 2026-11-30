// ADR-327 — Customize widgets: tick which widgets show, order them with ▲ ▼,
// pick Quick Access links. Lists only what the server says the person may have
// (hasAccess); the rest is shown greyed with the reason (lockLabel). Saved to
// the person's login (PUT /dashboard/config), so every PC shows the same.

import type { RegistryQuickLink } from '@innovic/shared';
import { useRef, useState } from 'react';
import { Modal, useToast } from '@/ui/feedback';
import { PageState } from '@/ui/layout';
import { useDashConfig, useSaveDashConfig } from '../api';
import {
  customizeOrder,
  defaultDraft,
  initialDraft,
  moveKey,
  toggleKey,
  type WidgetDraft,
} from '../widgets-logic';
import { deptLabel } from './home-menu';

function groupByDept(links: RegistryQuickLink[]): [string, RegistryQuickLink[]][] {
  const groups = new Map<string, RegistryQuickLink[]>();
  for (const l of links) {
    const label = l.dept ? deptLabel(l.dept) : 'Other';
    groups.set(label, [...(groups.get(label) ?? []), l]);
  }
  return [...groups.entries()];
}

export function CustomizeWidgets({ onClose }: { onClose: () => void }): React.JSX.Element {
  const config = useDashConfig();
  const save = useSaveDashConfig();
  const toast = useToast();
  const [draft, setDraft] = useState<WidgetDraft | null>(null);
  const leftRef = useRef<HTMLDivElement>(null);

  const screen = config.data;
  const cur = draft ?? (screen ? initialDraft(screen) : null);
  const saving = save.isPending;

  const move = (key: string, dir: -1 | 1): void => {
    if (!cur) return;
    setDraft({ ...cur, widgets: moveKey(cur.widgets, key, dir) });
    // Keep the keyboard on the row that moved (the pressed button may now be
    // disabled at an end — then its partner takes focus).
    requestAnimationFrame(() => {
      const root = leftRef.current;
      const want = root?.querySelector<HTMLButtonElement>(
        `[data-mv="${dir}"][data-key="${CSS.escape(key)}"]`,
      );
      const other = root?.querySelector<HTMLButtonElement>(
        `[data-mv="${-dir}"][data-key="${CSS.escape(key)}"]`,
      );
      (want && !want.disabled ? want : other)?.focus();
    });
  };

  const onSave = (): void => {
    if (!cur || !screen || saving) return;
    // Only keys the person can see today go back.
    const ok = defaultDraft(screen);
    const okW = new Set(ok.widgets);
    const okL = new Set(ok.quickLinks);
    save.mutate(
      {
        widgets: cur.widgets.filter((k) => okW.has(k)),
        quickLinks: cur.quickLinks.filter((p) => okL.has(p)),
      },
      {
        onSuccess: () => {
          toast.ok('Widgets saved.');
          onClose();
        },
        onError: (e) => toast.error(`Could not save widgets: ${e.message}`),
      },
    );
  };

  let body: React.ReactNode;
  if (config.isError && !screen) {
    body = <PageState state="error" message="Could not load your widgets. Try again." />;
  } else if (!screen || !cur) {
    body = <PageState state="loading" />;
  } else {
    const byKey = new Map(screen.widgets.map((w) => [w.key, w]));
    const order = customizeOrder(screen, cur.widgets);
    const locked = screen.widgets.filter((w) => !w.hasAccess);
    const mine = screen.quickLinks.filter((l) => l.hasAccess);
    body = (
      <>
        <div ref={leftRef}>
          <div className="wg-cz-h">Your widgets: tick to show, ▲ ▼ to order</div>
          {order.map((k) => {
            const w = byKey.get(k);
            if (!w) return null;
            const idx = cur.widgets.indexOf(k);
            const on = idx >= 0;
            return (
              <div className="wg-cz-row" key={k}>
                <label>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={saving}
                    onChange={(e) =>
                      setDraft({ ...cur, widgets: toggleKey(cur.widgets, k, e.target.checked) })
                    }
                  />
                  <span aria-hidden>{w.icon}</span> {w.label}
                </label>
                <button
                  type="button"
                  className="wg-cz-mv"
                  data-mv="-1"
                  data-key={k}
                  aria-label={`Move ${w.label} up`}
                  disabled={saving || !on || idx === 0}
                  onClick={() => move(k, -1)}
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="wg-cz-mv"
                  data-mv="1"
                  data-key={k}
                  aria-label={`Move ${w.label} down`}
                  disabled={saving || !on || idx === cur.widgets.length - 1}
                  onClick={() => move(k, 1)}
                >
                  ▼
                </button>
              </div>
            );
          })}
          {locked.length ? (
            <div className="wg-cz-lock">
              <div className="wg-cz-h">Not available to you ({locked.length})</div>
              {locked.map((w) => (
                <div className="wg-cz-row wg-off" key={w.key}>
                  <label>
                    <input type="checkbox" disabled />
                    <span aria-hidden>{w.icon}</span> {w.label}
                  </label>
                  {w.lockLabel ? <small>{w.lockLabel}</small> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
        <div>
          <div className="wg-cz-h">Quick Access links</div>
          {groupByDept(mine).map(([label, links]) => (
            <div key={label}>
              <div className="wg-cz-dept">{label}</div>
              {links.map((l) => (
                <div className="wg-cz-row" key={l.page}>
                  <label>
                    <input
                      type="checkbox"
                      checked={cur.quickLinks.includes(l.page)}
                      disabled={saving}
                      onChange={(e) =>
                        setDraft({
                          ...cur,
                          quickLinks: toggleKey(cur.quickLinks, l.page, e.target.checked),
                        })
                      }
                    />
                    <span aria-hidden>{l.icon}</span> {l.label}
                  </label>
                </div>
              ))}
            </div>
          ))}
          <div className="wg-cz-note">
            Only pages that open for you are listed ({mine.length} of {screen.quickLinks.length}).
          </div>
        </div>
      </>
    );
  }

  return (
    <Modal
      title="Customize widgets"
      onClose={onClose}
      maxWidth="min(800px, 96vw)"
      confirmExit={false}
      closeLocked={saving}
      bodyClassName="wg-cz-body"
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost btn-sm wg-cz-reset"
            disabled={!screen || saving}
            onClick={() => screen && setDraft(defaultDraft(screen))}
          >
            Reset to default
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!cur || saving}
            onClick={onSave}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      {body}
    </Modal>
  );
}
