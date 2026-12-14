// Plan entry for the edit-approval engine (ADR-202, Phase 2a; operations
// staged box by box since 2026-10, line approval phase 2).
//
// LIVE = editable (In Planning / Planned) AND (IN USE — something was made from
// it: a Production Order, its Job Card, a Purchase Request not cancelled; the
// SAME rule the plan Cancel refuses on, cancel.ts planCancelBlockers — OR an
// edit is already waiting on it). A plan nothing was made from edits directly
// even with the gate on; one with a pending request keeps going through the
// engine, which refuses a second ("already has an edit waiting").
//
// Boxes: the plan's own fields (planEditFields + the two money boxes) and, per
// operation (./plan-op-boxes.ts, labelled as the Job Card's ops, ADR-220):
//   op:<opSeq>:<attr>, op:add:<n>, op:remove:<opSeq>.
// applyEdit rebuilds the op list from the CURRENT ops, overwrites only the
// approved boxes, and replays it through updatePlanTx, so every plan §20 guard
// (FOR UPDATE lock, assertUnchangedSinceOpened, coverage / below-covered caps,
// raw-material-retyped-while-live guard, over-plan qty cap, the route-card-plan
// ops refusal, unique Op numbers, no QC right after OSP) runs exactly as a
// direct edit. The same writer is rehearsed at request time (service.ts
// updatePlanOrStage), so a doomed change is refused before it is staged.
//
// Every field the Plan edit form sends is a box or travels with one: the buy
// vendor / JW vendor boxes carry their id AND code text (the id used to be left
// behind, so an approved vendor change kept pointing at the old vendor), and the
// Unit Cost (dpCost) / Rate (foRate) boxes exist for a caller who may see prices.

import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { AccessFormKey, PlanOpInput, PlanStatus, UpdatePlanInput } from '@innovic/shared';
import { items, plans, vendors } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { canSeeFormPrice } from '../../lib/access';
import type { DiffField } from '../../lib/audit-trail';
import { isChildKey } from '../document-edits/line-boxes';
import { hasPendingDocumentEdit } from '../document-edits/pending';
import type { DocEditRegistryEntry, DocEditTarget } from '../document-edits/registry';
import {
  OP_PREFIX,
  type PlanOpRow,
  addedOpCarriesPrice,
  loadPlanOps,
  opCodeMaps,
  planOpDiffFields,
  planOpsAfter,
  planOpsBefore,
  proposedOpRows,
  rebuildPlanOps,
  requestOpSeqs,
} from './plan-op-boxes';
import { EDITABLE_STATUSES, planEditFields, updatePlanTx } from './service';

const PLAN_FORM_KEY: AccessFormKey = 'plan_create';
const ENTITY = 'Plan';

/** The frozen payload: the edit input plus the Op numbers the request was
 *  raised against (the add box's row-set ref, plan-op-boxes.ts). */
type PlanStagedPayload = UpdatePlanInput & { boxRowIds?: { op?: string[] } };

/**
 * THE Plan edit-approval "live" rule: editable (In Planning / Planned) AND (an
 * edit already waiting OR in use). In use = the plan Cancel's own refusal list
 * (cancel.ts planCancelBlockers: a Production Order on it, its live Job Card, a
 * Purchase Request it raised that is not cancelled) — one rule, not a copy.
 * Read by loadForDiff (the engine) and, under the plan lock, by updatePlanTx's
 * requireNotLive re-check — so the two can never drift. Every write that makes
 * those documents takes the same plan row lock first.
 */
export async function planEditGoesForApproval(
  tx: DbTransaction,
  companyId: string,
  plan: { id: string; planStatus: PlanStatus },
): Promise<boolean> {
  if (!EDITABLE_STATUSES.includes(plan.planStatus)) return false;
  if (await hasPendingDocumentEdit(tx, companyId, ENTITY, plan.id)) return true;
  // Imported on use: cancel.ts pulls in the activity log.
  const { planCancelBlockers } = await import('./cancel');
  return (await planCancelBlockers(tx, companyId, plan.id)).length > 0;
}

const opsOf = (target: DocEditTarget): PlanOpRow[] =>
  (target.doc['ops'] as PlanOpRow[] | undefined) ?? [];

/** The payload's ops tagged with their box identity; null when it sends none. */
function proposedOpsOf(
  payload: PlanStagedPayload | undefined,
  current: readonly PlanOpRow[],
): ReturnType<typeof proposedOpRows> | null {
  if (!payload?.ops) return null;
  return proposedOpRows(payload.ops, requestOpSeqs(payload.boxRowIds?.op, current));
}

/** The master code of a raw-material item, company-scoped. The snapshot stores
 *  this CODE under the `rawMaterialItemId` key so both sides of the diff read a
 *  code — planEditFields' own format then falls back to it (empty id→code map). */
async function itemCodeOf(
  tx: DbTransaction,
  companyId: string,
  itemId: string | null | undefined,
): Promise<string | null> {
  if (!itemId) return null;
  const rows = await tx
    .select({ code: items.code })
    .from(items)
    .where(and(eq(items.id, itemId), eq(items.companyId, companyId)))
    .limit(1);
  return rows[0]?.code ?? null;
}

/** The master code of a vendor, company-scoped — the value a vendor box shows
 *  when the payload carries only the id (the form sends the code text too). */
async function vendorCodeOf(
  tx: DbTransaction,
  companyId: string,
  vendorId: string | null | undefined,
): Promise<string | null> {
  if (!vendorId) return null;
  const rows = await tx
    .select({ code: vendors.code })
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.companyId, companyId)))
    .limit(1);
  return rows[0]?.code ?? null;
}

/** The money boxes, with the Plan form's own labels (Buy panel "Unit Cost",
 *  Full Outsource panel "Rate"). Price-gated in afterSnapshot like the PO rate
 *  and the Machine hour rate. Each is inserted right after its panel's vendor. */
const PLAN_MONEY_FIELD_AFTER: Record<string, DiffField> = {
  dpVendorCodeText: { key: 'dpCost', label: 'Unit Cost' },
  foVendorCodeText: { key: 'foRate', label: 'Rate' },
};

export const planEditRegistryEntry: DocEditRegistryEntry = {
  formKey: PLAN_FORM_KEY,

  // An operation ADDED with a Cost/pc: approving it writes that cost, so a
  // price-blind approver may reject it but not approve it.
  carriesPrice(field, proposedPayload) {
    const ops = proposedOpsOf(proposedPayload as PlanStagedPayload, []) ?? [];
    return addedOpCarriesPrice(field, ops);
  },

  diffFields(target, proposedInput): readonly DiffField[] {
    // Snapshots store the RM item CODE under `rawMaterialItemId`, so an empty
    // id→code map is correct: the field's format falls back to that code.
    const own = planEditFields(new Map()).flatMap((f) => {
      const money = PLAN_MONEY_FIELD_AFTER[f.key];
      return money ? [f, money] : [f];
    });
    const current = opsOf(target);
    return [
      ...own,
      ...planOpDiffFields(current, proposedOpsOf(proposedInput as PlanStagedPayload, current)),
    ];
  },

  async loadForDiff(tx, companyId, id, ctx): Promise<DocEditTarget | null> {
    const rows = await tx
      .select()
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1)
      .for('update');
    const plan = rows[0];
    if (!plan) return null;
    const rawMaterialItemCode = await itemCodeOf(tx, companyId, plan.rawMaterialItemId);
    // The ops, under the plan lock just taken (every plan_ops writer holds it).
    const ops = await loadPlanOps(tx, companyId, id);
    return {
      doc: { ...plan, rawMaterialItemCode, ops },
      updatedAt: plan.updatedAt,
      docCode: plan.code,
      // THE live rule (planEditGoesForApproval). The decide path never reads
      // isLive, so it skips the in-use reads.
      isLive:
        ctx?.purpose === 'decide' ? false : await planEditGoesForApproval(tx, companyId, plan),
    };
  },

  beforeSnapshot(target, proposedPayload, priorApproved) {
    const d = target.doc;
    const p = proposedPayload as PlanStagedPayload | undefined;
    const current = opsOf(target);
    return {
      ...planOpsBefore(
        current,
        proposedOpsOf(p, current) ?? undefined,
        p?.boxRowIds?.op,
        priorApproved,
      ),
      planDate: d['planDate'],
      planType: d['planType'],
      orderQty: d['orderQty'],
      planQty: d['planQty'],
      plannedStartDate: d['plannedStartDate'],
      plannedEndDate: d['plannedEndDate'],
      customerDispatchDate: d['customerDispatchDate'],
      rawMaterialGradeText: d['rawMaterialGradeText'],
      rawMaterialSizeText: d['rawMaterialSizeText'],
      rawMaterialItemId: d['rawMaterialItemCode'] ?? null,
      rmQtyPerPiece: d['rmQtyPerPiece'],
      // Vendor code text compared trimmed (the input schema trims its side), so
      // stray spaces in a stored code never make a box.
      dpVendorCodeText: (d['dpVendorCodeText'] as string | null)?.trim() || null,
      dpCost: d['dpCost'],
      dpRemarks: d['dpRemarks'],
      foVendorCodeText: (d['foVendorCodeText'] as string | null)?.trim() || null,
      foRate: d['foRate'],
      foProcess: d['foProcess'],
      foMaterialSrc: d['foMaterialSrc'],
      foDeliveryDate: d['foDeliveryDate'],
      foCostCenter: d['foCostCenter'],
      foRemarks: d['foRemarks'],
      requiredDocs: d['requiredDocs'],
      remarks: d['remarks'],
    };
  },

  async afterSnapshot(tx, companyId, input, user, target, opts) {
    const i = input as PlanStagedPayload;
    const out: Record<string, unknown> = {};
    if (i.ops !== undefined && target) {
      const current = opsOf(target);
      const showMoney = opts?.allPrices || (await canSeeFormPrice(user, PLAN_FORM_KEY));
      Object.assign(
        out,
        planOpsAfter(
          current,
          proposedOpsOf(i, current) ?? [],
          await opCodeMaps(tx, companyId, i.ops, current),
          showMoney,
        ),
      );
    }
    if (i.planDate !== undefined) out['planDate'] = i.planDate;
    if (i.planType !== undefined) out['planType'] = i.planType;
    if (i.orderQty !== undefined) out['orderQty'] = i.orderQty;
    if (i.planQty !== undefined) out['planQty'] = i.planQty;
    if (i.plannedStartDate !== undefined) out['plannedStartDate'] = i.plannedStartDate ?? null;
    if (i.plannedEndDate !== undefined) out['plannedEndDate'] = i.plannedEndDate ?? null;
    if (i.customerDispatchDate !== undefined)
      out['customerDispatchDate'] = i.customerDispatchDate ?? null;
    if (i.rawMaterialGradeText !== undefined)
      out['rawMaterialGradeText'] = i.rawMaterialGradeText ?? null;
    if (i.rawMaterialSizeText !== undefined)
      out['rawMaterialSizeText'] = i.rawMaterialSizeText ?? null;
    if (i.rawMaterialItemId !== undefined)
      out['rawMaterialItemId'] = await itemCodeOf(tx, companyId, i.rawMaterialItemId ?? null);
    if (i.rmQtyPerPiece !== undefined) out['rmQtyPerPiece'] = i.rmQtyPerPiece ?? null;
    // A vendor box reads the code text; a payload that sends only the id shows
    // the id's master code instead, so an id-only change is still a change.
    if (i.dpVendorCodeText !== undefined) {
      out['dpVendorCodeText'] = i.dpVendorCodeText ?? null;
    } else if (i.dpVendorId !== undefined) {
      out['dpVendorCodeText'] = await vendorCodeOf(tx, companyId, i.dpVendorId);
    }
    if (i.dpRemarks !== undefined) out['dpRemarks'] = i.dpRemarks ?? null;
    if (i.foVendorCodeText !== undefined) {
      out['foVendorCodeText'] = i.foVendorCodeText ?? null;
    } else if (i.foVendorId !== undefined) {
      out['foVendorCodeText'] = await vendorCodeOf(tx, companyId, i.foVendorId);
    }
    // Money only when the actor may see prices: the plan read hides dpCost /
    // foRate from a price-blind user, whose form then posts null — which must
    // not read as "cost cleared".
    if (
      (i.dpCost !== undefined || i.foRate !== undefined) &&
      (opts?.allPrices || (await canSeeFormPrice(user, PLAN_FORM_KEY)))
    ) {
      if (i.dpCost !== undefined) out['dpCost'] = i.dpCost;
      if (i.foRate !== undefined) out['foRate'] = i.foRate;
    }
    if (i.foProcess !== undefined) out['foProcess'] = i.foProcess ?? null;
    if (i.foMaterialSrc !== undefined) out['foMaterialSrc'] = i.foMaterialSrc ?? null;
    if (i.foDeliveryDate !== undefined) out['foDeliveryDate'] = i.foDeliveryDate ?? null;
    if (i.foCostCenter !== undefined) out['foCostCenter'] = i.foCostCenter ?? null;
    if (i.foRemarks !== undefined) out['foRemarks'] = i.foRemarks ?? null;
    if (i.requiredDocs !== undefined) out['requiredDocs'] = i.requiredDocs ?? null;
    if (i.remarks !== undefined) out['remarks'] = i.remarks ?? null;
    return out;
  },

  buildFilteredInput(proposedPayload, approvedFields) {
    const rec = proposedPayload as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const copy = (k: string): void => {
      if (rec[k] !== undefined) out[k] = rec[k];
    };
    const opFields: string[] = [];
    for (const field of approvedFields) {
      if (isChildKey(OP_PREFIX, field)) {
        opFields.push(field);
        continue;
      }
      switch (field) {
        case 'rawMaterialGradeText':
          // Grade travels as id + text together.
          copy('rawMaterialGradeText');
          copy('rawMaterialGradeId');
          break;
        case 'rawMaterialSizeText':
          copy('rawMaterialSizeText');
          copy('rawMaterialSizeId');
          break;
        // A vendor travels as id + code text together (one screen fact).
        case 'dpVendorCodeText':
          copy('dpVendorCodeText');
          copy('dpVendorId');
          break;
        case 'foVendorCodeText':
          copy('foVendorCodeText');
          copy('foVendorId');
          break;
        default:
          copy(field);
      }
    }
    if (Object.keys(out).length === 0 && opFields.length === 0) return null;
    if (opFields.length > 0) {
      // The op boxes travel with the whole proposed op list and the request's
      // op set; applyEdit rebuilds the list from the CURRENT ops.
      const p = proposedPayload as PlanStagedPayload;
      out['approvedOpFields'] = opFields;
      out['proposedOps'] = p.ops ?? [];
      if (p.boxRowIds?.op) out['requestOpSeqs'] = p.boxRowIds.op;
    }
    return out;
  },

  async applyEdit(tx, companyId, id, filteredInput, expectedUpdatedAt, user, target) {
    const {
      approvedOpFields,
      proposedOps,
      requestOpSeqs: frozenSeqs,
      ...own
    } = filteredInput as UpdatePlanInput & {
      approvedOpFields?: string[];
      proposedOps?: PlanOpInput[];
      requestOpSeqs?: string[];
    };
    const payload: UpdatePlanInput = { ...own, expectedUpdatedAt: expectedUpdatedAt ?? undefined };
    if (approvedOpFields && approvedOpFields.length > 0) {
      // The ops loadForDiff read under this same tx's plan lock (read again
      // only when called without them). Unapproved / rejected / superseded op
      // boxes keep the op at its current values.
      const current = target ? opsOf(target) : await loadPlanOps(tx, companyId, id);
      payload.ops = rebuildPlanOps(
        approvedOpFields,
        current,
        proposedOpRows(proposedOps ?? [], requestOpSeqs(frozenSeqs, current)),
      );
    }
    await updatePlanTx(tx, id, payload, user);
  },

  async loadUpdatedAts(tx, companyId, ids) {
    const map = new Map<string, Date | string | null>();
    if (ids.length === 0) return map;
    const rows = await tx
      .select({ id: plans.id, updatedAt: plans.updatedAt })
      .from(plans)
      .where(and(inArray(plans.id, ids), eq(plans.companyId, companyId)));
    for (const r of rows) map.set(r.id, r.updatedAt);
    return map;
  },
};
