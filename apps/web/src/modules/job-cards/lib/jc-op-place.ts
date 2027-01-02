// Job Card Edit — where an operation may be added or moved. Asked by the ⋯ menu
// (greyed with the reason) and again by the handlers in jc-status-content.tsx.
import type { OpFlowRow } from '@/modules/flow-views/types';
import type { JcOpEditValues } from '../components/jc-edit-op-row';
import { endsWithPinnedFinalQc } from './jc-pinned-final-qc';

/** Ops whose pieces went out: the server never renumbers them (jcOpMoveRefusal). */
const sentOpIds = (flowOps: readonly OpFlowRow[]): Set<string> =>
  new Set(
    flowOps.filter((f) => f.sentToVendorQty > 0 || f.returnedToVendorQty > 0).map((f) => f.jcOpId),
  );

/** Why row `i` cannot move one place up (-1) or down (1); undefined = it can. The
 *  two rows swap numbers, so neither may have started or be on a Delivery Challan,
 *  unless the swap takes it nearer its stored number (it was locked after the move);
 *  a live PR / PO does not matter (ADR-374). The ⋯ menu greys with it and moveOp
 *  (jc-status-content.tsx) refuses with it. */
export function moveBlockedReason(
  ops: readonly JcOpEditValues[],
  i: number,
  dir: -1 | 1,
  flowOps: readonly OpFlowRow[],
): string | undefined {
  const j = i + dir;
  if (j < 0) return 'Already first';
  if (j >= ops.length) return 'Already last';
  if (endsWithPinnedFinalQc(ops) && Math.max(i, j) === ops.length - 1) {
    return 'Final Inspection stays last';
  }
  const sent = sentOpIds(flowOps);
  for (const [at, to, who] of [
    [i, j, 'This operation'],
    [j, i, dir < 0 ? 'The operation above' : 'The operation below'],
  ] as const) {
    const o = ops[at]!;
    if (o.opSeq && Math.abs(to + 1 - o.opSeq) < Math.abs(at + 1 - o.opSeq)) continue;
    if (o.hasStarted) return `${who} has started`;
    if (o.id && sent.has(o.id)) return `${who} is on a Delivery Challan`;
  }
  return undefined;
}

/** Why no op can be added at index `at` (above row i = i, below it = i + 1);
 *  undefined = it can. Every op from `at` on would be renumbered. `row` is the
 *  ⋯ menu's own row, so the reason can say "This" or "A later". The menu greys
 *  with it and addOp (jc-status-content.tsx) refuses with it. */
export function addAtBlockedReason(
  ops: readonly JcOpEditValues[],
  at: number,
  flowOps: readonly OpFlowRow[],
  row: number,
): string | undefined {
  if (at === ops.length && endsWithPinnedFinalQc(ops)) return 'Final Inspection stays last';
  const who = (i: number): string => (i === row ? 'This operation' : 'A later operation');
  const started = ops.findIndex((o, i) => i >= at && o.hasStarted);
  if (started >= 0) return `${who(started)} has started`;
  const sent = sentOpIds(flowOps);
  const onDc = ops.findIndex((o, i) => i >= at && o.id && sent.has(o.id));
  return onDc >= 0 ? `${who(onDc)} is on a Delivery Challan` : undefined;
}
