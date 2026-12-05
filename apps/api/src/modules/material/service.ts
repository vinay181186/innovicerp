// Material view — ADR-193 phase 3b (spec §11 "Read model").
//
//   GET /material/job-cards/:id       → JcMaterial
//   GET /material/sales-orders/:id    → SoMaterial
//
// Reserve / Release of assembly parts (phase 3c) live in reserve.ts; Reserved /
// Fitted / Still Out come from lib/assembly-parts.ts.
// Derived on every read from lib/material-requirement.ts — the same numbers
// the Item Issue guard caps against. Reversed slips never count.

import { sql } from 'drizzle-orm';
import type { JcMaterial, JcMaterialLine, SoMaterial, SoMaterialLine } from '@innovic/shared';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { requireAnyFormAccess, STORE_VIEW_FORMS } from '../../lib/access';
import { AuthorizationError, NotFoundError } from '../../lib/errors';
import {
  balanceOf,
  type BomPart,
  jcRequirements,
  readBookedForOthers,
  readIssuedReturned,
  readItemInfo,
  readJcHead,
  readSlipsFor,
  readSoHead,
} from '../../lib/material-requirement';
import { readOwnAssemblyReserved, readPartsOut } from '../../lib/assembly-parts';
import { roundQty } from '../../lib/stock-ledger';
import { readStockPositions } from '../../lib/stock-reservation';
import { readCompanyBomParts } from '../store-issues/guard';
import { readJcCustomerMaterial } from '../party-material-issues/register';

const MATERIAL_VIEW_FORMS = [
  ...STORE_VIEW_FORMS,
  ['jc_create', 'view'],
  ['so_create', 'view'],
] as const;

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

/** ADR-292 — the card's Drawing Rev, so the issue line can pre-select it. */
async function readJcRevId(
  tx: DbTransaction,
  companyId: string,
  jobCardId: string,
): Promise<string | null> {
  const rev = (await tx.execute(sql`
    SELECT item_revision_id AS "revId" FROM public.job_cards
     WHERE id = ${jobCardId}::uuid AND company_id = ${companyId}::uuid`)) as unknown as Array<{
    revId: string | null;
  }>;
  return rev[0]?.revId ?? null;
}

export async function getJcMaterial(jobCardId: string, user: AuthContext): Promise<JcMaterial> {
  await requireAnyFormAccess(user, MATERIAL_VIEW_FORMS);
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const jc = await readJcHead(tx, companyId, jobCardId);
    if (!jc) throw new NotFoundError('Job Card not found.');
    // ADR-332 — a Job-Work card's material is the customer's -RM (Customer
    // Material Issues); own-stock issue is refused, so no own-stock lines.
    if (jc.sourceJwLineId) {
      return {
        customerMaterial: await readJcCustomerMaterial(tx, companyId, {
          ...jc,
          sourceJwLineId: jc.sourceJwLineId,
        }),
        jobCardId: jc.id,
        jcCode: jc.code,
        itemRevisionId: await readJcRevId(tx, companyId, jc.id),
        orderQty: jc.orderQty,
        planned: false,
        lines: [],
        // Own-stock slips raised on the card before ADR-332 stay listed.
        issues: await readSlipsFor(tx, companyId, { jobCardId: jc.id }),
      };
    }
    // ADR-225 — RM line plus a Multi-Level Plan sub-assembly's child parts;
    // the same list the Item Issue guard caps against.
    const reqs = await jcRequirements(tx, companyId, jc);
    const got = await readIssuedReturned(tx, companyId, { jobCardId: jc.id });

    const itemIds = [...new Set([...reqs.map((r) => r.itemId), ...got.keys()])];
    // Sequential on purpose — one transaction, one connection.
    const info = await readItemInfo(tx, companyId, itemIds);
    const pos = await readStockPositions(tx, companyId, itemIds);

    const lineFor = (itemId: string, required: number | null): JcMaterialLine => {
      const g = got.get(itemId);
      const it = info.get(itemId);
      return {
        itemId,
        itemCode: it?.code ?? '',
        itemName: it?.name ?? null,
        uom: it?.uom ?? null,
        requiredQty: required,
        issuedQty: g?.issued ?? 0,
        returnedQty: g?.returned ?? 0,
        toIssueQty: required == null ? null : balanceOf(required, g),
        availableQty: roundQty(pos.get(itemId)?.availableQty ?? 0),
      };
    };

    const lines: JcMaterialLine[] = [];
    for (const r of reqs) lines.push(lineFor(r.itemId, r.required));
    const required = new Set(reqs.map((r) => r.itemId));
    const others = [...got.keys()]
      .filter((id) => !required.has(id))
      .map((id) => lineFor(id, null))
      .sort((a, b) => a.itemCode.localeCompare(b.itemCode));
    lines.push(...others);

    return {
      customerMaterial: null,
      jobCardId: jc.id,
      jcCode: jc.code,
      itemRevisionId: await readJcRevId(tx, companyId, jc.id),
      orderQty: jc.orderQty,
      planned: reqs.length > 0,
      lines,
      issues: await readSlipsFor(tx, companyId, { jobCardId: jc.id }),
    };
  });
}

export async function getSoMaterial(salesOrderId: string, user: AuthContext): Promise<SoMaterial> {
  await requireAnyFormAccess(user, MATERIAL_VIEW_FORMS);
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const so = await readSoHead(tx, companyId, salesOrderId);
    if (!so) throw new NotFoundError('Sales Order not found.');
    const issues = await readSlipsFor(tx, companyId, { salesOrderId: so.id });
    const base = {
      salesOrderId: so.id,
      soCode: so.code,
      soInternalNo: so.internalSoNo,
      units: so.units,
      issues,
    };
    // No (longer a) BOM: nothing is required, but parts still out on its
    // slips stay listed as "not in BOM" so the store can take them back.
    const hasBom = so.isEquipment && so.bomId != null;
    // ADR-307: customer (party_supplied) parts are left out — they come from
    // the customer store (Issue Customer RM on the Assembly Tracker).
    const parts = hasBom
      ? (await readCompanyBomParts(tx, companyId, so.bomId!, so.units)).parts
      : new Map<string, BomPart>();
    const got = await readIssuedReturned(tx, companyId, { salesOrderId: so.id });
    const partsOut = await readPartsOut(tx, companyId, so.id);
    const ownReserved = await readOwnAssemblyReserved(tx, companyId, so.id);
    // Parts out or still reserved but no longer in the BOM stay listed, so the
    // store can take them back and the planner can release them.
    const notInBom = [...new Set([...got.keys(), ...ownReserved.keys()])].filter(
      (id) => !parts.has(id),
    );
    const itemIds = [...parts.keys(), ...notInBom];
    const info = await readItemInfo(tx, companyId, itemIds);
    const pos = await readStockPositions(tx, companyId, itemIds);
    const others = await readBookedForOthers(tx, companyId, itemIds, so.id);

    const lineFor = (itemId: string, part: BomPart | null): SoMaterialLine => {
      const g = got.get(itemId);
      const it = info.get(itemId);
      const issued = g?.issued ?? 0;
      const returned = g?.returned ?? 0;
      // ADR-193 3c — Fitted by assembly Complete; Reserved = this SO's own
      // assembly reservation still held.
      const fitted = partsOut.get(itemId)?.fitted ?? 0;
      const reserved = ownReserved.get(itemId) ?? 0;
      return {
        itemId,
        itemCode: it?.code ?? '',
        itemName: it?.name ?? null,
        uom: it?.uom ?? null,
        qtyPerSet: part?.qtyPerSet ?? 0,
        requiredQty: part?.required ?? 0,
        reservedQty: reserved,
        issuedQty: issued,
        returnedQty: returned,
        fittedQty: fitted,
        // A part no longer in the BOM has nothing left to issue.
        toIssueQty: part ? balanceOf(part.required, g) : 0,
        stillOutQty: roundQty(issued - returned - fitted),
        availableQty: roundQty(pos.get(itemId)?.availableQty ?? 0),
        reservedForOthers: others.get(itemId) ?? [],
        notInBom: part == null,
      };
    };

    const lines = [
      ...[...parts.values()].map((p) => lineFor(p.itemId, p)),
      ...notInBom
        .map((id) => lineFor(id, null))
        .sort((a, b) => a.itemCode.localeCompare(b.itemCode)),
    ];
    return { ...base, hasBom, lines };
  });
}
