// ADR-352 — the note an SO / JWSO page shows right after an edit changed a
// line's Drawing Rev: what moved, and what is left to do by hand. Nothing is
// trashed or made Obsolete automatically — another order may use the old Rev.
//
// The edit page passes only `revFrom` (line id + the Rev record the line HAD);
// everything else is read live, so the note is right even after a refresh.

import type {
  ItemRevisionDetail,
  ItemRevisionLinkedDoc,
  LineRevChangeState,
} from '@innovic/shared';
import type { QueryClient } from '@tanstack/react-query';
import { Fragment } from 'react';
import { ActionLink } from '@/components/shared/action-link';
import { Banner } from '@/ui/feedback';
import { drawingRegisterKeys, itemRevisionKeys, useItemRevision } from '../api';
import { ItemRevLink } from './item-rev-link';
import { drawingRevChanged } from './rev-change-reason';

interface RevLine {
  id: string;
  lineNo: number;
  revision: string;
  itemRevisionId: string | null;
  revChange?: LineRevChangeState | undefined;
}

/** The order page's `revFrom` search value — "<line id>:<old Rev record id>",
 *  comma separated — or undefined when no saved line's Rev text changed. */
export function revFromParam(
  before: readonly RevLine[],
  after: readonly RevLine[],
): string | undefined {
  const old = new Map(before.map((l) => [l.id, l]));
  const parts = after.flatMap((l) => {
    const was = old.get(l.id);
    return was && drawingRevChanged(was.revision, l.revision)
      ? [`${l.id}:${was.itemRevisionId ?? ''}`]
      : [];
  });
  return parts.length > 0 ? parts.join(',') : undefined;
}

/** What to add to "Sent for approval" when the edit changes the Rev of a line
 *  that already has a Plan: the note below cannot show, nothing has moved yet. */
export function stagedRevText(
  before: readonly RevLine[],
  sent: ReadonlyArray<{ id?: string | undefined; revision?: string | null | undefined }>,
): string {
  const old = new Map(before.map((l) => [l.id, l]));
  const docs = sent.flatMap((l) => {
    const was = l.id ? old.get(l.id) : undefined;
    return was?.revChange?.rule === 'reason' && drawingRevChanged(was.revision, l.revision)
      ? was.revChange.docs
      : [];
  });
  return docs.length > 0
    ? ` The Rev moves on ${docs.join(', ')} too: check operations and raw material after approval.`
    : '';
}

/** After a Rev change: drop the cached Rev records (their linked documents just
 *  moved — a cached one would still name this order) and re-read the rest. */
export function refreshRevViews(qc: QueryClient): void {
  qc.removeQueries({ queryKey: itemRevisionKeys.details() });
  void qc.invalidateQueries({ queryKey: itemRevisionKeys.all });
  void qc.invalidateQueries({ queryKey: drawingRegisterKeys.all });
}

export interface RevChangedFacts {
  /** This line's Plans that now carry the new Rev. */
  movedPlans: ItemRevisionLinkedDoc[];
  /** Other documents still on the old Rev (cancelled ones left out), one per number. */
  oldUsedBy: ItemRevisionLinkedDoc[];
  /** Nothing else uses the old Rev and it is not Obsolete yet. */
  oldLeftOver: boolean;
  needsRouteCard: boolean;
}

export function revChangedFacts(
  line: Pick<RevLine, 'revChange'>,
  oldRev: ItemRevisionDetail | undefined,
  newRev: ItemRevisionDetail | undefined,
): RevChangedFacts {
  const lineDocs = line.revChange?.docs ?? [];
  const seen = new Set<string>();
  const oldUsedBy = (oldRev?.linkedDocs ?? []).filter((d) => {
    if (d.docType === 'route_card' || d.status === 'cancelled' || seen.has(d.code)) return false;
    seen.add(d.code);
    return true;
  });
  return {
    movedPlans: (newRev?.linkedDocs ?? []).filter(
      (d) => d.docType === 'plan' && lineDocs.includes(d.code),
    ),
    oldUsedBy,
    oldLeftOver: Boolean(
      oldRev &&
      oldUsedBy.length === 0 &&
      !oldRev.usedElsewhere &&
      oldRev.releaseStatus !== 'obsolete',
    ),
    needsRouteCard: Boolean(oldRev?.routeCardId && newRev && !newRev.routeCardId),
  };
}

const DOC_PAGE = {
  so_line: '/sales-orders/$id',
  jw_line: '/job-work-orders/$id',
  route_card: '/route-cards/$id',
  plan: '/plans/$id',
  production_order: '/production-orders/$id',
  job_card: '/job-cards/$id',
} as const satisfies Record<ItemRevisionLinkedDoc['docType'], string>;

/** A document number: a link when this person may open its page. */
function DocNo({
  docType,
  docId,
  code,
}: Pick<ItemRevisionLinkedDoc, 'docType' | 'docId' | 'code'>): React.JSX.Element {
  return (
    <ActionLink to={DOC_PAGE[docType]} params={{ id: docId }} className="td-code" fallback="text">
      {code}
    </ActionLink>
  );
}

/** How many numbers a sentence names before "and N more". */
const MAX_NAMED = 5;

function DocNos({ docs }: { docs: ItemRevisionLinkedDoc[] }): React.JSX.Element {
  const more = docs.length - MAX_NAMED;
  return (
    <>
      {docs.slice(0, MAX_NAMED).map((d, i) => (
        <Fragment key={`${d.docType}:${d.docId}`}>
          {i > 0 ? ', ' : null}
          <DocNo docType={d.docType} docId={d.docId} code={d.code} />
        </Fragment>
      ))}
      {more > 0 ? ` and ${more} more` : null}
    </>
  );
}

/** One changed line. Its own component: each line reads its own two Revs. */
function RevChangedLine({
  line,
  oldId,
}: {
  line: RevLine;
  oldId: string | undefined;
}): React.JSX.Element {
  const oldQuery = useItemRevision(oldId);
  const newQuery = useItemRevision(line.itemRevisionId ?? undefined);
  const first = (
    <div className="fw-700">
      Line {line.lineNo} is now Rev {line.revision}.
    </div>
  );
  const oldRev = oldQuery.data;
  const newRev = newQuery.data;
  // Wait for both, so the note never says something it then takes back. One
  // that failed to load leaves only the first sentence.
  if (!newRev || (oldId && !oldRev)) return first;

  const facts = revChangedFacts(line, oldRev, newRev);
  const many = facts.movedPlans.length > 1;
  const oldLabel = oldRev ? <ItemRevLink itemRevisionId={oldRev.id} label={oldRev.label} /> : null;
  const oldCard =
    oldRev?.routeCardId && oldRev.routeCardCode ? (
      <DocNo docType="route_card" docId={oldRev.routeCardId} code={oldRev.routeCardCode} />
    ) : null;
  return (
    <div>
      {first}
      {facts.movedPlans.length > 0 ? (
        <div>
          <DocNos docs={facts.movedPlans} /> moved to Rev {newRev.drawingRev}. Check{' '}
          {many ? 'their' : 'its'} operations and raw material.
        </div>
      ) : null}
      {facts.needsRouteCard ? (
        <div>
          <ItemRevLink itemRevisionId={newRev.id} label={newRev.label} /> has no Route Card.{' '}
          <ActionLink
            to="/route-cards/new"
            search={{
              itemId: newRev.itemId,
              ...(newRev.itemCode ? { itemCode: newRev.itemCode } : {}),
              ...(newRev.itemName ? { itemName: newRev.itemName } : {}),
            }}
            className="fw-700"
            fallback="text"
          >
            Create one
          </ActionLink>
          .
        </div>
      ) : null}
      {facts.oldUsedBy.length > 0 ? (
        <div>
          {oldLabel} is still used by <DocNos docs={facts.oldUsedBy} />.
        </div>
      ) : null}
      {facts.oldLeftOver && oldRev ? (
        <div>
          {oldLabel} is still in the Drawing Register
          {oldCard ? <> and has Route Card {oldCard}</> : null}. If Rev {oldRev.drawingRev} was a
          mistake, {oldCard ? <>move {oldCard} to Trash and </> : null}mark {oldLabel} Obsolete.
        </div>
      ) : null}
    </div>
  );
}

/** The closable note on the SO / JWSO page. Nothing when `revFrom` names no
 *  line of this order, or the line is back on the Rev it had. */
export function RevChangedNote({
  revFrom,
  lines,
  onDismiss,
}: {
  revFrom: string | undefined;
  lines: readonly RevLine[];
  onDismiss: () => void;
}): React.JSX.Element | null {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const changed = (revFrom ?? '').split(',').flatMap((part) => {
    const [lineId = '', oldId = ''] = part.split(':');
    const line = byId.get(lineId);
    if (!line || (oldId && oldId === line.itemRevisionId)) return [];
    return [{ line, oldId: oldId || undefined }];
  });
  if (changed.length === 0) return null;
  return (
    <Banner tone="warn" onDismiss={onDismiss}>
      {changed.map((c) => (
        <RevChangedLine key={c.line.id} line={c.line} oldId={c.oldId} />
      ))}
    </Banner>
  );
}
