// Long text in a report cell, never cut with "…" (owner 2026-12-03, Way 4).
// A report column with `longText: 'showHide'` keeps its row one line high: a
// value that fits its cell shows in full; one that does not fit shows
// ▾ Hide / ▸ Show in the cell and its full text on a line under the row (the
// grid's renderExpanded), as the Route Card's Tool Details / Remarks do. Rows
// with long text open by themselves and Hide is not remembered. With
// `startClosed` they start closed on every page instead.
//
// "Fits" is measured on screen: an invisible copy of the text is compared
// with the cell's width on every resize. The fit engine's hidden ruler table
// renders the same cells; a cell inside it never reports, so the ruler always
// measures the full text.

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

interface LongTextApi {
  /** A cell says whether its text is cut on screen. */
  report: (cellKey: string, long: boolean) => void;
  toggle: (rowKey: string) => void;
}

/** `api` never changes (cells measure once per text); `isShut` re-renders them. */
interface LongTextValue {
  api: LongTextApi;
  isShut: (rowKey: string) => boolean;
}

const LongTextContext = createContext<LongTextValue | null>(null);

/** Cell key: one row × one column. */
export function longCellKey(rowKey: string | number, colKey: string): string {
  return `${String(rowKey)}|${colKey}`;
}

/** Grid-side state: which cells are long, which rows the user opened or
 *  closed. `viewKey` = the page on screen: with `startClosed` a new one starts
 *  closed again. */
export function useLongText(startClosed = false, viewKey: unknown = null) {
  const [long, setLong] = useState<ReadonlySet<string>>(new Set());
  /** Rows that are not as they started: hidden, or opened with `startClosed`. */
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (startClosed) setFlipped(new Set());
  }, [startClosed, viewKey]);
  const api = useMemo<LongTextApi>(
    () => ({
      report: (cellKey, isLong) =>
        setLong((was) => {
          if (was.has(cellKey) === isLong) return was;
          const next = new Set(was);
          if (isLong) next.add(cellKey);
          else next.delete(cellKey);
          return next;
        }),
      toggle: (rowKey) =>
        setFlipped((was) => {
          const next = new Set(was);
          if (!next.delete(rowKey)) next.add(rowKey);
          return next;
        }),
    }),
    [],
  );
  const longRows = useMemo(
    () => new Set([...long].map((k) => k.slice(0, k.lastIndexOf('|')))),
    [long],
  );
  const value = useMemo<LongTextValue>(
    () => ({ api, isShut: (rowKey) => flipped.has(rowKey) !== startClosed }),
    [api, flipped, startClosed],
  );
  const anyOpen = [...longRows].some((r) => !value.isShut(r));
  return {
    value,
    /** This cell's text is cut on screen. */
    isLong: (rowKey: string | number, colKey: string) => long.has(longCellKey(rowKey, colKey)),
    /** The row's long text line is showing. */
    isOpen: (rowKey: string | number) =>
      longRows.has(String(rowKey)) && !value.isShut(String(rowKey)),
    anyLong: longRows.size > 0,
    anyOpen,
    toggleAll: () => setFlipped(anyOpen !== startClosed ? new Set(longRows) : new Set()),
  };
}

export function LongTextProvider({
  value,
  children,
}: {
  value: LongTextValue;
  children: ReactNode;
}): React.JSX.Element {
  return <LongTextContext.Provider value={value}>{children}</LongTextContext.Provider>;
}

/** The cell: full text when it fits, else the Show / Hide button. */
export function LongTextCell({
  rowKey,
  colKey,
  label,
  text,
}: {
  rowKey: string | number;
  colKey: string;
  label: string;
  text: string;
}): React.JSX.Element {
  const ctx = useContext(LongTextContext);
  const api = ctx?.api;
  const boxRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [long, setLong] = useState(false);
  const cellKey = longCellKey(rowKey, colKey);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const copy = textRef.current;
    // The fit engine's ruler measures the full text — it never reports.
    if (!box || !copy || box.closest('.dt-measure')) return undefined;
    const check = (): void => {
      const isLong = copy.offsetWidth > box.clientWidth + 1;
      setLong(isLong);
      api?.report(cellKey, isLong);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(box);
    return () => {
      ro.disconnect();
      api?.report(cellKey, false);
    };
  }, [api, cellKey, text]);

  const open = long && !(ctx?.isShut(String(rowKey)) ?? false);
  return (
    <span ref={boxRef} className="rpt-lt">
      <span ref={textRef} className="rpt-lt-copy" aria-hidden="true">
        {text}
      </span>
      {long ? (
        <button
          type="button"
          className="rpt-lt-btn"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} the full ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            api?.toggle(String(rowKey));
          }}
        >
          {open ? '▾ Hide' : '▸ Show'}
        </button>
      ) : (
        text
      )}
    </span>
  );
}

/** The line under a row: each long column's label and full text. */
export function LongTextLine({
  items,
}: {
  items: ReadonlyArray<{ label: string; text: string }>;
}): React.JSX.Element {
  return (
    <div className="rpt-lt-line">
      {items.map((it) => (
        <div key={it.label} className="rpt-lt-item">
          <span className="rpt-lt-label">{it.label}</span>
          <span>{it.text}</span>
        </div>
      ))}
    </div>
  );
}
