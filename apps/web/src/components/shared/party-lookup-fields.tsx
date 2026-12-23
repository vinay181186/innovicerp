// <PartyLookupFields> — one party (customer / vendor) shown as THREE linked boxes:
// Party · GSTIN · Address. Picking a party in ANY of the three sets the party and
// fills the other two from the master row. GSTIN and Address are read-only master
// data: nothing new is typed into the document or saved — the form still stores
// only the party id. Owner ask 2026-12-23 (SO + JWSO first; PO / PR / DC / GRN
// can reuse it through their own thin wrapper, like CustomerLookupFields).
//
// Party-agnostic on purpose: the caller supplies the search hook (`useSearch`,
// one call per box with that box's own term and `searchIn`), the accessors and
// the labels. Each box is the shared SearchableSelect, so open/close, outside
// click, ↑ ↓ Enter Esc, debounce and "typing clears the picked id" are exactly
// the behaviour of every other picker in the ERP.
//
// Several parties can share a GSTIN (branches) or look alike by address, so a
// box always shows a list to pick from — it never auto-picks a match.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PartySearchIn } from '@innovic/shared';
import { FormField, SearchableSelect, type SearchableOption } from '@/ui/forms';
import type { FormFieldSize } from '@/ui/forms/FormField';

export type PartyLookupBox = 'party' | 'gstin' | 'address';

/** What the caller's search hook returns for one box. */
export interface PartySearchResult<T> {
  rows: T[];
  loading: boolean;
  error?: unknown;
}

/** How to read a master row. GSTIN / address may be blank on legacy rows. */
export interface PartyAccessors<T> {
  id: (row: T) => string;
  code: (row: T) => string;
  name: (row: T) => string;
  gstin: (row: T) => string | null | undefined;
  address: (row: T) => string | null | undefined;
}

export interface PartyLookupFieldsProps<T> {
  /** id of the party box; the others get `-gstin` / `-address` appended. */
  idPrefix: string;
  /** The saved party id, or null. */
  value: string | null;
  /** A pick in any box (row = the picked master row), or null when cleared. */
  onChange: (id: string | null, row: T | null) => void;
  /** The master row of `value`, fetched by the caller (edit forms: the row may
   *  not be on the first search page). Ignored when its id is not `value`. */
  picked: T | null;
  /** Party box text while `picked` is still loading (edit form, draft). */
  fallbackLabel?: string | undefined;
  /** A React hook, called once per box: (term, searchIn) → that box's rows.
   *  Must be the same function on every render (rules of hooks). */
  useSearch: (term: string, searchIn: PartySearchIn) => PartySearchResult<T>;
  accessors: PartyAccessors<T>;
  labels: { party: string; gstin: string; address: string };
  placeholders?: Partial<Record<PartyLookupBox, string>> | undefined;
  sizes?: Partial<Record<PartyLookupBox, FormFieldSize>> | undefined;
  /** Not on a 12-column FormGrid (a Cluster row, a two-column pop-up grid):
   *  each box becomes a plain `form-grp` cell with this class instead of a
   *  sized FormField — e.g. `{ party: 'cl-span-2', gstin: '', address: '' }`.
   *  Same label / ★ / error / help markup as FormField. */
  cellClassNames?: Record<PartyLookupBox, string> | undefined;
  required?: boolean | undefined;
  /** Shown under the party box. */
  error?: ReactNode | undefined;
  /** Quiet note under the party box (e.g. why it is locked). */
  help?: ReactNode | undefined;
  /** Beside the party box — e.g. the "+ New" quick-add button. */
  addSlot?: ReactNode | undefined;
  /** Inside the party field, under the box — e.g. the form's hidden input. */
  partyExtra?: ReactNode | undefined;
  disabled?: boolean | undefined;
}

const SEARCH_IN: Record<PartyLookupBox, PartySearchIn> = {
  party: 'any',
  gstin: 'gstin',
  address: 'address',
};

const BOXES: readonly PartyLookupBox[] = ['party', 'gstin', 'address'];

// 4 + 4 + 4 of the 12-column grid: the three boxes share one row, no gap.
const DEFAULT_SIZES: Record<PartyLookupBox, FormFieldSize> = {
  party: 'md',
  gstin: 'md',
  address: 'md',
};

/** Shown in GSTIN / Address when the picked party has none on its master —
 *  always a value, so a previous party's text can never stay on screen. */
const BLANK = '—';

function textOf(v: string | null | undefined): string {
  return v?.trim() || BLANK;
}

export function PartyLookupFields<T>(props: PartyLookupFieldsProps<T>): React.JSX.Element {
  const { value, picked, accessors: a } = props;
  // The row picked in a box, used until the caller's `picked` fetch lands.
  const [lastPicked, setLastPicked] = useState<T | null>(null);
  // Bumping a box's generation remounts it, so it redraws from the new party
  // even if it still held text the user typed there and left without picking.
  const [gen, setGen] = useState<Record<PartyLookupBox, number>>({
    party: 0,
    gstin: 0,
    address: 0,
  });
  const emittedRef = useRef<string | null>(value);

  // The value moved from OUTSIDE (quick-add, draft restore, form reset): all
  // three boxes redraw. A change one of the boxes made is skipped here.
  useEffect(() => {
    if (value === emittedRef.current) return;
    emittedRef.current = value;
    setGen((g) => ({ party: g.party + 1, gstin: g.gstin + 1, address: g.address + 1 }));
  }, [value]);

  const row =
    value && picked && a.id(picked) === value
      ? picked
      : value && lastPicked && a.id(lastPicked) === value
        ? lastPicked
        : null;

  const shown: Record<PartyLookupBox, string | undefined> = {
    party: row
      ? `${a.code(row)} — ${a.name(row)}`
      : value
        ? props.fallbackLabel || undefined
        : undefined,
    gstin: row ? textOf(a.gstin(row)) : undefined,
    address: row ? textOf(a.address(row)) : undefined,
  };

  function pick(box: PartyLookupBox, id: string | null, rows: T[]): void {
    const r = id ? (rows.find((x) => a.id(x) === id) ?? null) : null;
    emittedRef.current = id;
    setLastPicked(r);
    // The box the user is in keeps its own state; the other two redraw.
    setGen((g) => {
      const next = { ...g };
      for (const b of BOXES) if (b !== box) next[b] += 1;
      return next;
    });
    props.onChange(id, r);
  }

  const sizes = { ...DEFAULT_SIZES, ...props.sizes };
  const ids: Record<PartyLookupBox, string> = {
    party: props.idPrefix,
    gstin: `${props.idPrefix}-gstin`,
    address: `${props.idPrefix}-address`,
  };

  function box(b: PartyLookupBox): React.JSX.Element {
    return (
      <LookupBox<T>
        key={`${b}-${gen[b]}`}
        box={b}
        id={ids[b]}
        value={value}
        valueLabel={shown[b]}
        onPick={(id, rows) => pick(b, id, rows)}
        useSearch={props.useSearch}
        accessors={a}
        placeholder={props.placeholders?.[b]}
        disabled={props.disabled}
      />
    );
  }

  const cells = props.cellClassNames;
  function field(
    b: PartyLookupBox,
    children: ReactNode,
    extra?: { required?: boolean | undefined; error?: ReactNode; help?: ReactNode },
  ): React.JSX.Element {
    if (!cells) {
      return (
        <FormField
          label={props.labels[b]}
          required={extra?.required}
          size={sizes[b]}
          htmlFor={ids[b]}
          error={extra?.error}
          help={extra?.help}
        >
          {children}
        </FormField>
      );
    }
    return (
      <div className={cells[b] ? `form-grp ${cells[b]}` : 'form-grp'}>
        <label className="form-label" htmlFor={ids[b]}>
          {props.labels[b]}
          {extra?.required ? <span className="req">★</span> : null}
        </label>
        {children}
        {extra?.error ? (
          <div className="form-error">{extra.error}</div>
        ) : extra?.help ? (
          <div className="form-help">{extra.help}</div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      {field(
        'party',
        <>
          {props.addSlot ? (
            <div style={{ display: 'flex', gap: 'var(--sp-1)', alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 0 }}>{box('party')}</div>
              {props.addSlot}
            </div>
          ) : (
            box('party')
          )}
          {props.partyExtra}
        </>,
        { required: props.required, error: props.error, help: props.help },
      )}
      {field('gstin', box('gstin'))}
      {field('address', box('address'))}
    </>
  );
}

interface LookupBoxProps<T> {
  box: PartyLookupBox;
  id: string;
  value: string | null;
  valueLabel: string | undefined;
  onPick: (id: string | null, rows: T[]) => void;
  useSearch: (term: string, searchIn: PartySearchIn) => PartySearchResult<T>;
  accessors: PartyAccessors<T>;
  placeholder: string | undefined;
  disabled: boolean | undefined;
}

/** One box with its OWN search term, so typing in GSTIN never changes the list
 *  the Customer box shows. */
function LookupBox<T>(props: LookupBoxProps<T>): React.JSX.Element {
  const { box, accessors: a, useSearch } = props;
  const [term, setTerm] = useState('');
  const { rows, loading, error } = useSearch(term, SEARCH_IN[box]);

  const byId = useMemo(() => new Map(rows.map((r) => [a.id(r), r])), [rows, a]);
  // Each box lists only its own fact (owner 2026-12-23): the party box
  // "CODE — Name", the GSTIN box the GSTIN alone, the Address box the address
  // alone. A party with no GSTIN / address is not listed in that box.
  const options = useMemo<SearchableOption[]>(
    () =>
      rows.flatMap((r) => {
        if (box === 'party') return [{ id: a.id(r), code: a.code(r), name: a.name(r) }];
        const fact = (box === 'gstin' ? a.gstin(r) : a.address(r))?.trim();
        return fact ? [{ id: a.id(r), code: '', name: fact }] : [];
      }),
    [rows, a, box],
  );

  // What the box shows once a row is picked HERE: its own fact.
  function selectedLabel(o: SearchableOption): string {
    const r = byId.get(o.id);
    if (!r) return o.code ? `${o.code} — ${o.name}` : o.name;
    if (box === 'gstin') return textOf(a.gstin(r));
    if (box === 'address') return textOf(a.address(r));
    return `${a.code(r)} — ${a.name(r)}`;
  }

  return (
    <SearchableSelect
      id={props.id}
      value={props.value}
      onChange={(id) => props.onPick(id, rows)}
      onSearch={setTerm}
      loading={loading}
      error={error}
      options={options}
      placeholder={props.placeholder}
      valueLabel={props.valueLabel}
      selectedLabel={selectedLabel}
      // GSTIN / Address show master data: typing a search there keeps the saved
      // party until a new row is picked (or ×), and leaving without a pick puts
      // the label back. The party box keeps the ERP-wide "typing clears" rule.
      clearable={box !== 'party'}
      disabled={props.disabled}
    />
  );
}
