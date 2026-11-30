// ViewDrawingLink — "📎 View drawing", opens a Drawing Register drawing page in a
// new tab. Used by Item Master (Drawing Revs) and the Route Card form.
// The order-line DrawingRevInfo that also lived here was removed (owner
// 2026-11-30: no "View drawing" link and no drawing notes on SO / JWSO lines).

import { Link } from '@tanstack/react-router';

/** "📎 View drawing" — opens the drawing page in a new tab. */
export function ViewDrawingLink({ itemRevisionId }: { itemRevisionId: string }): React.JSX.Element {
  return (
    <Link
      to="/drawings/$itemRevisionId"
      params={{ itemRevisionId }}
      target="_blank"
      rel="noopener"
      title="Open the drawing page in a new tab"
      onClick={(e) => e.stopPropagation()}
    >
      📎 View drawing
    </Link>
  );
}
