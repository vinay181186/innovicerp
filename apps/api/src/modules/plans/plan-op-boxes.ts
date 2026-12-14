// A Plan's operations as edit-approval boxes (ADR-202 line approval, phase 2) —
// the plan-side projection document-edits/line-boxes.ts needs. The box
// mechanics (keys, the add box's row-set ref, the rebuilt row array) are
// line-boxes'; the labels and the attribute set are the Job Card's (ADR-220,
// job-cards/jc-op-edit.ts), so an operation reads the same on both approvals:
//   op:<opSeq>:<attr>   "Op 30 CUTTING · Cycle Time (min)"
//   op:add:<n>          "Op 50 TPI (added)"
//   op:remove:<opSeq>   "Op 40 DRILLING (removed)"
//
// Row identity is the op's SEQUENCE, not its plan_ops id: the plan writer
// (updatePlanTx) replaces every op on each save — soft-delete + reinsert, keyed
// on op_seq — so the ids change with every ops save, and a second click on the
// same request (approve op 1 now, op 2 later) would find none of its boxes. The
// sequence is what the writer itself matches on (unique per live plan,
// plan_ops_plan_seq_uniq). An op whose Op number is changed therefore reads as
// one op removed and one added.
//
// Proposed values mirror what updatePlanTx would STORE (insertOps defaults,
// the program / tool / machine / OSP-vendor restore from the prior op), so a
// box shows exactly the change approval would make, and a resent unchanged op
// is no box.

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { fmtOpSrNo, type PlanOpInput } from '@innovic/shared';
import { machines, planOps, vendors } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import type { DiffField } from '../../lib/audit-trail';
import {
  type ChildBoxSpec,
  type CurrentChild,
  type ProposedChild,
  addOrdinals,
  approvedChildBoxes,
  childAddKey,
  childAfter,
  childBefore,
  childKey,
  childRemoveKey,
  parseChildKey,
  rebuildChildRows,
  rowSetContext,
} from '../document-edits/line-boxes';
import {
  JC_OP_ATTR_LABEL,
  JC_OP_EDIT_ATTRS,
  JC_OP_TYPE_LABEL,
  jcOpAddLabel,
  jcOpChangeLabel,
  jcOpRemoveLabel,
} from '../job-cards/jc-op-edit';

export const OP_PREFIX = 'op';

/** One live plan op as loadForDiff reads it, with the machine / vendor codes. */
export interface PlanOpRow {
  id: string;
  opSeq: number;
  operation: string;
  opType: string;
  machineId: string | null;
  machineCodeText: string | null;
  machineCode: string | null;
  cycleTimeMin: string | number;
  program: string | null;
  toolNo: string | null;
  toolDetails: string | null;
  qcRequired: boolean;
  outsourceVendorId: string | null;
  outsourceVendorText: string | null;
  outsourceVendorCode: string | null;
  outsourceCost: string | number;
}

/** A payload op with the row identity the boxes use (its sequence, when the op
 *  was on the plan the request was raised against; none = an added op). */
export type PlanOpBoxRow = PlanOpInput & { id?: string | undefined };

export const opRowId = (opSeq: number): string => String(opSeq);

const trimmed = (v: string | null | undefined): string | null => v?.trim() || null;

// Same formats as the JC registry: words for the type, Yes / No for QC.
const opAttrFormat = (attr: string): DiffField['format'] => {
  if (attr === 'opType') {
    return (v) => (v == null ? null : (JC_OP_TYPE_LABEL[String(v)] ?? String(v)));
  }
  if (attr === 'qcRequired') return (v) => (v == null ? null : v ? 'Yes' : 'No');
  return undefined;
};

const OP_SPEC: ChildBoxSpec = {
  prefix: OP_PREFIX,
  rowWord: 'Op',
  attrs: JC_OP_EDIT_ATTRS.map((attr) => {
    const format = opAttrFormat(attr);
    return { attr, label: JC_OP_ATTR_LABEL[attr], ...(format ? { format } : {}) };
  }),
};

/** The plan's live ops, in Op order. Not locked: every writer of plan_ops
 *  (updatePlanTx, execute) holds the PLAN row lock, which loadForDiff takes
 *  first — and a FOR UPDATE cannot sit on the outer-joined machine / vendor. */
export async function loadPlanOps(
  tx: DbTransaction,
  companyId: string,
  planId: string,
): Promise<PlanOpRow[]> {
  return tx
    .select({
      id: planOps.id,
      opSeq: planOps.opSeq,
      operation: planOps.operation,
      opType: planOps.opType,
      machineId: planOps.machineId,
      machineCodeText: planOps.machineCodeText,
      machineCode: machines.code,
      cycleTimeMin: planOps.cycleTimeMin,
      program: planOps.program,
      toolNo: planOps.toolNo,
      toolDetails: planOps.toolDetails,
      qcRequired: planOps.qcRequired,
      outsourceVendorId: planOps.outsourceVendorId,
      outsourceVendorText: planOps.outsourceVendorText,
      outsourceVendorCode: vendors.code,
      outsourceCost: planOps.outsourceCost,
    })
    .from(planOps)
    .leftJoin(machines, eq(machines.id, planOps.machineId))
    .leftJoin(vendors, eq(vendors.id, planOps.outsourceVendorId))
    .where(
      and(eq(planOps.planId, planId), eq(planOps.companyId, companyId), isNull(planOps.deletedAt)),
    )
    .orderBy(asc(planOps.opSeq));
}

/** The request's op set: the sequences frozen with the payload, else the
 *  plan's current ones. */
export function requestOpSeqs(
  frozen: readonly string[] | undefined,
  current: readonly PlanOpRow[],
): ReadonlySet<string> {
  return new Set(frozen ?? current.map((o) => opRowId(o.opSeq)));
}

/** Payload ops tagged with their row identity (see the file header). */
export function proposedOpRows(
  ops: readonly PlanOpInput[],
  requestSeqs: ReadonlySet<string>,
): PlanOpBoxRow[] {
  return ops.map((o) => ({
    ...o,
    id: requestSeqs.has(opRowId(o.opSeq)) ? opRowId(o.opSeq) : undefined,
  }));
}

const machineShown = (code: string | null, text: string | null): string | null =>
  code ?? trimmed(text);
const vendorShown = (text: string | null, code: string | null): string | null =>
  trimmed(text) ?? code;

function currentChildren(ops: readonly PlanOpRow[]): CurrentChild[] {
  return ops.map((o) => ({
    id: opRowId(o.opSeq),
    no: fmtOpSrNo(o.opSeq),
    values: {
      operation: trimmed(o.operation),
      opType: o.opType,
      machineCode: machineShown(o.machineCode, o.machineCodeText),
      outsourceVendorCode: vendorShown(o.outsourceVendorText, o.outsourceVendorCode),
      cycleTimeMin: Number(o.cycleTimeMin),
      program: trimmed(o.program),
      toolNo: trimmed(o.toolNo),
      toolDetails: trimmed(o.toolDetails),
      qcRequired: o.qcRequired,
      outsourceCost: Number(o.outsourceCost),
    },
    summary: `Op ${fmtOpSrNo(o.opSeq)} ${o.operation}`,
    removeName: o.operation,
  }));
}

/** Master codes the proposed ops point at (machine / OSP vendor ids). */
export interface OpCodeMaps {
  machineCodeById: Map<string, string>;
  vendorCodeById: Map<string, string>;
}

/** What updatePlanTx would store for each payload op, shown as the boxes read
 *  it. Money (Cost/pc) only when `showMoney` — the plan read hides it from a
 *  price-blind user, whose form then posts 0, which must not read as a change. */
function proposedChildren(
  rows: readonly PlanOpBoxRow[],
  current: readonly PlanOpRow[],
  codes: OpCodeMaps,
  showMoney: boolean,
): ProposedChild[] {
  const priorBySeq = new Map(current.map((o) => [o.opSeq, o]));
  return rows.map((p) => {
    const prior = priorBySeq.get(p.opSeq);
    const machineId = p.machineId ?? prior?.machineId ?? null;
    const sameVendorText = (p.outsourceVendorText ?? '') === (prior?.outsourceVendorText ?? '');
    const vendorId =
      p.outsourceVendorId ?? (sameVendorText ? (prior?.outsourceVendorId ?? null) : null);
    const v: Record<string, unknown> = {
      operation: trimmed(p.operation),
      opType: p.opType ?? 'process',
      machineCode: machineShown(
        machineId ? (codes.machineCodeById.get(machineId) ?? null) : null,
        p.machineCodeText ?? null,
      ),
      outsourceVendorCode: vendorShown(
        p.outsourceVendorText ?? null,
        vendorId ? (codes.vendorCodeById.get(vendorId) ?? null) : null,
      ),
      cycleTimeMin: p.cycleTimeMin ?? 0,
      program: trimmed(p.program ?? prior?.program),
      toolNo: trimmed(p.toolNo ?? prior?.toolNo),
      toolDetails: trimmed(p.toolDetails ?? prior?.toolDetails),
      qcRequired: p.qcRequired ?? false,
    };
    if (showMoney) v['outsourceCost'] = p.outsourceCost ?? 0;
    return {
      id: p.id,
      values: v,
      summary: `Op ${fmtOpSrNo(p.opSeq)} ${p.operation} (${JC_OP_TYPE_LABEL[p.opType ?? 'process'] ?? p.opType})`,
    };
  });
}

/** The op boxes, labelled as the Job Card labels its ops. */
export function planOpDiffFields(
  current: readonly PlanOpRow[],
  proposed: readonly PlanOpBoxRow[] | null,
): DiffField[] {
  const out: DiffField[] = [];
  for (const o of current) {
    const rowId = opRowId(o.opSeq);
    for (const a of OP_SPEC.attrs) {
      out.push({
        key: childKey(OP_PREFIX, rowId, a.attr),
        label: jcOpChangeLabel(o.opSeq, o.operation, a.label),
        ...(a.format ? { format: a.format } : {}),
      });
    }
    out.push({
      key: childRemoveKey(OP_PREFIX, rowId),
      label: jcOpRemoveLabel(o.opSeq, o.operation),
    });
  }
  for (const { n, row } of addOrdinals(proposed ?? [])) {
    out.push({ key: childAddKey(OP_PREFIX, n), label: jcOpAddLabel(row.opSeq - 1, row.operation) });
  }
  return out;
}

/** Current values of every op box (and the add boxes' row-set ref). */
export function planOpsBefore(
  current: readonly PlanOpRow[],
  proposed: readonly PlanOpBoxRow[] | undefined,
  requestRowIds: readonly string[] | undefined,
  priorApproved: Iterable<string> | undefined,
): Record<string, unknown> {
  return childBefore(
    OP_SPEC,
    currentChildren(current),
    rowSetContext(proposed, requestRowIds, priorApproved),
  );
}

/** The master codes of the machine / vendor ids the payload names that the
 *  current ops do not already carry — two reads at most. */
export async function opCodeMaps(
  tx: DbTransaction,
  companyId: string,
  rows: readonly PlanOpInput[],
  current: readonly PlanOpRow[],
): Promise<OpCodeMaps> {
  const machineCodeById = new Map<string, string>();
  const vendorCodeById = new Map<string, string>();
  for (const o of current) {
    if (o.machineId && o.machineCode) machineCodeById.set(o.machineId, o.machineCode);
    if (o.outsourceVendorId && o.outsourceVendorCode) {
      vendorCodeById.set(o.outsourceVendorId, o.outsourceVendorCode);
    }
  }
  const mIds = [...new Set(rows.flatMap((r) => (r.machineId ? [r.machineId] : [])))].filter(
    (x) => !machineCodeById.has(x),
  );
  const vIds = [
    ...new Set(rows.flatMap((r) => (r.outsourceVendorId ? [r.outsourceVendorId] : []))),
  ].filter((x) => !vendorCodeById.has(x));
  if (mIds.length > 0) {
    const ms = await tx
      .select({ id: machines.id, code: machines.code })
      .from(machines)
      .where(and(inArray(machines.id, mIds), eq(machines.companyId, companyId)));
    for (const m of ms) machineCodeById.set(m.id, m.code);
  }
  if (vIds.length > 0) {
    const vs = await tx
      .select({ id: vendors.id, code: vendors.code })
      .from(vendors)
      .where(and(inArray(vendors.id, vIds), eq(vendors.companyId, companyId)));
    for (const v of vs) vendorCodeById.set(v.id, v.code);
  }
  return { machineCodeById, vendorCodeById };
}

/** Proposed values of the op boxes the payload touches. */
export function planOpsAfter(
  current: readonly PlanOpRow[],
  proposed: readonly PlanOpBoxRow[],
  codes: OpCodeMaps,
  showMoney: boolean,
): Record<string, unknown> {
  return childAfter(
    OP_SPEC,
    currentChildren(current),
    proposedChildren(proposed, current, codes, showMoney),
  );
}

/** A current op as a writer input carrying its CURRENT values. */
function opInputFromRow(o: PlanOpRow): PlanOpBoxRow {
  return {
    id: opRowId(o.opSeq),
    opSeq: o.opSeq,
    machineId: o.machineId,
    machineCodeText: o.machineCodeText,
    operation: o.operation,
    opType: o.opType as PlanOpInput['opType'],
    cycleTimeMin: Number(o.cycleTimeMin),
    program: o.program,
    toolNo: o.toolNo,
    toolDetails: o.toolDetails,
    qcRequired: o.qcRequired,
    outsourceVendorId: o.outsourceVendorId,
    outsourceVendorText: o.outsourceVendorText,
    outsourceCost: Number(o.outsourceCost),
  };
}

/** One approved op box copied onto the rebuilt op — the same "what would be
 *  stored" rules proposedChildren shows. */
function applyOpAttr(row: PlanOpBoxRow, p: PlanOpBoxRow, attr: string): void {
  switch (attr) {
    case 'operation':
      row.operation = p.operation;
      return;
    case 'opType':
      row.opType = p.opType ?? 'process';
      return;
    case 'machineCode':
      row.machineId = p.machineId ?? row.machineId ?? null;
      row.machineCodeText = p.machineCodeText ?? null;
      return;
    case 'outsourceVendorCode': {
      const same = (p.outsourceVendorText ?? '') === (row.outsourceVendorText ?? '');
      row.outsourceVendorId =
        p.outsourceVendorId ?? (same ? (row.outsourceVendorId ?? null) : null);
      row.outsourceVendorText = p.outsourceVendorText ?? null;
      return;
    }
    case 'cycleTimeMin':
      row.cycleTimeMin = p.cycleTimeMin ?? 0;
      return;
    case 'program':
      row.program = p.program ?? row.program ?? null;
      return;
    case 'toolNo':
      row.toolNo = p.toolNo ?? row.toolNo ?? null;
      return;
    case 'toolDetails':
      row.toolDetails = p.toolDetails ?? row.toolDetails ?? null;
      return;
    case 'qcRequired':
      row.qcRequired = p.qcRequired ?? false;
      return;
    case 'outsourceCost':
      row.outsourceCost = p.outsourceCost ?? 0;
      return;
  }
}

/** The full op list to replay through updatePlanTx: every current op (minus an
 *  approved removal) at its current values, overwritten only by its approved
 *  boxes, plus the approved added ops. */
export function rebuildPlanOps(
  approvedFields: Iterable<string>,
  current: readonly PlanOpRow[],
  proposed: readonly PlanOpBoxRow[],
): PlanOpInput[] {
  const approved = approvedChildBoxes(OP_PREFIX, approvedFields);
  const rows = rebuildChildRows(
    approved,
    current.map((o) => ({ id: opRowId(o.opSeq), input: opInputFromRow(o) })),
    proposed,
    applyOpAttr,
  );
  return rows.map(({ id: _id, ...op }) => op);
}

/** An op ADDED with an outsource cost carries a price (decide refuses a
 *  price-blind approver; the box shows no money). */
export function addedOpCarriesPrice(field: string, ops: readonly PlanOpBoxRow[]): boolean {
  const k = parseChildKey(OP_PREFIX, field);
  if (k?.kind !== 'add') return false;
  const added = addOrdinals(ops).find((a) => a.n === k.n)?.row;
  return Number(added?.outsourceCost ?? 0) !== 0;
}
