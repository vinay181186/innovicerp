// ADR-323, ADR-370 — the note on a NEW Plan / Production Order / Job Card about
// its Item + Drawing Rev: orange when the Rev is Unverified (the save goes on),
// red when it is Obsolete (the server refuses the save, in the same words).
// Reads the Rev through the same look-up the other forms use (Item + Rev), or by
// record id when that is all the form holds.

import { REV_WORK_WARN, revNotReleasedMessage, revUnverifiedWarning } from '@innovic/shared';
import { useItemRevision, useItemRevisionLookup } from '../api';
import { Banner } from '@/ui/feedback';

export function RevUnverifiedNote({
  itemId,
  rev,
  itemRevisionId,
}: {
  itemId?: string | null | undefined;
  /** The Drawing Rev as the form holds it ("1", "A"). */
  rev?: string | null | undefined;
  /** Used only when the form has no Item + Rev text. */
  itemRevisionId?: string | null | undefined;
}): React.JSX.Element | null {
  const byText = Boolean(itemId && rev);
  const byId = useItemRevision(!byText && itemRevisionId ? itemRevisionId : undefined);
  // The record alone does not name the latest Verified Rev; the look-up does.
  const obsoleteById = !byText && byId.data?.releaseStatus === 'obsolete' ? byId.data : null;
  const lookup = useItemRevisionLookup(
    byText ? itemId : obsoleteById?.itemId,
    byText ? rev : obsoleteById?.drawingRev,
  );
  const record = byText ? (lookup.data?.revision ?? null) : (byId.data ?? null);
  if (record?.releaseStatus === 'obsolete') {
    // Only the answer about this same Rev: the look-up follows a change late.
    const latest =
      lookup.data?.revision?.id === record.id ? lookup.data.release?.latestReleasedLabel : null;
    return (
      <Banner tone="error" role="alert">
        {revNotReleasedMessage(record.label, 'obsolete', latest)}
      </Banner>
    );
  }
  if (!record || !REV_WORK_WARN.includes(record.releaseStatus)) return null;
  return (
    <Banner tone="warn" role="status">
      {revUnverifiedWarning(record.label)}
    </Banner>
  );
}
