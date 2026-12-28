// ListFilterBar — the ONE search / filter row: controls in the order given,
// then "Clear". ListHeader draws it as row 2 of every list; a page with its own
// title band (Reports) draws it directly. Widths come from `.list-filterbar`.

import type { ReactNode } from 'react';

export interface ListFilterBarProps {
  /** Search box, Selects, pickers and date boxes. */
  children?: ReactNode | undefined;
  /** Shows "Clear" at the end; resets every filter (and the search). */
  onClear?: (() => void) | undefined;
  clearDisabled?: boolean | undefined;
  'aria-label'?: string | undefined;
}

export function ListFilterBar({
  children,
  onClear,
  clearDisabled = false,
  'aria-label': ariaLabel,
}: ListFilterBarProps): React.JSX.Element {
  return (
    <div className="list-filterbar" role="search" aria-label={ariaLabel}>
      {children}
      {onClear ? (
        <button type="button" className="btn btn-ghost" onClick={onClear} disabled={clearDisabled}>
          Clear
        </button>
      ) : null}
    </div>
  );
}
