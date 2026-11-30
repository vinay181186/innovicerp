// DrawingRevInfo — what an SO / JWSO line or a Route Card shows about its
// Item + Drawing Rev (ADR-323). READ-ONLY: the drawing PDF is uploaded only in
// the Drawing Register (Drawing Register Entry right), never on an order line
// or a Route Card.
//
// As soon as the item and a valid Rev are both filled this looks ABC/<rev> up:
//
//   register has a PDF   → "📎 View drawing" (opens the drawing page, new tab)
//
// No status chip on the line (owner 2026-11-26: "no need to show any tag").
// No orange notes either (owner 2026-11-30): the "Latest verified drawing is …
// Confirm with the customer" note + its Confirmed tick (which held the Save)
// and the "Drawing Register has Drawing No. …" note were removed.

import { itemRevLabel } from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { fileNameFromPath } from '@/components/shared/file-preview-modal';
import { cleanDrawingRev, useItemRevisionLookup } from '../api';

export interface DrawingRevInfoProps {
  itemId: string | null | undefined;
  /** Shown in "ABC/1" while the record does not exist yet. */
  itemCode: string | null | undefined;
  /** The Drawing Rev as typed on the form. */
  rev: string | null | undefined;
  /** Route Card: show the PDF's file name beside the link. */
  showFileName?: boolean | undefined;
}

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

export function DrawingRevInfo(props: DrawingRevInfoProps): React.JSX.Element | null {
  const { itemId, itemCode, rev, showFileName } = props;
  const lookup = useItemRevisionLookup(itemId, rev);
  const cleaned = cleanDrawingRev(rev);
  const active = Boolean(itemId && cleaned);
  const data = active ? lookup.data : undefined;
  const revision = data?.revision ?? null;
  const file = revision?.drawingFilePath ?? null;
  const label = revision?.label ?? itemRevLabel(itemCode, cleaned);

  if (!active) return null;
  if (lookup.isFetching && !lookup.data) {
    return (
      <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
        <Loader2 size={12} className="inline animate-spin" /> checking {label}…
      </span>
    );
  }
  if (lookup.isError && !lookup.data) {
    return (
      <span className="red" style={{ fontSize: 'var(--fs-xs)' }}>
        Could not check {label}
      </span>
    );
  }
  if (!file) return null;
  return (
    <div style={{ minWidth: 0 }}>
      {file && revision ? (
        <span
          style={{
            display: 'inline-flex',
            gap: 'var(--sp-1)',
            alignItems: 'center',
            whiteSpace: 'nowrap',
          }}
        >
          {showFileName ? (
            <span className="mono" title={fileNameFromPath(file)}>
              {fileNameFromPath(file)}
            </span>
          ) : null}
          <ViewDrawingLink itemRevisionId={revision.id} />
        </span>
      ) : null}
    </div>
  );
}
