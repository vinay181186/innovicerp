// ClearableSearch — SearchInput with its own × outside the box, on the right
// (as on OrderSelect). The × empties only this search, including text still in
// the debounce, which SearchInput has not reported yet.
//
// A page whose own Clear must also drop that text, or enable itself for it,
// uses the hook:
//
//   const box = useClearableSearch();
//   <ClearableSearch {...box.props} value={term} onChange={setTerm} label="Search" />
//   clearDisabled={!term && !box.typed}   onClear={() => { box.reset(); setTerm(''); }}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../core/Icon';
import { SearchInput, type SearchInputProps } from './SearchInput';

export interface ClearableSearchProps {
  value: string;
  /** The term after `debounceMs`; '' at once when × is pressed. */
  onChange: (value: string) => void;
  /** Accessible name and hover text; the × is "Clear <label>". */
  label: string;
  placeholder?: string | undefined;
  id?: string | undefined;
  debounceMs?: number | undefined;
  /** Width of the box itself; the × sits beside it. */
  width?: SearchInputProps['width'];
  maxLength?: number | undefined;
  /** Bump to drop typed text (SearchInput's RESET SEMANTICS). */
  resetKey?: string | number | undefined;
  /** Text typed but not reported through onChange yet; '' once there is none. */
  onTyped?: ((text: string) => void) | undefined;
}

export function ClearableSearch({
  value,
  onChange,
  label,
  placeholder,
  id,
  debounceMs,
  width,
  maxLength,
  resetKey = 0,
  onTyped,
}: ClearableSearchProps): React.JSX.Element {
  const [ownReset, setOwnReset] = useState(0);
  const boxKey = `${resetKey}-${ownReset}`;
  // Read from the change event as it bubbles out of the box. It holds only for
  // the value and reset it was typed under: SearchInput drops the text on either.
  const [draft, setDraft] = useState<{ text: string; value: string; boxKey: string } | null>(null);
  const typed = draft && draft.value === value && draft.boxKey === boxKey ? draft.text : '';

  const onTypedRef = useRef(onTyped);
  onTypedRef.current = onTyped;
  const told = useRef('');
  useEffect(() => {
    if (told.current === typed) return;
    told.current = typed;
    onTypedRef.current?.(typed);
  }, [typed]);
  // Unmounted with text in it: that text is gone too.
  useEffect(
    () => () => {
      if (told.current) onTypedRef.current?.('');
      told.current = '';
    },
    [],
  );

  const filled = Boolean(value || typed);
  return (
    <div
      className="clearable-search"
      title={label}
      onChange={(e) => setDraft({ text: (e.target as HTMLInputElement).value, value, boxKey })}
    >
      <SearchInput
        id={id}
        value={value}
        resetKey={boxKey}
        debounceMs={debounceMs}
        width={width}
        maxLength={maxLength}
        style={{ flexShrink: 1, minWidth: 0 }}
        placeholder={placeholder}
        aria-label={label}
        onChange={(v) => {
          setDraft(null); // `value` carries it from here
          onChange(v);
        }}
      />
      <button
        type="button"
        className="order-filter-clear"
        aria-label={`Clear ${label}`}
        title={filled ? `Clear ${label}` : 'Nothing to clear'}
        disabled={!filled}
        onClick={() => {
          setOwnReset((n) => n + 1);
          onChange('');
        }}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

export interface ClearableSearchControl {
  /** Text in the box that is not applied yet. */
  typed: string;
  /** Empties the box; the page empties its own value beside it. */
  reset: () => void;
  props: { resetKey: number; onTyped: (text: string) => void };
}

/** What a page needs to include the box in its own Clear button. */
export function useClearableSearch(): ClearableSearchControl {
  const [typed, setTyped] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const reset = useCallback(() => setResetKey((n) => n + 1), []);
  return useMemo(
    () => ({ typed, reset, props: { resetKey, onTyped: setTyped } }),
    [typed, reset, resetKey],
  );
}
