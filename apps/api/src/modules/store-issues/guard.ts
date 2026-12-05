// Item Issue — what a slip is issued against, and the To Issue cap
// (ADR-193 phase 3b, spec §11 paper tests M1–M3, M10).
//
//   job_card     the JC must exist; a line of any item the card requires (its
//                RM item, and ADR-225 a Multi-Level Plan sub-assembly's child
//                parts) over its To Issue needs confirmation
//   assembly_so  an Equipment SO with a live BOM; only BOM parts; every part
//                over its To Issue needs confirmation
//   general      Department required
//
// "Needs confirmation" = 409 { needsConfirmation, over[] } unless the caller
// sent confirmReason AND holds issue_create 'approve'. The numbers come from
// lib/material-requirement.ts — the same ones the Material view shows.

import { ISSUE_AGAINST_LABELS, type CreateStoreIssueInput } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { hasFormAccess } from '../../lib/access';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import {
  balanceOf,
  type BomPart,
  jcRequirements,
  readBomParts,
  readIssuedReturned,
  readJcHead,
  readSoHead,
} from '../../lib/material-requirement';
import { roundQty } from '../../lib/stock-ledger';
import { assertProductionOrderNotShortClosed } from '../../lib/production-order-stop';
import { lockLiveJobCardForShare } from '../job-cards/cancel';

/** ADR-307 — the refusal for a customer (party_supplied) BOM part offered to
 *  a company-store path (Item Issue against an Assembly SO, assembly reserve). */
export function customerPartRefusal(code: string): string {
  return `${code} is a customer part — use Issue Customer RM on the Assembly Tracker`;
}

/** ADR-307 — the BOM parts the COMPANY store supplies: readBomParts minus the
 *  party_supplied children (those are issued from the customer store via Issue
 *  Customer RM; postStockMove refuses a party-owned item anyway). Filtered here
 *  at the company-store call sites — readBomParts itself stays whole because
 *  assembly fitting must keep counting customer parts. */
export async function readCompanyBomParts(
  tx: DbTransaction,
  companyId: string,
  bomId: string,
  units: number,
): Promise<{ parts: Map<string, BomPart>; customerPartIds: Set<string> }> {
  const all = await readBomParts(tx, companyId, bomId, units);
  const rows = (await tx.execute(sql`
    SELECT DISTINCT child_item_id FROM public.bom_master_lines
     WHERE bom_master_id = ${bomId}::uuid AND company_id = ${companyId}::uuid
       AND deleted_at IS NULL AND bom_type = 'party_supplied'
  `)) as unknown as Array<{ child_item_id: string }>;
  const customerPartIds = new Set(rows.map((r) => r.child_item_id));
  for (const id of customerPartIds) all.delete(id);
  return { parts: all, customerPartIds };
}

/** ADR-332 — the refusal for an own-stock Item Issue against a Job-Work Job
 *  Card: its material is the customer's -RM, issued only as a Customer
 *  Material Issue (party-material-issues createPartyMaterialIssue — the one
 *  writer of that stock, CLAUDE.md §20.1). */
export function jwCardRefusal(jc: {
  code: string;
  jwCode: string | null;
  jwLineNo: number | null;
}): string {
  const line = jc.jwCode ? `${jc.jwCode} Ln ${jc.jwLineNo ?? '?'}` : 'a JWSO line';
  return (
    `${jc.code} is a Job Work card (${line}). Its material is the customer's RM — ` +
    `pick the Job Card again on the Issue screen to issue it as Customer RM.`
  );
}

export interface IssueTarget {
  jobCardId: string | null;
  productionOrderId: string | null;
  salesOrderId: string | null;
  department: string | null;
  /** "Job Card JC-0012" / "Assembly SO IN-SO-00012" / "General / Consumable · Maintenance". */
  label: string;
}

export interface OverLine {
  itemCode: string;
  toIssueQty: number;
  qty: number;
}

/**
 * Resolve the target and check every line against its To Issue. Call AFTER the
 * items are locked, so a concurrent issue on the same item has committed and
 * is counted in Issued.
 */
export async function resolveTargetAndCap(
  tx: DbTransaction,
  companyId: string,
  input: CreateStoreIssueInput,
  itemCodes: Map<string, string>,
): Promise<{ target: IssueTarget; over: OverLine[] }> {
  const department = input.department?.trim() || null;
  const over: OverLine[] = [];

  if (input.issueAgainst === 'job_card') {
    const jc = await readJcHead(tx, companyId, input.jobCardId!);
    if (!jc) throw new NotFoundError('Job Card not found. Pick the Job Card again.');
    // A closed card, or one whose Production Order was short-closed (ADR-182),
    // takes no new material. Returns of what is still out stay allowed.
    if (jc.closed) {
      throw new ValidationError(`${jc.code} is closed — it takes no more material issues`);
    }
    // ADR-332 — a Job-Work card takes no own-stock issue (the customer's RM
    // goes through Customer Material Issue). Returns / reversals of slips
    // already on the card do not pass through here and stay allowed.
    if (jc.sourceJwLineId) throw new ValidationError(jwCardRefusal(jc));
    await assertProductionOrderNotShortClosed(tx, jc.id);
    // ADR-235 — share-lock the live card (after the item locks): a Job Card
    // cancel committing meanwhile leaves nothing to issue against.
    await lockLiveJobCardForShare(tx, companyId, jc.id, jc.code);
    // ADR-225 — every requirement line (RM, plus a Multi-Level Plan
    // sub-assembly's child parts), the same list the Material view shows.
    const reqs = await jcRequirements(tx, companyId, jc);
    let got: Awaited<ReturnType<typeof readIssuedReturned>> | null = null;
    for (const req of reqs) {
      // Every slip line of the item counts — the same item on two lines
      // (4 + 4 against a need of 4) must not slip past the cap.
      const lines = input.lines.filter((l) => l.itemId === req.itemId);
      if (lines.length === 0) continue;
      const qty = lines.reduce((sum, l) => sum + l.qty, 0);
      got ??= await readIssuedReturned(tx, companyId, { jobCardId: jc.id });
      const toIssueQty = balanceOf(req.required, got.get(req.itemId));
      if (roundQty(qty) > toIssueQty) {
        // One line: its qty as sent (unchanged); several: the rounded total.
        const shown = lines.length === 1 ? lines[0]!.qty : roundQty(qty);
        over.push({ itemCode: itemCodes.get(req.itemId) ?? '', toIssueQty, qty: shown });
      }
    }
    return {
      target: {
        jobCardId: jc.id,
        productionOrderId: jc.productionOrderId,
        salesOrderId: null,
        department,
        label: `${ISSUE_AGAINST_LABELS.job_card} ${jc.code}`,
      },
      over,
    };
  }

  if (input.issueAgainst === 'assembly_so') {
    const so = await readSoHead(tx, companyId, input.salesOrderId!);
    if (!so) throw new NotFoundError('Sales Order not found. Pick the Assembly SO again.');
    if (so.status === 'cancelled' || so.status === 'closed') {
      throw new ValidationError(`${so.code} is ${so.status} — it takes no more issues`);
    }
    if (!so.isEquipment || !so.bomId) {
      throw new ValidationError('Issue against an Assembly SO needs an Equipment SO with a BOM');
    }
    const { parts, customerPartIds } = await readCompanyBomParts(tx, companyId, so.bomId, so.units);
    for (const l of input.lines) {
      if (customerPartIds.has(l.itemId)) {
        throw new ValidationError(customerPartRefusal(itemCodes.get(l.itemId) ?? 'This item'));
      }
      if (!parts.has(l.itemId)) {
        throw new ValidationError(
          `${itemCodes.get(l.itemId) ?? 'This item'} is not a BOM part of ${so.code} — issue it as General`,
        );
      }
    }
    const got = await readIssuedReturned(tx, companyId, { salesOrderId: so.id });
    // Every slip line of a part counts — the same part on two lines must not
    // slip past the cap. Grouped in the order the items first appear.
    const byItem = new Map<string, number[]>();
    for (const l of input.lines) {
      const qtys = byItem.get(l.itemId) ?? [];
      qtys.push(l.qty);
      byItem.set(l.itemId, qtys);
    }
    for (const [itemId, qtys] of byItem) {
      const part = parts.get(itemId)!;
      const qty = qtys.reduce((sum, q) => sum + q, 0);
      const toIssueQty = balanceOf(part.required, got.get(itemId));
      if (roundQty(qty) > toIssueQty) {
        // One line: its qty as sent (unchanged); several: the rounded total.
        const shown = qtys.length === 1 ? qtys[0]! : roundQty(qty);
        over.push({ itemCode: itemCodes.get(itemId) ?? '', toIssueQty, qty: shown });
      }
    }
    return {
      target: {
        jobCardId: null,
        productionOrderId: null,
        salesOrderId: so.id,
        department,
        label: `${ISSUE_AGAINST_LABELS.assembly_so} ${so.code}`,
      },
      over,
    };
  }

  if (!department) throw new ValidationError('Enter the Department that uses it');
  return {
    target: {
      jobCardId: null,
      productionOrderId: null,
      salesOrderId: null,
      department,
      label: `${ISSUE_AGAINST_LABELS.general} · ${department}`,
    },
    over,
  };
}

/** Throw unless an more-than-To-Issue issue is confirmed by an approve-tier user. */
export async function enforceOverToIssue(
  user: AuthContext,
  over: OverLine[],
  confirmReason: string | undefined,
): Promise<string | null> {
  if (over.length === 0) return null;
  const reason = confirmReason?.trim() ?? '';
  if (!reason) {
    const what = over
      .map((o) => `${o.itemCode}: Issue Qty ${o.qty}, To Issue ${o.toIssueQty}`)
      .join('; ');
    throw new ConflictError(
      `This issue is more than To Issue (${what}). An approver must confirm it with a reason.`,
      { needsConfirmation: true, over },
    );
  }
  if (!(await hasFormAccess(user, 'issue_create', 'approve'))) {
    throw new AuthorizationError(
      'Issuing more than To Issue needs an approver (Approve on Item Issue). Ask an approver to post this issue.',
    );
  }
  return reason;
}
