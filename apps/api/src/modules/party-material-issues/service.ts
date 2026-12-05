// Party Material Issue service (ADR-079, ADR-103, ADR-203).
//
// Issues client-supplied ("party") material to a Job Card for in-house
// machining. Debits the SEPARATE party stock (party_materials.stock_qty↓,
// issued_qty↑) — never writes own-stock store_transactions.
//
// ADR-203: the material is the Job Card's JWSO line's customer RM
// (job_work_order_lines.party_material_id), never a free choice, and every
// issue records that line (jw_line_id). Two caps, both checked under the JWSO
// line's row lock:
//   per line — the line's register balance (accepted − net issued − good
//              returned to the customer, see ./register.ts)
//   per JC   — net issued to the Job Card ≤ its order qty (1 piece = 1 part)
// Unused pieces go back to the register with Return to store (partial reversal);
// a whole wrong issue is cancelled.

import { type SQL, and, count, eq, ilike, isNotNull, isNull, like, or, sql } from 'drizzle-orm';
import type {
  CancelBlocker,
  CancelEffect,
  CreatePartyMaterialIssueInput,
  ListPartyMaterialIssuesQuery,
  ListPartyMaterialIssuesResponse,
  PartyMaterialIssuable,
  PartyMaterialIssue,
  ReturnPartyMaterialIssueToStoreInput,
} from '@innovic/shared';
import {
  items,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  partyMaterialIssues,
  partyMaterials,
  salesOrderLines,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { createdByNameSql } from '../../lib/created-by-sql';
import { requireFormAccess } from '../../lib/access';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { lockSoRow, readPartsOut } from '../../lib/assembly-parts';
import { assertJwLineOpenForWork, lockJwLine } from '../../lib/jw-line-state';
import { postPartyStockMove } from '../../lib/party-stock-ledger';
import { emitActivityLog } from '../activity-log/service';
import { blockerRefusal } from '../cancel-requests/messages';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { lockLiveJobCardForShare } from '../job-cards/cancel';
import { readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { PARTY_ISSUE_SF_COLUMNS } from './sf-columns';
import { ActivityAction } from '@innovic/shared';
import { softDeleteStamp } from '../../lib/audit-trail';
import { newestFirst } from '../../lib/list-order';
import { jcMaterial, jwLineRegister } from './register';
import { issuedToLogTail, issuedToNameSql, resolvePmiIssuedTo } from './issued-to';

/** ADR-332 — the Issued To display name of a party_material_issues row. */
const PMI_ISSUED_TO_NAME = issuedToNameSql(
  sql.raw('"party_material_issues"."issued_to_user_id"'),
  sql.raw('"party_material_issues"."issued_to_text"'),
);

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

function dateLike(v: unknown): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

export async function nextIssueCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering this series (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'party_material_issues');
  const prefix = 'IN-PMI-';
  const rows = await tx
    .select({ code: partyMaterialIssues.code })
    .from(partyMaterialIssues)
    .where(
      and(
        eq(partyMaterialIssues.companyId, companyId),
        like(partyMaterialIssues.code, `${prefix}%`),
      ),
    );
  let max = 0;
  for (const r of rows) {
    const m = r.code.slice(prefix.length).match(/^(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1]!, 10));
  }
  return `${prefix}${String(max + 1).padStart(5, '0')}`;
}

/** The job card's PRODUCED item, carried separately because
 *  `party_material_issues` stores nothing about it — it is joined per query.
 *  Not to be confused with the party material, which IS on the row: that is the
 *  CLIENT'S SUPPLIED MATERIAL, this is the part we machine out of it. */
interface JcProducedItem {
  jcItemCode: string | null;
  jcItemRevision: string | null;
  jcItemName: string | null;
}

/** What a caller that has not joined the job card's item passes. `job_card_id`
 *  is nullable here anyway, so "unknown" and "no job card" render identically —
 *  nothing. */
const NO_JC_ITEM: JcProducedItem = {
  jcItemCode: null,
  jcItemRevision: null,
  jcItemName: null,
};

/** Owner 2026-11-17: the customer material is shown by its live -RM item
 *  code/name (register row → items). The PM-#### register code is never shown;
 *  the snapshot party_material_code_text is only the legacy fallback. */
interface RmItem {
  rmItemCode: string | null;
  rmItemName: string | null;
}
const NO_RM_ITEM: RmItem = { rmItemCode: null, rmItemName: null };

/** The -RM item code expression for a party_material_issues row (list select,
 *  search and the customerMaterial ▾ filter share it). */
export function issueRmCodeSql() {
  return sql<string | null>`(
    SELECT COALESCE(ri.code, rpm.item_code_text)
      FROM public.party_materials rpm
      LEFT JOIN public.items ri ON ri.id = rpm.item_id
     WHERE rpm.id = ${partyMaterialIssues.partyMaterialId}
  )`;
}

/** ADR-307: the Equipment SO No. of a party_material_issues row (list select
 *  and search share it). */
function issueSoCodeSql() {
  return sql<string | null>`(
    SELECT so.code FROM public.sales_orders so
     WHERE so.id = ${partyMaterialIssues.salesOrderId}
  )`;
}

/** Plain read (no lock) of one register row's -RM item code/name. */
async function rmItemOf(
  tx: DbTransaction,
  companyId: string,
  partyMaterialId: string | null,
): Promise<RmItem> {
  if (!partyMaterialId) return NO_RM_ITEM;
  const rows = (await tx.execute(sql`
    SELECT COALESCE(ri.code, pm.item_code_text) AS "rmItemCode", ri.name AS "rmItemName"
      FROM public.party_materials pm
      LEFT JOIN public.items ri ON ri.id = pm.item_id
     WHERE pm.id = ${partyMaterialId}::uuid AND pm.company_id = ${companyId}::uuid
  `)) as unknown as Array<{ rmItemCode: string | null; rmItemName: string | null }>;
  const r = rows[0];
  return r ? { rmItemCode: r.rmItemCode ?? null, rmItemName: r.rmItemName ?? null } : NO_RM_ITEM;
}

/** Plain read of an SO's code (null when the issue has no SO). */
async function soCodeOf(
  tx: DbTransaction,
  companyId: string,
  soId: string | null,
): Promise<string | null> {
  if (!soId) return null;
  const rows = (await tx.execute(sql`
    SELECT code FROM public.sales_orders
     WHERE id = ${soId}::uuid AND company_id = ${companyId}::uuid
  `)) as unknown as Array<{ code: string }>;
  return rows[0]?.code ?? null;
}

/** ADR-307: pieces of this issue's customer part still on the SO's assembly
 *  bench (issued - returned to store - fitted, lib/assembly-parts readPartsOut).
 *  Read under the SO row lock the caller already holds (lockIssue). */
async function soBenchStillOut(
  tx: DbTransaction,
  companyId: string,
  iss: { salesOrderId: string | null; partyMaterialId: string },
): Promise<number> {
  if (!iss.salesOrderId) return 0;
  const pm = (await tx.execute(sql`
    SELECT item_id AS "itemId" FROM public.party_materials
     WHERE id = ${iss.partyMaterialId}::uuid AND company_id = ${companyId}::uuid
  `)) as unknown as Array<{ itemId: string | null }>;
  const itemId = pm[0]?.itemId;
  if (!itemId) return 0;
  const out = await readPartsOut(tx, companyId, iss.salesOrderId);
  return Math.max(0, out.get(itemId)?.stillOut ?? 0);
}

function rowToIssue(
  row: typeof partyMaterialIssues.$inferSelect,
  jcItem: JcProducedItem = NO_JC_ITEM,
  rm: RmItem = NO_RM_ITEM,
  soCode: string | null = null,
  issuedToName: string | null = null,
): PartyMaterialIssue {
  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    issueDate: dateLike(row.issueDate),
    jobWorkOrderId: row.jobWorkOrderId,
    jwCodeText: row.jwCodeText,
    jobCardId: row.jobCardId,
    jcCodeText: row.jcCodeText,
    // ADR-307: an assembly customer-part issue names its Equipment SO instead.
    salesOrderId: row.salesOrderId ?? null,
    soCode,
    // OUR produced part (what the card makes) — kept next to the job card
    // fields it belongs to, and deliberately above the partyMaterial* fields,
    // which are the CLIENT'S material this issue debits.
    jcItemCode: jcItem.jcItemCode,
    jcItemRevision: jcItem.jcItemRevision,
    jcItemName: jcItem.jcItemName,
    partyMaterialId: row.partyMaterialId,
    partyMaterialCodeText: row.partyMaterialCodeText,
    partyMaterialName: row.partyMaterialName,
    rmItemCode: rm.rmItemCode,
    rmItemName: rm.rmItemName,
    qty: row.qty,
    // ADR-203: the JWSO line drawn on + pieces put back into the register.
    jwLineId: row.jwLineId,
    returnedToStoreQty: row.returnedToStoreQty,
    remarks: row.remarks,
    // ADR-332 (0273) — Purpose / Issued To (Store Issue › Customer RM mode).
    purpose: row.purpose ?? null,
    issuedToUserId: row.issuedToUserId ?? null,
    issuedToText: row.issuedToText ?? null,
    issuedToName: issuedToName ?? row.issuedToText ?? null,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    cancelReason: row.cancelReason ?? null,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
  };
}

/** Lower party_materials.issued_qty by `qty`. Conditional — a counter that
 *  would go negative means the books disagree, so it throws instead of
 *  clamping (ADR-203). */
async function lowerIssuedQty(
  tx: DbTransaction,
  partyMaterialId: string,
  qty: number,
  userId: string,
  code: string,
): Promise<void> {
  const updated = await tx
    .update(partyMaterials)
    .set({
      issuedQty: sql`${partyMaterials.issuedQty} - ${qty}`,
      updatedAt: new Date(),
      updatedBy: userId,
    })
    .where(and(eq(partyMaterials.id, partyMaterialId), sql`${partyMaterials.issuedQty} >= ${qty}`))
    .returning({ id: partyMaterials.id });
  if (updated.length === 0) {
    throw new ConflictError(
      `${code}: the material's Issued total is less than ${qty}, so it cannot be lowered. ` +
        `The customer-material figures disagree — ask an administrator to check this material.`,
    );
  }
}

export async function createPartyMaterialIssue(
  input: CreatePartyMaterialIssueInput,
  user: AuthContext,
): Promise<PartyMaterialIssue> {
  // Issuing client material is a create, so L2 Data Entry qualifies.
  await requireFormAccess(user, 'party_create', 'entry');
  const companyId = requireCompany(user);
  const userId = user.id;

  return withUserContext(user, async (tx) => {
    // 1) JWSO
    const jwRows = await tx
      .select({
        id: jobWorkOrders.id,
        code: jobWorkOrders.code,
        clientId: jobWorkOrders.clientId,
      })
      .from(jobWorkOrders)
      .where(
        and(
          eq(jobWorkOrders.id, input.jobWorkOrderId),
          eq(jobWorkOrders.companyId, companyId),
          isNull(jobWorkOrders.deletedAt),
        ),
      )
      .limit(1);
    const jw = jwRows[0];
    if (!jw) throw new NotFoundError('Selected JWSO was not found. Please select the JWSO again.');

    // 2) Job Card — must be raised from a line of THIS JWSO, and not a recovery
    // card (a rework / replacement card works pieces that already drew their
    // material on the original card).
    const jcRows = await tx
      .select({
        id: jobCards.id,
        code: jobCards.code,
        orderQty: jobCards.orderQty,
        sourceJwLineId: jobCards.sourceJwLineId,
        recoveryKind: jobCards.recoveryKind,
      })
      .from(jobCards)
      .where(
        and(
          eq(jobCards.id, input.jobCardId),
          eq(jobCards.companyId, companyId),
          isNull(jobCards.deletedAt),
        ),
      )
      .limit(1);
    const jc = jcRows[0];
    if (!jc) throw new NotFoundError('Selected JC was not found. Please pick the JC No. again.');
    if (!jc.sourceJwLineId) {
      throw new ValidationError(
        `JC ${jc.code} is not linked to a JWSO line, so customer material cannot be issued.`,
      );
    }
    if (jc.recoveryKind) {
      throw new ValidationError(
        `JC ${jc.code} is a recovery Job Card — customer material is issued to the original ` +
          `Job Card of the line, not to it.`,
      );
    }

    // 3) Lock the JWSO line FIRST — every figure capped below is summed under
    // this lock (CLAUDE.md §20.3). Then: same JWSO, open for work, has its RM.
    const line = await lockJwLine(tx, companyId, jc.sourceJwLineId);
    if (line.jobWorkOrderId !== jw.id) {
      throw new ValidationError(
        `JC ${jc.code} belongs to ${line.jwCode}, not ${jw.code} — it cannot be issued against ${jw.code}.`,
      );
    }
    assertJwLineOpenForWork(line, 'issue customer material');
    const where = `${line.jwCode} Ln ${line.lineNo}`;
    if (!line.partyMaterialId) {
      throw new ValidationError(`${where} has no customer RM — open and save the JWSO first.`);
    }

    // 4) The material IS the line's customer RM.
    const pmRows = await tx
      .select({
        id: partyMaterials.id,
        code: partyMaterials.code,
        // Owner 2026-11-17: the -RM item code/name for messages + the response.
        rmItemCode: sql<string | null>`COALESCE(
          (SELECT ri.code FROM public.items ri WHERE ri.id = ${partyMaterials.itemId}),
          ${partyMaterials.itemCodeText})`,
        rmItemName: sql<
          string | null
        >`(SELECT ri.name FROM public.items ri WHERE ri.id = ${partyMaterials.itemId})`,
        name: partyMaterials.name,
        clientId: partyMaterials.clientId,
      })
      .from(partyMaterials)
      .where(
        and(
          eq(partyMaterials.id, line.partyMaterialId),
          eq(partyMaterials.companyId, companyId),
          isNull(partyMaterials.deletedAt),
        ),
      )
      .limit(1);
    const pm = pmRows[0];
    if (!pm) {
      throw new NotFoundError(
        `The customer RM of ${where} was not found. Open and save the JWSO again.`,
      );
    }
    const pmLabel = pm.rmItemCode ?? pm.code;
    if (input.partyMaterialId && input.partyMaterialId !== pm.id) {
      throw new ValidationError(
        `${where} uses customer material ${pmLabel} — only that material can be issued to ${jc.code}.`,
      );
    }
    if (pm.clientId != null && jw.clientId != null && pm.clientId !== jw.clientId) {
      throw new ValidationError(
        `${pmLabel} belongs to another Customer than ${jw.code}. ` +
          `Customer material can only be issued against its own Customer's order.`,
      );
    }

    // 5) Per-line cap: what is still in the register for THIS line.
    const reg = await jwLineRegister(tx, companyId, line.id);
    if (input.qty > reg.balance) {
      const avail = Math.max(0, reg.balance);
      throw new ValidationError(
        `Qty (${input.qty}) cannot be more than the customer material left for ${where} (${avail}) — ` +
          `Accepted ${reg.accepted}, Issued (net of returns to store) ${reg.netIssued}` +
          (reg.goodReturned > 0 ? `, Returned to customer ${reg.goodReturned}` : '') +
          `. Book a Party GRN and its QC for the rest first.`,
      );
    }

    // 6) Per-JC cap: 1 piece of customer material = 1 finished piece, so the
    // net issued to a Job Card never exceeds what it makes.
    const jcm = await jcMaterial(tx, companyId, jc.id);
    // ADR-235 — share-lock the live card AFTER the JWSO line lock: a Job Card
    // cancel committing meanwhile leaves nothing to issue against.
    await lockLiveJobCardForShare(tx, companyId, jc.id, jc.code);
    const jcOrderQty = Number(jc.orderQty);
    const jcRemaining = jcOrderQty - jcm.netIssued;
    if (input.qty > jcRemaining) {
      throw new ValidationError(
        jcRemaining <= 0
          ? `${jc.code} already has all ${jcOrderQty} pieces of material issued. Nothing more is needed for this JC.`
          : `${jc.code} is making ${jcOrderQty} pieces and ${jcm.netIssued} are already issued, ` +
              `so only ${jcRemaining} more can be issued. Qty entered: ${input.qty}.`,
      );
    }

    // ADR-332 — Purpose / Issued To (optional): a picked person must be an
    // active login of the company, the same rule as Item Issue.
    const issuedTo = await resolvePmiIssuedTo(tx, companyId, input);

    // 7) Insert the issue.
    // ADR-227: the number is the server's — the create input carries none, so
    // there is nothing to check. The old comment claimed a typed number was
    // checked under the series lock; the next line took it verbatim.
    // nextIssueCode takes the lock itself before reading the highest.
    const code = await nextIssueCode(tx, companyId);
    const inserted = await tx
      .insert(partyMaterialIssues)
      .values({
        companyId,
        code,
        issueDate: input.issueDate,
        jobWorkOrderId: jw.id,
        jwCodeText: jw.code,
        jobCardId: jc.id,
        jcCodeText: jc.code,
        jwLineId: line.id,
        partyMaterialId: pm.id,
        partyMaterialCodeText: pm.code,
        partyMaterialName: pm.name,
        qty: input.qty,
        remarks: input.remarks ?? null,
        purpose: issuedTo.purpose,
        issuedToUserId: issuedTo.issuedToUserId,
        issuedToText: issuedTo.issuedToText,
        createdBy: userId,
        updatedBy: userId,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new ValidationError('Could not save Customer Material Issue. Try again.');

    // 8) Draw down the register. The ledger writer owns stock_qty and refuses
    // an 'out' beyond the material's balance; this service keeps issued_qty.
    await postPartyStockMove(tx, {
      companyId,
      partyMaterialId: pm.id,
      jwLineId: line.id,
      movement: 'issue',
      direction: 'out',
      qty: input.qty,
      sourceDocType: 'party_material_issue',
      sourceDocId: row.id,
      remarks: `${code} · issued to ${jc.code}`,
      userId,
      qtyLabel: 'Issue Qty',
    });
    await tx
      .update(partyMaterials)
      .set({
        issuedQty: sql`${partyMaterials.issuedQty} + ${input.qty}`,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(partyMaterials.id, pm.id));

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Issue,
        entity: 'PartyMaterialIssue',
        entityId: row.id,
        refId: code,
        lineRef: `${line.jwCode} Ln ${line.lineNo}`,
        qty: input.qty,
        detail:
          `${code} — issued ${input.qty} of ${pmLabel} to ${jc.code} (${jw.code} Ln ${line.lineNo})` +
          issuedToLogTail(issuedTo),
      },
      companyId,
      user,
    );

    return rowToIssue(
      row,
      NO_JC_ITEM,
      { rmItemCode: pm.rmItemCode ?? null, rmItemName: pm.rmItemName ?? null },
      null,
      issuedTo.issuedToName,
    );
  });
}

/** Lock order for a change to an existing issue: the JWSO line first (the
 *  parent of every cap), then the issue row itself, re-checked live after the
 *  lock so two cancels / returns cannot both pass. */
async function lockIssue(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<typeof partyMaterialIssues.$inferSelect> {
  const pre = (await tx.execute(sql`
    SELECT mi.jw_line_id AS "jwLineId", jc.source_jw_line_id AS "jcLineId",
           mi.sales_order_id AS "soId"
      FROM public.party_material_issues mi
      LEFT JOIN public.job_cards jc ON jc.id = mi.job_card_id
     WHERE mi.id = ${id}::uuid AND mi.company_id = ${companyId}::uuid AND mi.deleted_at IS NULL
  `)) as unknown as Array<{
    jwLineId: string | null;
    jcLineId: string | null;
    soId: string | null;
  }>;
  const p = pre[0];
  if (!p) throw new NotFoundError('Customer Material Issue not found. Refresh the page.');
  // ADR-307: an assembly customer-part issue - the SO row first (the parent of
  // Still Out; fitting and the Issue Customer Part cap take it too).
  if (p.soId) await lockSoRow(tx, companyId, p.soId);
  const lineId = p.jwLineId ?? p.jcLineId;
  if (lineId) await lockJwLine(tx, companyId, lineId);

  await tx.execute(sql`
    SELECT 1 FROM public.party_material_issues WHERE id = ${id}::uuid FOR UPDATE
  `);
  const rows = await tx
    .select()
    .from(partyMaterialIssues)
    .where(and(eq(partyMaterialIssues.id, id), eq(partyMaterialIssues.companyId, companyId)))
    .limit(1);
  const iss = rows[0];
  if (!iss) throw new NotFoundError('Customer Material Issue not found. Refresh the page.');
  if (iss.deletedAt) {
    throw new ConflictError(
      `${iss.code} has just been cancelled by someone else. Refresh the page.`,
    );
  }
  // Legacy rows written before 0193's backfill reached them: fall back to the
  // Job Card's line so the reversal still lands on the right line.
  return { ...iss, jwLineId: iss.jwLineId ?? lineId ?? null };
}

// ─── Cancel (ADR-103 / ADR-203; ADR-235: only via an approved Cancel Request) ─
//
// Reverses a whole Party Material Issue: the qty goes back into the customer
// material register, issued_qty comes down, and the row is soft-deleted AND
// stamped cancel_reason / cancelled_at / cancelled_by (0218) — the register
// shows it as Cancelled. GUARD (partyMaterialIssueCancelBlockers): material
// already worked cannot be un-issued ("used" is the first operation's good +
// rejected pieces plus pieces sent to an OSP vendor, ADR-183/208 — the Job
// Card's net issued after the cancel must still cover it); an issue that
// already had pieces returned to store is refused — return the rest to store
// instead, so the history stays one story.

/** Read the issue — cancelled ones included (a cancel stamps deleted_at).
 *  `forUpdate` takes the same lock order as lockIssue (JWSO line first, then
 *  the issue row) so a Cancel Request and a Return to store queue instead of
 *  crossing. null = not in this company. */
export async function lockPartyMaterialIssueForCancel(
  tx: DbTransaction,
  companyId: string,
  id: string,
  forUpdate: boolean,
): Promise<typeof partyMaterialIssues.$inferSelect | null> {
  if (forUpdate) {
    const pre = (await tx.execute(sql`
      SELECT COALESCE(mi.jw_line_id, jc.source_jw_line_id) AS "lineId",
             mi.sales_order_id AS "soId"
        FROM public.party_material_issues mi
        LEFT JOIN public.job_cards jc ON jc.id = mi.job_card_id
       WHERE mi.id = ${id}::uuid AND mi.company_id = ${companyId}::uuid
    `)) as unknown as Array<{ lineId: string | null; soId: string | null }>;
    if (!pre[0]) return null;
    // ADR-307: SO row first, same order as lockIssue (plain lock - a reject /
    // withdraw must not fail on a closed or trashed SO).
    if (pre[0].soId) {
      await tx.execute(sql`
        SELECT 1 FROM public.sales_orders WHERE id = ${pre[0].soId}::uuid FOR NO KEY UPDATE
      `);
    }
    const lineId = pre[0].lineId;
    // Plain row lock (not lockJwLine): a reject / withdraw on an old issue must
    // not fail because its JWSO line is gone.
    if (lineId) {
      await tx.execute(sql`
        SELECT 1 FROM public.job_work_order_lines WHERE id = ${lineId}::uuid FOR UPDATE
      `);
    }
    await tx.execute(sql`
      SELECT 1 FROM public.party_material_issues WHERE id = ${id}::uuid FOR UPDATE
    `);
  }
  const rows = await tx
    .select()
    .from(partyMaterialIssues)
    .where(and(eq(partyMaterialIssues.id, id), eq(partyMaterialIssues.companyId, companyId)))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * THE Party Material Issue cancel refusal rule (one place — the worker, under
 * its locks, and the Cancel preview both call it).
 */
export async function partyMaterialIssueCancelBlockers(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<CancelBlocker[]> {
  const iss = await lockPartyMaterialIssueForCancel(tx, companyId, id, false);
  if (!iss || iss.deletedAt) return [];
  const out: CancelBlocker[] = [];
  if (iss.returnedToStoreQty > 0) {
    out.push({
      docLabel: 'Customer Material Issue',
      docNo: iss.code,
      href: null,
      reason:
        `${iss.returnedToStoreQty} piece(s) of it were already returned to store — ` +
        `use Return to store for the rest instead`,
    });
  }
  if (iss.salesOrderId) {
    // ADR-307: pieces already fitted into the assembly cannot be un-issued.
    const remaining = iss.qty - iss.returnedToStoreQty;
    const stillOut = await soBenchStillOut(tx, companyId, iss);
    if (remaining > stillOut) {
      const rm = await rmItemOf(tx, companyId, iss.partyMaterialId);
      out.push({
        docLabel: 'Sales Order',
        docNo: (await soCodeOf(tx, companyId, iss.salesOrderId)) ?? 'Sales Order',
        href: null,
        reason:
          `${rm.rmItemCode ?? iss.partyMaterialCodeText ?? 'Customer part'}: only ${stillOut} still on ` +
          `the assembly bench — the rest is fitted; return the unfitted pieces to store instead`,
      });
    }
  }
  if (iss.jobCardId) {
    const jcm = await jcMaterial(tx, companyId, iss.jobCardId);
    const netAfter = jcm.netIssued - (iss.qty - iss.returnedToStoreQty);
    if (netAfter < jcm.used) {
      out.push({
        docLabel: 'Job Card',
        docNo: iss.jcCodeText ?? 'Job Card',
        href: `/job-cards/${iss.jobCardId}`,
        reason:
          `${jcm.used} piece(s) already used (good + deviated on the first operation, plus any ` +
          `sent out to an OSP vendor) against ${jcm.netIssued} issued — cancelling would leave ` +
          `it short by ${jcm.used - netAfter}; return the unused pieces to store instead`,
      });
    }
  }
  return out;
}

/** What the cancel will do — the Cancel preview's lines. */
export async function partyMaterialIssueCancelEffects(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<CancelEffect[]> {
  const iss = await lockPartyMaterialIssueForCancel(tx, companyId, id, false);
  if (!iss || iss.deletedAt) return [];
  const rm = await rmItemOf(tx, companyId, iss.partyMaterialId);
  const material = rm.rmItemCode ?? iss.partyMaterialCodeText ?? 'customer material';
  const out: CancelEffect[] = [
    {
      kind: 'stock',
      text: `${material} ${iss.qty} comes back into the customer material register`,
      qty: iss.qty,
    },
  ];
  if (iss.jobCardId) {
    out.push({
      kind: 'reopen',
      text: `${iss.jcCodeText ?? 'The Job Card'} — ${iss.qty} pcs can be issued to it again`,
      qty: iss.qty,
    });
  }
  return out;
}

/**
 * The ONE Party Material Issue cancel writer, run only by an approved Cancel
 * Request (ADR-235). In-tx body, no rights check — the Cancel Request checks
 * the ticks.
 */
export async function cancelPartyMaterialIssueTx(
  tx: DbTransaction,
  companyId: string,
  id: string,
  reason: string,
  user: AuthContext,
): Promise<{ code: string; reversedQty: number }> {
  const trimmed = (reason ?? '').trim();
  if (!trimmed) throw new ValidationError('Reason is required to cancel a Party Material Issue.');

  const iss = await lockIssue(tx, companyId, id);
  // The first-op row lock (op-entry takes it too), then the refusal rule —
  // before anything moves.
  if (iss.jobCardId) await jcMaterial(tx, companyId, iss.jobCardId, { lockFirstOp: true });
  const blockers = await partyMaterialIssueCancelBlockers(tx, companyId, id);
  if (blockers.length > 0) {
    throw new ConflictError(blockerRefusal(iss.code, blockers), { blockers });
  }
  // Owner 2026-11-17: messages name the -RM item code (plain read, no lock).
  const rmLabel =
    (await rmItemOf(tx, companyId, iss.partyMaterialId)).rmItemCode ?? iss.partyMaterialCodeText;

  // The ledger writer puts the qty back into the register (a 'reversal'/'in'
  // row on the same JWSO line) and raises stock_qty; issued_qty comes down.
  await postPartyStockMove(tx, {
    companyId,
    partyMaterialId: iss.partyMaterialId,
    jwLineId: iss.jwLineId,
    salesOrderId: iss.salesOrderId ?? null,
    movement: 'reversal',
    direction: 'in',
    qty: iss.qty,
    sourceDocType: 'party_material_issue',
    sourceDocId: id,
    remarks: `${iss.code} cancelled: ${trimmed}`,
    userId: user.id,
    qtyLabel: 'Reversal Qty',
  });
  await lowerIssuedQty(tx, iss.partyMaterialId, iss.qty, user.id, rmLabel ?? iss.code);

  // deleted_at keeps every live reader skipping it; cancelled_at is the same
  // instant (ADR-235, 0218).
  const stamp = softDeleteStamp(user);
  const cancelled = await tx
    .update(partyMaterialIssues)
    .set({
      ...stamp,
      cancelReason: trimmed,
      cancelledAt: stamp.deletedAt,
      cancelledBy: user.id,
      updatedAt: stamp.deletedAt,
      updatedBy: user.id,
    })
    .where(and(eq(partyMaterialIssues.id, id), isNull(partyMaterialIssues.deletedAt)))
    .returning({ id: partyMaterialIssues.id });
  if (cancelled.length === 0) {
    throw new ConflictError(
      `${iss.code} has just been cancelled by someone else. Refresh the page.`,
    );
  }

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Cancel,
      entity: 'PartyMaterialIssue',
      entityId: iss.id,
      refId: iss.code,
      qty: iss.qty,
      reason: trimmed,
      detail:
        `${iss.code} cancelled — returned ${iss.qty} of ` +
        `${rmLabel ?? 'material'} to party stock`,
    },
    companyId,
    user,
  );

  return { code: iss.code, reversedQty: iss.qty };
}

// ADR-203 — Return to store: put UNUSED pieces of an issue back from the Job
// Card into the customer-material register (a partial reversal; the issue
// stays). Capped twice:
//   · this issue — qty ≤ issue qty − already returned to store
//   · the Job Card — qty ≤ net issued to the JC − used on its first operation,
//     so pieces the JC has already worked can never come back.
export async function returnPartyMaterialIssueToStore(
  id: string,
  input: ReturnPartyMaterialIssueToStoreInput,
  user: AuthContext,
): Promise<PartyMaterialIssue> {
  await requireFormAccess(user, 'party_create', 'entry');
  const companyId = requireCompany(user);
  const reason = input.reason.trim();
  if (!reason) throw new ValidationError('Reason is required to return material to store.');

  return withUserContext(user, async (tx) => {
    const iss = await lockIssue(tx, companyId, id);
    // Owner 2026-11-17: the -RM item code for messages + the response (plain read).
    const rm = await rmItemOf(tx, companyId, iss.partyMaterialId);
    const rmLabel = rm.rmItemCode ?? iss.partyMaterialCodeText;
    // ADR-235 — a return changes what a cancel would reverse; not while one waits.
    await assertNoPendingCancel(tx, 'party_material_issue', iss.id);

    const left = iss.qty - iss.returnedToStoreQty;
    if (input.qty > left) {
      throw new ValidationError(
        left <= 0
          ? `All ${iss.qty} piece(s) of ${iss.code} are already returned to store.`
          : `Return Qty (${input.qty}) cannot be more than what is left on ${iss.code} (${left}) — ` +
              `Issued ${iss.qty}, already returned to store ${iss.returnedToStoreQty}.`,
      );
    }
    // ADR-307: an assembly customer-part issue - only pieces still on the
    // bench (not fitted) can go back. SO row already locked by lockIssue.
    const soCode = await soCodeOf(tx, companyId, iss.salesOrderId);
    const fromWhere = soCode ? `${soCode} assembly` : (iss.jcCodeText ?? 'JC');
    if (iss.salesOrderId) {
      const stillOut = await soBenchStillOut(tx, companyId, iss);
      if (input.qty > stillOut) {
        throw new ValidationError(
          `${rmLabel ?? iss.code}: only ${stillOut} still on the assembly bench — the rest is fitted.`,
        );
      }
    }
    if (iss.jobCardId) {
      const jcm = await jcMaterial(tx, companyId, iss.jobCardId, { lockFirstOp: true });
      const onJc = jcm.netIssued - jcm.used;
      if (input.qty > onJc) {
        throw new ValidationError(
          `Return Qty (${input.qty}) cannot be more than the unused material still on ` +
            `${iss.jcCodeText ?? 'the JC'} (${Math.max(0, onJc)}) — issued ${jcm.netIssued} (net of returns), ` +
            `already used ${jcm.used} (good + deviated on the first operation, plus any pieces ` +
            `sent out to an OSP vendor — those are with the vendor, not on the shelf).`,
        );
      }
    }

    await postPartyStockMove(tx, {
      companyId,
      partyMaterialId: iss.partyMaterialId,
      jwLineId: iss.jwLineId,
      salesOrderId: iss.salesOrderId ?? null,
      movement: 'reversal',
      direction: 'in',
      qty: input.qty,
      sourceDocType: 'party_material_issue_return',
      sourceDocId: iss.id,
      remarks: `${iss.code} · returned to store from ${fromWhere}: ${reason}`,
      userId: user.id,
      qtyLabel: 'Return Qty',
    });

    // Conditional: the CHECK (returned ≤ qty) also guards it, but a 0-row
    // answer here names the problem in plain words.
    const updated = await tx
      .update(partyMaterialIssues)
      .set({
        returnedToStoreQty: sql`${partyMaterialIssues.returnedToStoreQty} + ${input.qty}`,
        updatedAt: new Date(),
        updatedBy: user.id,
      })
      .where(
        and(
          eq(partyMaterialIssues.id, iss.id),
          isNull(partyMaterialIssues.deletedAt),
          sql`${partyMaterialIssues.returnedToStoreQty} + ${input.qty} <= ${partyMaterialIssues.qty}`,
        ),
      )
      .returning();
    const row = updated[0];
    if (!row) {
      throw new ConflictError(
        `${iss.code} was changed by someone else just now. Refresh the page.`,
      );
    }
    await lowerIssuedQty(tx, iss.partyMaterialId, input.qty, user.id, rmLabel ?? iss.code);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Return,
        entity: 'PartyMaterialIssue',
        entityId: iss.id,
        refId: iss.code,
        qty: input.qty,
        reason,
        changes: [
          {
            field: 'returnedToStoreQty',
            label: 'Returned to store',
            before: iss.returnedToStoreQty,
            after: row.returnedToStoreQty,
          },
        ],
        detail:
          `${iss.code} — ${input.qty} of ${rmLabel ?? 'material'} returned to store ` +
          `from ${fromWhere}`,
      },
      companyId,
      user,
    );

    const nameRows = (await tx.execute(sql`
      SELECT ${PMI_ISSUED_TO_NAME} AS "name"
        FROM public.party_material_issues WHERE id = ${row.id}::uuid
    `)) as unknown as Array<{ name: string | null }>;
    return rowToIssue(row, NO_JC_ITEM, rm, soCode, nameRows[0]?.name ?? null);
  });
}

/** Escape the ILIKE metacharacters in a user's search term. Without this a user
 *  typing "%" in the Party Material Issue search box gets a wildcard pattern
 *  instead of a literal search — i.e. the search box becomes a "show everything"
 *  button. Postgres's DEFAULT LIKE/ILIKE escape character is backslash, so no
 *  explicit ESCAPE clause is needed here (and drizzle's `ilike()` builder, which
 *  this list is written with, cannot emit one) — verified against the live
 *  database.
 *  Deliberately a local copy of the clients / sales-orders helper rather than an
 *  export across modules: it is three lines, and each list must be free to
 *  change its own search behaviour without dragging the others with it. */
function escapeLikeTerm(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function listPartyMaterialIssues(
  input: ListPartyMaterialIssuesQuery,
  user: AuthContext,
): Promise<ListPartyMaterialIssuesResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // ADR-235: live issues, plus — when the register asks — the Cancelled ones.
    const scope = input.includeCancelled
      ? or(isNull(partyMaterialIssues.deletedAt), isNotNull(partyMaterialIssues.cancelledAt))
      : isNull(partyMaterialIssues.deletedAt);
    const conditions: SQL[] = [eq(partyMaterialIssues.companyId, companyId)];
    if (scope) conditions.push(scope);
    if (input.search) {
      // Search covers every column the Party Material Issue register
      // (apps/web/src/modules/party-material-issues/components/
      // party-material-issue-view.tsx) shows: Issue No., Date, JWSO, Job Card,
      // the Item Made cell (the job card's produced part — code and name), the
      // Material cell (the CLIENT'S supplied material — code and name, both
      // halves) and Remarks. Note that Item Made and Material are two DIFFERENT
      // items and both are searched; a term matching either brings the row back.
      // The produced item's DRAWING REVISION is deliberately not searched — it
      // is a single character like 'A', so it would match almost every row.
      // Deliberately NOT searched:
      //  - Qty, and the live party stock qty — numbers, so "5" would hit nearly
      //    every issue.
      //  - money: this register prints none, and party material is the
      //    client's, so it carries no rate here; a searchable amount would let
      //    a user without price rights confirm a value by typing it.
      const term = `%${escapeLikeTerm(input.search)}%`;
      const s = or(
        ilike(partyMaterialIssues.code, term),
        // `issue_date` is a DATE column; cast so ILIKE has text to match, and
        // so the pattern matches exactly the YYYY-MM-DD the screen prints.
        sql`${partyMaterialIssues.issueDate}::text ILIKE ${term}`,
        ilike(partyMaterialIssues.jwCodeText, term),
        ilike(partyMaterialIssues.jcCodeText, term),
        // The job card's PRODUCED item — the new "Item Made" column. Reached
        // through the job-card LEFT JOIN, which BOTH queries below carry so
        // this one predicate stays valid for the page and for the count.
        ilike(items.code, term),
        ilike(items.name, term),
        ilike(partyMaterialIssues.partyMaterialCodeText, term),
        // Owner 2026-11-17: the live -RM item code the register now shows.
        sql`${issueRmCodeSql()} ILIKE ${term}`,
        // ADR-307: the Equipment SO No. of an assembly customer-part issue.
        sql`${issueSoCodeSql()} ILIKE ${term}`,
        ilike(partyMaterialIssues.partyMaterialName, term),
        ilike(partyMaterialIssues.remarks, term),
      );
      if (s) conditions.push(s);
    }
    // Sort & Filter (ADR-200) — list AND count.
    const sf = readSf(input.sf);
    conditions.push(sql`TRUE ${sfWhere(PARTY_ISSUE_SF_COLUMNS, sf)}`);
    const where = and(...conditions);

    // ONE predicate, used by both the page query and the count — a total that
    // ignored the search would break the pager the moment anyone typed.
    const [rows, totals] = await Promise.all([
      tx
        .select({
          issue: partyMaterialIssues,
          materialStockQty: partyMaterials.stockQty,
          // Owner 2026-11-17: the customer material's live -RM item code/name.
          rmItemCode: sql<string | null>`COALESCE(
            (SELECT ri.code FROM public.items ri WHERE ri.id = ${partyMaterials.itemId}),
            ${partyMaterials.itemCodeText})`,
          rmItemName: sql<
            string | null
          >`(SELECT ri.name FROM public.items ri WHERE ri.id = ${partyMaterials.itemId})`,
          // WHAT THE JOB CARD MAKES. The register printed a job-card number and
          // no produced part, and a JC number says WHICH JOB, not WHICH PART.
          // These are NOT the party material columns already on the row: those
          // are the CLIENT'S SUPPLIED MATERIAL this issue debits, these are the
          // component machined out of it.
          jcItemCode: items.code,
          jcItemName: items.name,
          // The CUSTOMER'S drawing revision for that part, read live off the SO
          // line the card was raised against — or, for a JWSO-sourced card, off
          // the job-work line (ADR-177: a card has one source or the other,
          // never both, so the SO value wins wherever it exists). Never
          // items.revision, which is about the item master and would misname
          // the drawing.
          jcItemRevision: sql<
            string | null
          >`COALESCE(${salesOrderLines.revision}::text, ${jobWorkOrderLines.revision}::text)`,
          // ADR-307: the Equipment SO No. of an assembly customer-part issue.
          soCode: issueSoCodeSql(),
          // ADR-261 rev — Created By: who entered this issue (its created_at is Created On).
          createdByName: createdByNameSql(partyMaterialIssues.createdBy),
          // ADR-332 — Issued To display name (person, else typed text).
          issuedToName: PMI_ISSUED_TO_NAME,
        })
        .from(partyMaterialIssues)
        .leftJoin(partyMaterials, eq(partyMaterials.id, partyMaterialIssues.partyMaterialId))
        // LEFT JOIN the whole way down: `party_material_issues.job_card_id` is
        // nullable, the card's SO line may be absent on a JW-sourced card, and
        // an issue must never drop out of its own register because the produced
        // item could not be resolved.
        .leftJoin(jobCards, eq(jobCards.id, partyMaterialIssues.jobCardId))
        .leftJoin(items, eq(items.id, jobCards.itemId))
        .leftJoin(salesOrderLines, eq(salesOrderLines.id, jobCards.sourceSoLineId))
        .leftJoin(
          jobWorkOrderLines,
          and(
            eq(jobWorkOrderLines.id, jobCards.sourceJwLineId),
            isNull(jobWorkOrderLines.deletedAt),
          ),
        )
        .where(where)
        // id last: a unique tie-breaker so paging never skips or repeats a row.
        .orderBy(sfOrderBy(PARTY_ISSUE_SF_COLUMNS, sf, newestFirst('party_material_issues')))
        .limit(input.limit)
        .offset(input.offset),
      // The count carries the same job-card/item LEFT JOINs as the page query
      // because the search predicate can now reference `items`. Both joins are
      // on a primary key, so at most one row matches and the total cannot be
      // inflated by joining.
      tx
        .select({ value: count() })
        .from(partyMaterialIssues)
        .leftJoin(jobCards, eq(jobCards.id, partyMaterialIssues.jobCardId))
        .leftJoin(items, eq(items.id, jobCards.itemId))
        // The SO / JW line joins too: the Item Code ▾ filter reads the drawing
        // revision off them. Each is on a primary key — no row inflation.
        .leftJoin(salesOrderLines, eq(salesOrderLines.id, jobCards.sourceSoLineId))
        .leftJoin(
          jobWorkOrderLines,
          and(
            eq(jobWorkOrderLines.id, jobCards.sourceJwLineId),
            isNull(jobWorkOrderLines.deletedAt),
          ),
        )
        .where(where),
    ]);

    return {
      items: rows.map((r) => ({
        ...rowToIssue(
          r.issue,
          {
            jcItemCode: r.jcItemCode ?? null,
            jcItemRevision: r.jcItemRevision ?? null,
            jcItemName: r.jcItemName ?? null,
          },
          { rmItemCode: r.rmItemCode ?? null, rmItemName: r.rmItemName ?? null },
          r.soCode ?? null,
          r.issuedToName ?? null,
        ),
        materialStockQty: r.materialStockQty ?? null,
        createdByName: r.createdByName ?? null,
      })),
      total: totals[0]?.value ?? 0,
    };
  });
}

/** ADR-203: what can be issued to a Job Card right now — the smaller of its
 *  JWSO line's register balance and what the JC still needs (1 RM piece per
 *  part). The Issue form shows this instead of the material's whole stock,
 *  which can belong to other lines of the same RM. Read-only; the create path
 *  re-checks both caps under lock. */
export async function getIssuableForJobCard(
  jobCardId: string,
  user: AuthContext,
): Promise<PartyMaterialIssuable> {
  await requireFormAccess(user, 'party_create', 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // ADR-332 — also the line's customer RM (live -RM item, PM-#### never
    // shown) and its customer-store balance, so the Store Issue screen's
    // Customer RM mode needs no second request.
    const rows = (await tx.execute(sql`
      SELECT jc.code, jc.source_jw_line_id AS "jwLineId", jc.order_qty::int AS "orderQty",
             jc.recovery_kind AS "recoveryKind",
             l.line_no AS "lineNo", l.status::text AS "lineStatus",
             l.short_closed_at AS "shortClosedAt", l.party_material_id AS "partyMaterialId",
             jw.id AS "jobWorkOrderId", jw.code AS "jwCode", jw.status::text AS "jwStatus",
             COALESCE(ri.code, pm.item_code_text) AS "rmItemCode", ri.name AS "rmItemName",
             COALESCE(ri.uom::text, pm.uom::text) AS "uom",
             COALESCE(pm.stock_qty, 0)::int AS "partyStockQty"
        FROM public.job_cards jc
        LEFT JOIN public.job_work_order_lines l ON l.id = jc.source_jw_line_id AND l.deleted_at IS NULL
        LEFT JOIN public.job_work_orders jw ON jw.id = l.job_work_order_id AND jw.deleted_at IS NULL
        LEFT JOIN public.party_materials pm
          ON pm.id = l.party_material_id AND pm.company_id = jc.company_id AND pm.deleted_at IS NULL
        LEFT JOIN public.items ri ON ri.id = pm.item_id
       WHERE jc.id = ${jobCardId}::uuid AND jc.company_id = ${companyId}::uuid AND jc.deleted_at IS NULL
    `)) as unknown as Array<{
      code: string;
      jwLineId: string | null;
      orderQty: number;
      recoveryKind: string | null;
      lineNo: number | null;
      lineStatus: string | null;
      shortClosedAt: unknown;
      partyMaterialId: string | null;
      jobWorkOrderId: string | null;
      jwCode: string | null;
      jwStatus: string | null;
      rmItemCode: string | null;
      rmItemName: string | null;
      uom: string | null;
      partyStockQty: number;
    }>;
    const jc = rows[0];
    if (!jc) throw new NotFoundError('Job Card not found.');
    // JC Order Qty and what is already issued to the card (net of returns to
    // store) — the same reader the create path caps with.
    const orderQty = Number(jc.orderQty);
    const netIssuedQty = (await jcMaterial(tx, companyId, jobCardId)).netIssued;
    const head = {
      jwLineId: jc.jwLineId,
      jobWorkOrderId: jc.jobWorkOrderId ?? null,
      jwCode: jc.jwCode ?? null,
      jwLineNo: jc.lineNo ?? null,
      partyMaterialId: jc.partyMaterialId ?? null,
      rmItemCode: jc.partyMaterialId ? (jc.rmItemCode ?? null) : null,
      rmItemName: jc.partyMaterialId ? (jc.rmItemName ?? null) : null,
      uom: jc.partyMaterialId ? (jc.uom ?? null) : null,
      partyStockQty: jc.partyMaterialId ? Number(jc.partyStockQty ?? 0) : 0,
      orderQty,
      netIssuedQty,
    };
    const blocked = (reason: string): PartyMaterialIssuable => ({
      ...head,
      lineBalance: 0,
      jcRemaining: 0,
      issuable: 0,
      blockedReason: reason,
    });
    // Same refusals as createPartyMaterialIssue, so the form never shows a
    // figure the save would reject.
    if (!jc.jwLineId || jc.lineNo == null)
      return blocked(`${jc.code} is not raised on a JWSO line.`);
    if (jc.recoveryKind)
      return blocked(
        `${jc.code} is a rework / replacement Job Card — issue to the original Job Card.`,
      );
    const where = `${jc.jwCode} Ln ${jc.lineNo}`;
    if (jc.jwStatus === 'cancelled') return blocked(`${jc.jwCode} is cancelled.`);
    if (jc.shortClosedAt) return blocked(`${where} is short-closed.`);
    if (jc.lineStatus !== 'open') return blocked(`${where} is ${jc.lineStatus}.`);
    if (!jc.partyMaterialId)
      return blocked(`${where} has no customer RM — open and save the JWSO first.`);
    const reg = await jwLineRegister(tx, companyId, jc.jwLineId);
    const lineBalance = Math.max(0, reg.balance);
    const jcRemaining = Math.max(0, orderQty - netIssuedQty);
    return {
      ...head,
      lineBalance,
      jcRemaining,
      issuable: Math.min(lineBalance, jcRemaining),
      blockedReason: null,
    };
  });
}
