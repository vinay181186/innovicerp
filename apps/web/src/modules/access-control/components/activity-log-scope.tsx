// "Can see entries of" (ADR-345) — the line under Tasks › Activity Log in the
// Configure box: whose entries this person sees on the Activity Log page. The
// server applies the choice (activityLogUserIds); this only edits it.
//
// `Seg` lives here because this line and the Configure box both use it, and the
// box already imports this file.

import { useEffect, useState } from 'react';
import { SearchableSelect } from '@/ui/forms';
import { useUserAccessList } from '../api';

const CHIP: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'var(--sp-1)',
  padding: 'var(--sp-0) var(--sp-2)',
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-sm)',
  background: 'var(--bg2)',
  fontSize: 'var(--fs-xs)',
};

export function ActivityLogScope({
  userId,
  userName,
  all,
  users,
  locked,
  background,
  onAllChange,
  onUsersChange,
}: {
  userId: string;
  userName: string;
  all: boolean;
  users: string[];
  /** L6 / L7 read everyone: "All users" shows selected and nothing can change. */
  locked: boolean;
  /** The Activity Log row's own stripe, so the line reads as part of it. */
  background: string;
  onAllChange: (all: boolean) => void;
  onUsersChange: (users: string[]) => void;
}): React.JSX.Element {
  const list = useUserAccessList();
  // The picker drops its text only when its value goes from set to null, so a
  // pick is held for one render and then released.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (picked) setPicked(null);
  }, [picked]);

  const people = (list.data?.items ?? []).map((u) => ({
    id: u.userId,
    name: `${u.userName ?? u.userEmail}${u.isActive ? '' : ' (inactive)'}`,
  }));
  // Until the list is here, a missing name does not mean the user has left.
  const unknownName = list.data ? 'Former user' : list.isError ? 'Name not loaded' : 'Loading…';
  const showAll = locked || all;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 'var(--sp-2)',
        padding: 'var(--sp-1) var(--sp-3)',
        paddingLeft: 'calc(var(--sp-5) + var(--sp-4))',
        background,
      }}
    >
      <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)' }}>Can see entries of</span>
      <Seg
        value={showAll ? 'all' : 'selected'}
        onChange={(v) => onAllChange(v === 'all')}
        disabled={locked}
        options={[
          { value: 'all', label: 'All users' },
          { value: 'selected', label: 'Selected users' },
        ]}
      />
      {showAll ? null : (
        <>
          <span style={{ ...CHIP, background: 'var(--bg4)', color: 'var(--text3)' }}>
            {userName} (own)
          </span>
          {users
            .filter((id) => id !== userId)
            .map((id) => {
              const name = people.find((p) => p.id === id)?.name ?? unknownName;
              return (
                <span key={id} style={CHIP}>
                  {name}
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() => onUsersChange(users.filter((u) => u !== id))}
                    style={{
                      padding: 0,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text3)',
                      font: 'inherit',
                      cursor: 'pointer',
                    }}
                  >
                    ✕
                  </button>
                </span>
              );
            })}
          <SearchableSelect
            ariaLabel="Add user"
            placeholder="Add user…"
            value={picked}
            loading={list.isLoading}
            error={list.error}
            options={people.filter((p) => p.id !== userId && !users.includes(p.id))}
            onChange={(id) => {
              if (!id) return;
              setPicked(id);
              if (!users.includes(id)) onUsersChange([...users, id]);
            }}
            style={{ width: 200 }}
          />
        </>
      )}
    </div>
  );
}

// Segmented pill control — one visible choice per option, active filled blue.
// Used for the access level, each department's tier and the line above. A level
// is a single choice, so segments (not checkboxes) is the honest control.
export function Seg({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: string; label: string; title?: string }[];
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <div
      style={{
        display: 'inline-flex',
        border: '1px solid var(--border2)',
        borderRadius: 'var(--radius)',
        overflow: 'hidden',
        background: 'var(--bg2)',
      }}
    >
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            disabled={disabled}
            title={o.title}
            onClick={() => onChange(o.value)}
            style={{
              padding: 'var(--sp-1) var(--sp-3)',
              fontSize: 'var(--fs-xs)',
              fontWeight: 700,
              fontFamily: 'var(--mono)',
              border: 'none',
              borderLeft: i ? '1px solid var(--border2)' : 'none',
              background: active ? 'var(--blue)' : 'transparent',
              color: active ? 'var(--bg2)' : 'var(--text2)',
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled && !active ? 0.5 : 1,
              transition: 'background .12s',
              whiteSpace: 'nowrap',
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
