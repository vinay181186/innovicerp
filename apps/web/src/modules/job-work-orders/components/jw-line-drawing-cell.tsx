// Drawing of one JWSO line (ADR-323) — read-only. The PDF lives in the Drawing
// Register only; the line shows "📎 View drawing" when the register has one for
// its Item + Drawing Rev. No upload.
// Owner 2026-11-30: no orange notes on the order line — neither the "Latest
// verified drawing is … Confirm with the customer" note with its Confirmed tick
// (which also held the Save) nor the "Drawing Register has Drawing No. …" note.

import { DrawingRevInfo } from '@/modules/item-revisions/components/drawing-rev-field';

export function JwLineDrawingCell(props: {
  itemId?: string | null | undefined;
  itemCode?: string | null | undefined;
  /** The line's Drawing Rev as typed. */
  rev?: string | null | undefined;
}): React.JSX.Element | null {
  return <DrawingRevInfo itemId={props.itemId} itemCode={props.itemCode} rev={props.rev} />;
}
