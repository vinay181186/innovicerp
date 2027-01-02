// The rules of the BOM Planning box (ADR-375): which parts can be ticked, what is
// refused before the save, and what is sent. No React, so it is tested alone
// (bom-plan.test.ts). The server checks everything again.

import {
  PLANS_BATCH_MAX,
  PR_VENDOR_TBD,
  isOwnSourcedBomLineType,
  wholePieces,
  type CreatePlanInput,
  type CreatePlansBatchInput,
  type PlanDetail,
  type PlanningBomChild,
  type PlanningBomResponse,
} from '@innovic/shared';
import {
  codeRange,
  dateProblems,
  planCount,
  qtyProblem,
  savedMessage,
  type PlanLinesCommon,
} from './plan-lines';

/** What a planner reads (docs/NAMING.md: a customer's part is "Customer supplies"). */
export const BOM_TYPE_TEXT: Record<PlanningBomChild['bomType'], string> = {
  manufacture: 'Make',
  purchase: 'Buy',
  outsource: 'Outsource',
  party_supplied: 'Customer supplies',
};

/** The BOM cascade stamps outsource PRs with this word; the same start here. Editable. */
const DEFAULT_OSP_PROCESS = 'OUTSOURCE';

/** What the user ticked and typed on one part. Kept by item id, apart from the part
 *  itself, so a refresh can bring new figures without touching it (SAV-8). */
export interface BomPartEntry {
  checked: boolean;
  /** Plan Qty as typed. null = not touched: the part's full To Plan. */
  qtyText: string | null;
  /** Outsource parts only. The CODE goes with the id: Edit Plan reads the code text. */
  vendorId: string | null;
  vendorCode: string;
  vendorLabel: string;
  process: string;
}
export type BomPartEntries = ReadonlyMap<string, BomPartEntry>;

export interface BomPlanCommon extends PlanLinesCommon {
  /** Customer Dispatch Date. Blank = the SO line's own Due Date. */
  dispatchDate: string;
}

/** Something is left to plan, and the customer does not supply it (ADR-307). */
export function isTickable(c: PlanningBomChild): boolean {
  return c.toPlanQty > 0 && isOwnSourcedBomLineType(c.bomType);
}

const untouched: BomPartEntry = {
  checked: false,
  qtyText: null,
  vendorId: null,
  vendorCode: '',
  vendorLabel: '',
  process: DEFAULT_OSP_PROCESS,
};

/** The box as it opens: every part with qty left to plan is ticked at its full To Plan. */
export function openingEntries(children: PlanningBomChild[]): BomPartEntries {
  return new Map(
    children.map((c) => [c.childItemId, { ...untouched, checked: isTickable(c) }] as const),
  );
}

/** After a refresh: a part that left is dropped, a part with nothing left to plan is
 *  unticked, a new part comes in unticked. Everything typed stays. Same map back if
 *  nothing moved. */
export function syncEntries(entries: BomPartEntries, children: PlanningBomChild[]): BomPartEntries {
  let changed = entries.size !== children.length;
  const next = new Map<string, BomPartEntry>();
  for (const c of children) {
    const was = entries.get(c.childItemId);
    const now = !was ? untouched : was.checked && !isTickable(c) ? { ...was, checked: false } : was;
    if (now !== was) changed = true;
    next.set(c.childItemId, now);
  }
  return changed ? next : entries;
}

export function editEntry(
  entries: BomPartEntries,
  id: string,
  patch: Partial<BomPartEntry>,
): BomPartEntries {
  const was = entries.get(id);
  return was ? new Map(entries).set(id, { ...was, ...patch }) : entries;
}

/** Ticks exactly the parts asked for and unticks the rest: all, none, or one type. */
export function tickOnly(
  entries: BomPartEntries,
  children: PlanningBomChild[],
  which: 'all' | 'none' | PlanningBomChild['bomType'],
): BomPartEntries {
  const next = new Map(entries);
  for (const c of children) {
    const was = next.get(c.childItemId);
    const checked = isTickable(c) && (which === 'all' || which === c.bomType);
    if (was && was.checked !== checked) next.set(c.childItemId, { ...was, checked });
  }
  return next;
}

export function tickableCount(
  children: PlanningBomChild[],
  type?: PlanningBomChild['bomType'],
): number {
  return children.filter((c) => isTickable(c) && (!type || c.bomType === type)).length;
}

export function tickedParts(
  children: PlanningBomChild[],
  entries: BomPartEntries,
): PlanningBomChild[] {
  return children.filter((c) => isTickable(c) && entries.get(c.childItemId)?.checked);
}

export function qtyTextOf(c: PlanningBomChild, entry: BomPartEntry | undefined): string {
  return entry?.qtyText ?? String(c.toPlanQty);
}

/** What is wrong with one ticked part, one sentence each. */
export function partProblems(c: PlanningBomChild, entry: BomPartEntry | undefined): string[] {
  const qty = qtyProblem({ remaining: c.toPlanQty }, qtyTextOf(c, entry));
  const out = qty ? [qty] : [];
  if (c.bomType === 'outsource') {
    if (!entry?.vendorId) out.push('Pick a vendor.');
    if (!entry?.process.trim()) out.push('Type the process.');
  }
  return out;
}

/** Everything that stops the save, one sentence each. Empty = send it. */
export function boxProblems(
  children: PlanningBomChild[],
  entries: BomPartEntries,
  common: BomPlanCommon,
  withAssembly: boolean,
): string[] {
  const ticked = tickedParts(children, entries);
  const count = ticked.length + (withAssembly ? 1 : 0);
  const out: string[] = [];
  if (count === 0) out.push('Tick at least one part.');
  if (count > PLANS_BATCH_MAX) {
    out.push(`One save takes ${PLANS_BATCH_MAX} Plans. ${count} are ticked.`);
  }
  out.push(...dateProblems(common));
  for (const c of ticked) {
    for (const problem of partProblems(c, entries.get(c.childItemId))) {
      out.push(`${c.childItemCode}: ${problem}`);
    }
  }
  return out;
}

/** The Plan keeps 200 characters of the name; Item Master allows 255. */
const nameText = (name: string | null): string => (name ?? '').slice(0, 200);

const PLAN_TYPE = {
  manufacture: 'manufacture',
  purchase: 'direct_purchase',
  outsource: 'full_outsource',
} as const;

function typeFields(c: PlanningBomChild, entry: BomPartEntry): Partial<CreatePlanInput> {
  if (c.bomType === 'purchase') return { dpVendorCodeText: PR_VENDOR_TBD };
  if (c.bomType === 'outsource') {
    return {
      foVendorId: entry.vendorId,
      foVendorCodeText: entry.vendorCode || null,
      foProcess: entry.process.trim(),
    };
  }
  return { opsSource: 'route_card' };
}

/** One Plan per ticked part in BOM order, then the assembly Plan. The Plan No. is the
 *  server's. Raw material is left out, not sent as null: only then does the server fill
 *  it (ADR-218). */
export function batchPayload(
  data: PlanningBomResponse,
  soCode: string,
  entries: BomPartEntries,
  common: BomPlanCommon,
  withAssembly: boolean,
  today: string,
): CreatePlansBatchInput {
  const shared = {
    planDate: today,
    soLineId: data.soLineId,
    soCodeText: soCode,
    plannedStartDate: common.startDate,
    plannedEndDate: common.endDate,
    customerDispatchDate: common.dispatchDate || data.dueDate?.slice(0, 10) || null,
    remarks: common.remarks.trim() || null,
    bomMasterId: data.bomMasterId,
    bomParentCode: data.parentItemCode,
  };
  const ticked = tickedParts(data.children, entries);
  const plans = ticked.flatMap((c): CreatePlanInput[] => {
    const entry = entries.get(c.childItemId);
    if (!entry || c.bomType === 'party_supplied') return [];
    return [
      {
        ...shared,
        planType: PLAN_TYPE[c.bomType],
        itemId: c.childItemId,
        itemCodeText: c.childItemCode,
        itemNameText: nameText(c.childItemName),
        orderQty: wholePieces(c.totalNeed),
        planQty: Number(qtyTextOf(c, entry).trim()),
        bomChildCode: c.childItemCode,
        ...typeFields(c, entry),
      },
    ];
  });
  if (withAssembly) {
    plans.push({
      ...shared,
      planType: 'assembly',
      itemCodeText: data.parentItemCode ?? '',
      itemNameText: nameText(data.parentItemName),
      orderQty: data.orderQty,
      planQty: data.orderQty,
    });
  }
  const buys = ticked.some((c) => c.bomType === 'purchase');
  return buys ? { plans, raiseBuyPartPrs: true } : { plans };
}

const prCount = (n: number): string => `${n} ${n === 1 ? 'PR' : 'PRs'}`;

/** "Save 275 Plans + 175 PRs". */
export function saveLabel(plans: number, prs: number): string {
  return `Save ${planCount(plans)}${prs > 0 ? ` + ${prCount(prs)}` : ''}`;
}

/** "275 Plans saved: PLN-.. to PLN-.., 175 PRs: .. to ..", from the server's answer. */
export function bomSavedMessage({
  plans,
  prCodes,
}: {
  plans: Pick<PlanDetail, 'code'>[];
  prCodes: string[];
}): string {
  const saved = savedMessage(plans);
  return prCodes.length > 0 ? `${saved}, ${prCount(prCodes.length)}: ${codeRange(prCodes)}` : saved;
}
