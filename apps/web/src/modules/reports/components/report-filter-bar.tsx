// The report filter row: the lists' own ListFilterBar, filled from the report's
// filter fields. Filters apply on their own — a select on change, a date once
// it is a complete, sane date (and on blur), a text box after a ~400ms pause,
// a 'search' picker (SearchableSelect) the moment a row is picked —
// so there is no Apply button. The caller keeps the URL = the filters.
import type { ReportFilterField } from '@innovic/shared';
import { Fragment, useEffect, useState } from 'react';
import { statusText } from '@/lib/status-text';
import { Icon } from '@/ui/core';
import { SearchInput, Select } from '@/ui/forms';
import { ListFilterBar } from '@/ui/layout';
import { ReportSearchFilter } from './report-search-filter';

const TEXT_DEBOUNCE_MS = 400;
/** The whole-report search box: its placeholder lists every column it covers. */
const SEARCH_KEY = 'search';
const SEARCH_WIDTH = 320;
/** A typed year below this is a half-typed year (0002, 0202), not a filter. */
const MIN_YEAR = 1990;

export interface ReportFilterBarProps {
  filters: ReportFilterField[];
  values: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
  onClear: () => void;
  /** Bumped by the caller's Clear: drops pending text / half-typed dates. */
  resetKey: number;
}

export function ReportFilterBar({
  filters,
  values,
  onChange,
  onClear,
  resetKey,
}: ReportFilterBarProps): React.JSX.Element | null {
  // Text sitting in a box but not applied yet, per filter. Read from the change
  // event as it bubbles out of the box, so the shared inputs need no new prop.
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  if (filters.length === 0) return null;

  const noteTyped = (key: string, text: string): void => setTyped((t) => ({ ...t, [key]: text }));
  const apply = (key: string, value: string): void => {
    // Applied text is in `values` now. Spaces alone never get there (the page
    // drops blank filters), yet they are still in the box.
    noteTyped(key, value.trim() === '' ? value : '');
    onChange(key, value);
  };
  const isFilled = (key: string): boolean => Boolean(values[key] || typed[key]);

  return (
    <ListFilterBar
      aria-label="Report filters"
      onClear={() => {
        setTyped({});
        onClear();
      }}
      clearDisabled={!filters.some((f) => isFilled(f.key))}
    >
      {filters.map((filter) => {
        const { key, label } = filter;
        const id = `filter-${key}`;
        const value = values[key] ?? '';
        return (
          <Fragment key={key}>
            {filter.kind === 'date' ? (
              <div className="rpt-date">
                <label className="rpt-date-label" htmlFor={id}>
                  {label}
                </label>
                <DateFilter
                  id={id}
                  value={value}
                  resetKey={resetKey}
                  onCommit={(v) => apply(key, v)}
                />
              </div>
            ) : filter.kind === 'text' ? (
              <TextFilter
                id={id}
                filter={filter}
                value={value}
                resetKey={resetKey}
                filled={isFilled(key)}
                onTyped={(text) => noteTyped(key, text)}
                onCommit={(v) => apply(key, v)}
              />
            ) : filter.kind === 'search' ? (
              <div
                style={{ display: 'contents' }}
                onChange={(e) => noteTyped(key, (e.target as HTMLInputElement).value)}
              >
                <ReportSearchFilter
                  // Clear remounts the box, dropping a half-typed search.
                  key={resetKey}
                  filter={filter}
                  id={id}
                  label={label}
                  value={value}
                  onChange={(v) => apply(key, v)}
                />
              </div>
            ) : (
              <Select
                id={id}
                aria-label={label}
                title={label}
                value={value}
                options={[
                  { value: '', label: `${label}: All` },
                  ...(filter.options ?? []).map((o) => ({ value: o, label: statusText(o) })),
                ]}
                onChange={(e) => apply(key, e.target.value)}
              />
            )}
          </Fragment>
        );
      })}
    </ListFilterBar>
  );
}

/** The bar has no captions, so the placeholder must say which field this is. */
function textPlaceholder({ key, label, placeholder }: ReportFilterField): string {
  if (!placeholder) return label;
  const firstWord = (label.split(' ')[0] ?? '').toLowerCase();
  if (key === SEARCH_KEY || placeholder.toLowerCase().includes(firstWord)) return placeholder;
  return `${label}: ${placeholder}`;
}

/** A debounced text box with its own × outside it, as on OrderSelect. */
function TextFilter(props: {
  id: string;
  filter: ReportFilterField;
  value: string;
  resetKey: number;
  /** Text is applied or typed: the × has something to clear. */
  filled: boolean;
  onTyped: (text: string) => void;
  onCommit: (v: string) => void;
}): React.JSX.Element {
  const { id, filter, value, resetKey, filled, onTyped, onCommit } = props;
  const { label } = filter;
  // Bumped by the ×: drops text still in the debounce (SearchInput's RESET SEMANTICS).
  const [ownReset, setOwnReset] = useState(0);
  return (
    <div
      className="rpt-text"
      title={label}
      onChange={(e) => onTyped((e.target as HTMLInputElement).value)}
    >
      <SearchInput
        id={id}
        value={value}
        resetKey={`${resetKey}-${ownReset}`}
        debounceMs={TEXT_DEBOUNCE_MS}
        width={filter.key === SEARCH_KEY ? SEARCH_WIDTH : 'lg'}
        style={{ flexShrink: 1, minWidth: 0 }}
        placeholder={textPlaceholder(filter)}
        aria-label={label}
        onChange={onCommit}
      />
      <button
        type="button"
        className="order-filter-clear"
        aria-label={`Clear ${label}`}
        title={filled ? `Clear ${label}` : 'Nothing to clear'}
        disabled={!filled}
        onClick={() => {
          setOwnReset((n) => n + 1);
          onCommit('');
        }}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

/** `YYYY-MM-DD`, a real calendar day, year ≥ MIN_YEAR. */
function isUsableDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < MIN_YEAR) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** A date box that holds its own draft and only reports a usable date (or an
 *  empty box = clear). While the year is still being typed, nothing runs. */
function DateFilter(props: {
  id: string;
  value: string;
  resetKey: number;
  onCommit: (v: string) => void;
}): React.JSX.Element {
  const { id, value, resetKey, onCommit } = props;
  const [draft, setDraft] = useState(value);

  // The URL changed under us (Clear, Back, another filter's reset): adopt it.
  useEffect(() => setDraft(value), [value, resetKey]);

  const commit = (v: string): void => {
    if (v === value) return;
    if (v === '' || isUsableDate(v)) onCommit(v);
  };

  return (
    <input
      id={id}
      className="innovic-input"
      type="date"
      min={`${MIN_YEAR}-01-01`}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        // A half-filled box also reads '' — `badInput` tells it apart from a
        // box the user really emptied, which is the only '' that clears.
        if (e.target.value === '' && e.target.validity.badInput) return;
        commit(e.target.value);
      }}
      onBlur={(e) => {
        const partial = draft === '' && e.target.validity.badInput;
        if (!partial && (draft === '' || isUsableDate(draft))) commit(draft);
        else setDraft(value);
      }}
    />
  );
}
