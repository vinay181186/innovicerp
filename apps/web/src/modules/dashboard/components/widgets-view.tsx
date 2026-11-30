// ADR-327 — My widgets: the old file's Widgets home (v82 Dashboard › Widgets)
// as a Home view. The server sends only the widgets the person may have
// (department → page opens → price right), in their saved order; this file
// draws the cards. My Alerts is composed from the Home department checks and
// Quick Access from the registry the config read returns.

import type { DashCheckDeptBlock, WidgetData } from '@innovic/shared';
import { Link, useRouter } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { ActionLink, useCanOpen } from '@/components/shared/action-link';
import { PageState } from '@/ui/layout';
import { useDashChecks, useDashConfig, useWidgets } from '../api';
import { DAY_LOG_HREF, type HomeView } from '../home-views';
import { alertRows, deptColor, fmtStat, initialDraft, toneClass } from '../widgets-logic';
import '../widgets.css';
import { linkProps } from './dash-text';
import { deptLabel } from './home-menu';
import { ViewHead } from './view-head';
import { CustomizeWidgets } from './widgets-customize';

type CardStyle = React.CSSProperties & { '--wc': string };
type ChipStyle = React.CSSProperties & { '--qc': string };

function Title({ w, label }: { w: WidgetData; label?: string }): React.JSX.Element {
  return (
    <div className="wg-title">
      <span aria-hidden>{w.icon}</span>
      <span className="wg-name">{label ?? w.label}</span>
      {w.dept ? <span className="wg-dept">{deptLabel(w.dept)}</span> : null}
    </div>
  );
}

function Body({ w }: { w: WidgetData }): React.JSX.Element {
  const has = w.stats.length > 0 || w.bars.length > 0 || w.rows.length > 0;
  return (
    <>
      {w.stats.length ? (
        <div className="wg-stats">
          {w.stats.map((s, i) => (
            <div key={i}>
              <div className={`wg-v ${toneClass(s.tone)}`}>{fmtStat(s.value)}</div>
              <div className="wg-l">{s.label}</div>
            </div>
          ))}
        </div>
      ) : null}
      {w.bars.map((b, i) => (
        <div className="wg-bar" key={i}>
          <span className="wg-bl" title={b.label}>
            {b.label}
          </span>
          <span className="wg-bt">
            <span
              className={`wg-bf wg-f-${b.tone}`}
              style={{ width: `${Math.max(0, Math.min(100, b.pct))}%` }}
            />
          </span>
          <span className="wg-bp">{b.pct}%</span>
        </div>
      ))}
      {w.rows.map((r, i) => (
        <div className="wg-row" key={i}>
          <span className="wg-c" title={r.left}>
            {r.left}
          </span>
          <span title={r.mid}>{r.mid}</span>
          <span className="wg-r">{r.right}</span>
        </div>
      ))}
      {!has && w.emptyText ? <div className="wg-empty">{w.emptyText}</div> : null}
    </>
  );
}

/** A card that opens its page: the whole card is the control (no button or
 *  link inside it), Enter / Space open it too. */
function ClickCard({ w }: { w: WidgetData }): React.JSX.Element {
  const router = useRouter();
  const canOpen = useCanOpen();
  const style: CardStyle = { '--wc': deptColor(w.dept) };
  const open = canOpen(w.navPage);
  if (!open) {
    return (
      <div className="wg" style={style}>
        <Title w={w} />
        <Body w={w} />
      </div>
    );
  }
  const go = (): void => router.history.push(w.navPage);
  return (
    <div
      className="wg wg-click"
      style={style}
      role="button"
      tabIndex={0}
      aria-label={`${w.label}: open`}
      onClick={go}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      }}
    >
      <Title w={w} />
      <Body w={w} />
    </div>
  );
}

function DayLogCard({ w }: { w: WidgetData }): React.JSX.Element {
  const style: CardStyle = { '--wc': deptColor(w.dept) };
  return (
    <div className="wg" style={style}>
      <Title w={w} />
      {w.stats.map((s, i) => (
        <div key={i}>
          <div className={`wg-line ${toneClass(s.tone)}`}>{fmtStat(s.value)}</div>
          <div className="wg-l">{s.label}</div>
        </div>
      ))}
      <ActionLink
        {...linkProps(DAY_LOG_HREF)}
        check={DAY_LOG_HREF}
        className="btn btn-ghost btn-sm wg-btn"
      >
        Open Day Log
      </ActionLink>
    </div>
  );
}

function AlertsCard({
  w,
  blocks,
  state,
  onView,
}: {
  w: WidgetData;
  blocks: DashCheckDeptBlock[];
  state: 'ok' | 'loading' | 'error';
  onView: (v: HomeView) => void;
}): React.JSX.Element {
  const { rows, sum } = alertRows(blocks);
  const style: CardStyle = { '--wc': deptColor(w.dept) };
  let body: React.ReactNode;
  if (state === 'loading') body = <div className="wg-empty">⟳ Loading…</div>;
  else if (state === 'error')
    body = <div className="wg-empty wg-t-red">Could not load checks.</div>;
  else if (rows.length === 0)
    body = <div className="wg-empty wg-t-green">✅ Nothing waiting in your departments.</div>;
  else
    body = rows.map((r) => (
      <button
        key={r.dept}
        type="button"
        className="wg-row wg-row-btn"
        onClick={() => onView(r.dept)}
      >
        <span className="wg-c">{deptLabel(r.dept)}</span>
        <span>checks waiting</span>
        <span className="wg-r">{r.total}</span>
      </button>
    ));
  return (
    <div className="wg" style={style}>
      <Title w={w} label={state === 'ok' ? `${w.label} (${sum})` : w.label} />
      {body}
    </div>
  );
}

function QuickLinksCard({ w }: { w: WidgetData }): React.JSX.Element {
  const config = useDashConfig();
  const style: CardStyle = { '--wc': deptColor(w.dept) };
  let body: React.ReactNode;
  if (config.isError) body = <div className="wg-empty wg-t-red">Could not load your links.</div>;
  else if (!config.data) body = <div className="wg-empty">⟳ Loading…</div>;
  else {
    const picked = new Set(initialDraft(config.data).quickLinks);
    const links = config.data.quickLinks.filter((l) => l.hasAccess && picked.has(l.page));
    body = links.length ? (
      <div className="wg-ql">
        {links.map((l) => {
          const chip: ChipStyle = { '--qc': deptColor(l.dept) };
          return (
            <Link key={l.page} {...linkProps(l.page)} style={chip}>
              {l.icon} {l.label}
            </Link>
          );
        })}
      </div>
    ) : (
      <div className="wg-empty">No links picked. Use ⚙ Customize widgets.</div>
    );
  }
  return (
    <div className="wg wg-full" style={style}>
      <Title w={w} />
      {body}
    </div>
  );
}

export function WidgetsView({ onView }: { onView: (v: HomeView) => void }): React.JSX.Element {
  const widgets = useWidgets();
  const checks = useDashChecks();
  const [customize, setCustomize] = useState(false);
  const czBtn = useRef<HTMLButtonElement>(null);

  const list = widgets.data?.widgets;
  const blocks = checks.data?.depts ?? [];
  const checksState = checks.data ? 'ok' : checks.isError ? 'error' : 'loading';

  let body: React.ReactNode;
  if (widgets.isError && !list) {
    body = <PageState state="error" message="Could not load your widgets. Try again." />;
  } else if (!list) {
    body = <PageState state="loading" />;
  } else if (list.length === 0) {
    body = (
      <div className="wg-grid">
        <div className="wg-empty wg-none">
          No widgets picked. Click <b>⚙ Customize widgets</b> to add some.
        </div>
      </div>
    );
  } else {
    body = (
      <div className="wg-grid">
        {list.map((w) => {
          if (w.key === 'quick_links') return <QuickLinksCard key={w.key} w={w} />;
          if (w.key === 'my_alerts')
            return (
              <AlertsCard key={w.key} w={w} blocks={blocks} state={checksState} onView={onView} />
            );
          if (w.key === 'daily_quick') return <DayLogCard key={w.key} w={w} />;
          return <ClickCard key={w.key} w={w} />;
        })}
      </div>
    );
  }

  return (
    <>
      <ViewHead title="My widgets">
        <div className="dh-ctl">
          <button
            ref={czBtn}
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setCustomize(true)}
          >
            ⚙ Customize widgets
          </button>
        </div>
      </ViewHead>
      {body}
      {customize ? (
        <CustomizeWidgets
          onClose={() => {
            setCustomize(false);
            czBtn.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}
