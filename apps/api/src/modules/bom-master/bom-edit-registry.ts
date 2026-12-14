// BOM Master entry for the edit-approval engine (ADR-202). A BOM has CHILD LINES,
// so this mirrors the PurchaseOrder LINE-level pattern, not the record-only master
// pattern: header fields PLUS per-line field edits, approved PER CHANGE.
//
// Line identity. A BOM lists each child part exactly once (assertNoDuplicateChild-
// Items) and the shared line input carries no row id, so a line's stable identity
// here is its child item id. Boxes (document-edits/line-boxes.ts, Phase 3 2026-10):
//   line:<childItemId>:<attr>   qty / type / raw material of an existing line
//                               ("Line 2 · Qty per Set") — key format unchanged,
//                               so a request staged before Phase 3 still decides
//   line:add:<n>                a whole new line ("Add line · C-12 × 2 · Bought
//                               Out"); n = its ordinal among the payload lines
//                               whose child was NOT on the BOM when the request
//                               was raised (boxRowIds, frozen at request time);
//                               its "before" is that line set, so a line added /
//                               removed by anyone else supersedes it
//   line:remove:<childItemId>   a line removed ("Remove line 3 · C-12")
// Because the child item IS the identity, swapping a line's component reads as
// one remove box + one add box.
//
// applyEdit reconstructs the FULL BOM input from the CURRENT header + lines,
// overwrites ONLY the approved boxes, then replays updateBomMasterTx — so every BOM
// guard (optimistic lock, status-move check, items exist, parent not its own
// child, no duplicate child, qty fits the unit, line reconcile, revision bump,
// audit) runs exactly as a direct edit, with no second writer. The same writer is
// rehearsed at request time for a line-set change (service.ts
// updateBomMasterOrStage), so a doomed add / remove is refused before it is staged.
//
// The requester's Revision Note is not a field change (it has no current value to
// compare), so it is not a box; it rides WITH the approved change and becomes the
// note on the revision the FIRST applying decide writes — the same as a direct
// save. A request decided over several calls writes one revision per applying
// call; the later ones get the writer's own diff note, so the note is never
// repeated. Left blank, the writer generates its own diff note, as before.

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type {
  AccessFormKey,
  CreateBomMasterLineInput,
  UpdateBomMasterInput,
} from '@innovic/shared';
import { bomMasterLines, bomMasters, items, materialGrades, materialSizes } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import type { DiffField } from '../../lib/audit-trail';
import { NotFoundError } from '../../lib/errors';
import { BOM_TYPE_WORD } from './audit';
import {
  type ChildBoxSpec,
  type CurrentChild,
  type ProposedChild,
  approvedChildBoxes,
  childAfter,
  childBefore,
  childDiffFields,
  isChildKey,
  rebuildChildRows,
  rowSetContext,
} from '../document-edits/line-boxes';
import type { DocEditRegistryEntry, DocEditTarget } from '../document-edits/registry';
import { updateBomMasterTx } from './service';

const BOM_FORM_KEY: AccessFormKey = 'bom_create';

// Header fields updateBomMaster writes. Parent is compared / displayed by item
// CODE on both sides (like PO's vendor), so the inbox reads a code and the drift
// check never compares a uuid to a code. The revision bump is a system field, not
// something the user edits, so it is not an editable diff field.
const BOM_HEADER_DIFF_FIELDS: readonly DiffField[] = [
  { key: 'bomNo', label: 'BOM No.' },
  { key: 'bomName', label: 'BOM Name' },
  { key: 'parentItemId', label: 'Parent Item' },
  { key: 'status', label: 'BOM Status' },
];

// The editable attrs of an existing line. The component item is the line identity
// (see header note) so it is NOT editable here. Labels use the BOM screen's own
// names (docs/NAMING.md): Qty per Set, BOM Type, RM Grade, RM Size.
type LineAttr = 'qty' | 'bomType' | 'rmGrade' | 'rmSize';
const LINE_ATTR_LABEL: Record<LineAttr, string> = {
  qty: 'Qty per Set',
  bomType: 'BOM Type',
  rmGrade: 'RM Grade',
  rmSize: 'RM Size',
};
const LINE_PREFIX = 'line';

const fmtBomType = (v: unknown): string | null =>
  v ? (BOM_TYPE_WORD[String(v)] ?? String(v)) : null;

// The ONE spec behind every line box; labels as before Phase 3.
const LINE_SPEC: ChildBoxSpec = {
  prefix: LINE_PREFIX,
  rowWord: 'Line',
  attrs: [
    { attr: 'qty', label: LINE_ATTR_LABEL.qty },
    { attr: 'bomType', label: LINE_ATTR_LABEL.bomType, format: fmtBomType },
    { attr: 'rmGrade', label: LINE_ATTR_LABEL.rmGrade },
    { attr: 'rmSize', label: LINE_ATTR_LABEL.rmSize },
  ],
};

/** The frozen payload: the edit input plus what the request-time precheck
 *  resolved — the child item codes (so an add box names its part without a
 *  lookup) and the child ids on the BOM when the request was raised (which
 *  payload lines are NEW, and the add box's row-set ref). A request staged
 *  before Phase 3 carries neither; it has no add box. */
type BomStagedPayload = UpdateBomMasterInput & {
  boxItemCodes?: Record<string, string>;
  boxRowIds?: { line?: string[] };
};

/** A BOM line input with its box identity: `id` = its child item id when that
 *  child was on the BOM the request was raised against, absent for a NEW line
 *  (an add box). The line input itself carries no row id. */
type KeyedLine = CreateBomMasterLineInput & { id?: string | undefined };

function keyedLines(
  lines: readonly CreateBomMasterLineInput[],
  requestRowIds: readonly string[],
): KeyedLine[] {
  const asked = new Set(requestRowIds);
  return lines.map((l) => (asked.has(l.childItemId) ? { ...l, id: l.childItemId } : { ...l }));
}

/** The child ids a payload's lines are classified against: the ones frozen at
 *  request time, else (a request staged before Phase 3 — every line kept) the
 *  current ones. */
const requestRowIdsOf = (
  payload: BomStagedPayload | undefined,
  currentIds: readonly string[],
): readonly string[] => payload?.boxRowIds?.line ?? currentIds;

const linesOf = (target: DocEditTarget): BomEditLine[] =>
  (target.doc['lines'] as BomEditLine[] | undefined) ?? [];

/** "C-12 × 2" — a line's child CODE and Qty per Set. */
const lineSummary = (code: string | null | undefined, qty: string | number): string =>
  `${code ?? '—'} × ${Number(qty)}`;

/** The current lines as flat maps — the SAME values the attr boxes compared
 *  before Phase 3. */
function currentChildren(target: DocEditTarget): CurrentChild[] {
  return linesOf(target).map((l) => ({
    id: l.childItemId,
    no: l.lineNo,
    values: {
      qty: l.qtyPerSet,
      bomType: l.bomType,
      rmGrade: l.rawMaterialGradeText,
      rmSize: l.rawMaterialSizeText,
    },
    summary: lineSummary(l.childItemCode, l.qtyPerSet),
    removeName: l.childItemCode,
  }));
}

/** The proposed lines as flat maps (every attr is always on the BOM input). */
function proposedChildren(
  lines: readonly KeyedLine[],
  codeById: ReadonlyMap<string, string>,
  grades: Map<string, string>,
  sizes: Map<string, string>,
): ProposedChild[] {
  return lines.map((l) => ({
    id: l.id,
    values: {
      qty: l.qtyPerSet,
      bomType: l.bomType,
      rmGrade: gradeDisplay(l, grades),
      rmSize: sizeDisplay(l, sizes),
    },
    summary: `${lineSummary(codeById.get(l.childItemId), l.qtyPerSet)} · ${
      fmtBomType(l.bomType) ?? '—'
    }`,
  }));
}

/** A current line as a writer input carrying its CURRENT values (+ its box id). */
function lineInputFromRow(c: typeof bomMasterLines.$inferSelect): KeyedLine {
  return {
    id: c.childItemId,
    childItemId: c.childItemId,
    qtyPerSet: Number(c.qtyPerSet),
    bomType: c.bomType as CreateBomMasterLineInput['bomType'],
    rawMaterialGradeId: c.rawMaterialGradeId,
    rawMaterialGradeText: c.rawMaterialGradeText,
    rawMaterialSizeId: c.rawMaterialSizeId,
    rawMaterialSizeText: c.rawMaterialSizeText,
  };
}

/** One approved attr box copied onto the rebuilt line (same rules as before). */
function applyLineAttr(line: KeyedLine, proposed: KeyedLine, attr: string): void {
  switch (attr as LineAttr) {
    case 'qty':
      line.qtyPerSet = proposed.qtyPerSet;
      return;
    case 'bomType':
      line.bomType = proposed.bomType;
      return;
    case 'rmGrade':
      line.rawMaterialGradeId = proposed.rawMaterialGradeId ?? null;
      line.rawMaterialGradeText = proposed.rawMaterialGradeText ?? null;
      return;
    case 'rmSize':
      line.rawMaterialSizeId = proposed.rawMaterialSizeId ?? null;
      line.rawMaterialSizeText = proposed.rawMaterialSizeText ?? null;
      return;
  }
}

/** The writer input of a keyed line — the box id is not a BOM field. */
function writerLine(l: KeyedLine): CreateBomMasterLineInput {
  const out: KeyedLine = { ...l };
  delete out.id;
  return out;
}

/** A BOM line projected into target.doc — just what diffFields / snapshots need.
 *  Raw material is carried as both id and text; the snapshots display the name. */
interface BomEditLine {
  childItemId: string;
  lineNo: number;
  childItemCode: string | null;
  qtyPerSet: string;
  bomType: string;
  rawMaterialGradeText: string | null;
  rawMaterialSizeText: string | null;
}

/** Master item codes for a set of ids (id → code), company-scoped. */
async function itemCodesByIds(
  tx: DbTransaction,
  companyId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return map;
  const rows = await tx
    .select({ id: items.id, code: items.code })
    .from(items)
    .where(and(eq(items.companyId, companyId), inArray(items.id, unique)));
  for (const r of rows) map.set(r.id, r.code);
  return map;
}

/** Grade + size names for the ids a proposed line set references (id → name),
 *  so the after-snapshot shows the SAME names the stored lines show (the input
 *  carries ids; its text is only a fallback). */
async function rawMaterialNames(
  tx: DbTransaction,
  companyId: string,
  lines: readonly CreateBomMasterLineInput[],
): Promise<{ grades: Map<string, string>; sizes: Map<string, string> }> {
  const gradeIds = [
    ...new Set(lines.flatMap((l) => (l.rawMaterialGradeId ? [l.rawMaterialGradeId] : []))),
  ];
  const sizeIds = [
    ...new Set(lines.flatMap((l) => (l.rawMaterialSizeId ? [l.rawMaterialSizeId] : []))),
  ];
  const grades = new Map<string, string>();
  const sizes = new Map<string, string>();
  if (gradeIds.length > 0) {
    const rows = await tx
      .select({ id: materialGrades.id, name: materialGrades.name })
      .from(materialGrades)
      .where(and(eq(materialGrades.companyId, companyId), inArray(materialGrades.id, gradeIds)));
    for (const r of rows) grades.set(r.id, r.name);
  }
  if (sizeIds.length > 0) {
    const rows = await tx
      .select({ id: materialSizes.id, name: materialSizes.name })
      .from(materialSizes)
      .where(and(eq(materialSizes.companyId, companyId), inArray(materialSizes.id, sizeIds)));
    for (const r of rows) sizes.set(r.id, r.name);
  }
  return { grades, sizes };
}

const gradeDisplay = (l: CreateBomMasterLineInput, names: Map<string, string>): string | null =>
  l.rawMaterialGradeId
    ? (names.get(l.rawMaterialGradeId) ?? null)
    : l.rawMaterialGradeText?.trim() || null;
const sizeDisplay = (l: CreateBomMasterLineInput, names: Map<string, string>): string | null =>
  l.rawMaterialSizeId
    ? (names.get(l.rawMaterialSizeId) ?? null)
    : l.rawMaterialSizeText?.trim() || null;

export const bomEditRegistryEntry: DocEditRegistryEntry = {
  formKey: BOM_FORM_KEY,

  diffFields(target, proposedInput) {
    const payload = proposedInput as BomStagedPayload | undefined;
    // Only the add boxes read the proposed lines here (for their label), so
    // the frozen codes are enough — no lookup.
    const current = currentChildren(target);
    const proposed = payload?.lines
      ? proposedChildren(
          keyedLines(
            payload.lines,
            requestRowIdsOf(
              payload,
              current.map((c) => c.id),
            ),
          ),
          new Map(Object.entries(payload.boxItemCodes ?? {})),
          new Map(),
          new Map(),
        )
      : null;
    return [...BOM_HEADER_DIFF_FIELDS, ...childDiffFields(LINE_SPEC, current, proposed)];
  },

  async loadForDiff(tx, companyId, id): Promise<DocEditTarget | null> {
    const rows = await tx
      .select()
      .from(bomMasters)
      .where(
        and(
          eq(bomMasters.id, id),
          eq(bomMasters.companyId, companyId),
          isNull(bomMasters.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    const bom = rows[0];
    if (!bom) return null;

    // Lines locked under the SAME FOR UPDATE scope. Selected WITHOUT a join (a
    // FOR UPDATE cannot touch the nullable side of an outer join), so the child
    // codes are resolved in a second company-scoped query.
    const lineRows = await tx
      .select({
        childItemId: bomMasterLines.childItemId,
        lineNo: bomMasterLines.lineNo,
        qtyPerSet: bomMasterLines.qtyPerSet,
        bomType: bomMasterLines.bomType,
        rawMaterialGradeText: bomMasterLines.rawMaterialGradeText,
        rawMaterialSizeText: bomMasterLines.rawMaterialSizeText,
      })
      .from(bomMasterLines)
      .where(
        and(
          eq(bomMasterLines.bomMasterId, id),
          eq(bomMasterLines.companyId, companyId),
          isNull(bomMasterLines.deletedAt),
        ),
      )
      .orderBy(asc(bomMasterLines.lineNo))
      .for('update');

    const codeIds = lineRows.map((l) => l.childItemId);
    if (bom.parentItemId) codeIds.push(bom.parentItemId);
    const codeById = await itemCodesByIds(tx, companyId, codeIds);
    const parentCode = bom.parentItemId ? (codeById.get(bom.parentItemId) ?? null) : null;

    const lines: BomEditLine[] = lineRows.map((l) => ({
      childItemId: l.childItemId,
      lineNo: l.lineNo,
      childItemCode: codeById.get(l.childItemId) ?? null,
      qtyPerSet: l.qtyPerSet,
      bomType: l.bomType,
      rawMaterialGradeText: l.rawMaterialGradeText,
      rawMaterialSizeText: l.rawMaterialSizeText,
    }));

    return {
      doc: { ...bom, parentCode, lines },
      updatedAt: bom.updatedAt,
      docCode: bom.bomNo,
      // Any existing (not-Trash) BOM is a LIVE document whose edits are staged;
      // loadForDiff already returns null when it is gone / in Trash.
      isLive: true,
    };
  },

  beforeSnapshot(target, proposedPayload, priorApproved) {
    const d = target.doc;
    const p = proposedPayload as BomStagedPayload | undefined;
    const current = currentChildren(target);
    const requestRowIds = requestRowIdsOf(
      p,
      current.map((c) => c.id),
    );
    return {
      bomNo: d['bomNo'],
      bomName: d['bomName'],
      parentItemId: d['parentCode'] ?? null,
      status: d['status'],
      ...childBefore(
        LINE_SPEC,
        current,
        rowSetContext(
          p?.lines ? keyedLines(p.lines, requestRowIds) : undefined,
          p?.boxRowIds?.line,
          priorApproved,
        ),
      ),
    };
  },

  async afterSnapshot(tx, companyId, input, _user, target) {
    const i = input as BomStagedPayload;
    const out: Record<string, unknown> = {
      bomNo: i.bomNo,
      bomName: i.bomName,
      status: i.status,
    };
    // Parent compared by CODE on both sides (matches beforeSnapshot).
    out['parentItemId'] =
      (await itemCodesByIds(tx, companyId, [i.parentItemId])).get(i.parentItemId) ?? null;

    // Line boxes (line-boxes.ts), keyed by child item id: touched attrs of kept
    // lines, an add box per NEW child, a remove box per current child the
    // payload leaves out.
    if (target) {
      const current = currentChildren(target);
      const keyed = keyedLines(
        i.lines,
        requestRowIdsOf(
          i,
          current.map((c) => c.id),
        ),
      );
      // Codes: the ones the precheck froze, then the current lines'; only an
      // id neither knows is read here.
      const codeById = new Map<string, string>(Object.entries(i.boxItemCodes ?? {}));
      for (const l of linesOf(target)) {
        if (l.childItemCode && !codeById.has(l.childItemId)) {
          codeById.set(l.childItemId, l.childItemCode);
        }
      }
      const missing = i.lines.map((l) => l.childItemId).filter((x) => !codeById.has(x));
      for (const [itemId, code] of await itemCodesByIds(tx, companyId, missing)) {
        codeById.set(itemId, code);
      }
      const { grades, sizes } = await rawMaterialNames(tx, companyId, i.lines);
      Object.assign(
        out,
        childAfter(LINE_SPEC, current, proposedChildren(keyed, codeById, grades, sizes)),
      );
    }
    return out;
  },

  buildFilteredInput(proposedPayload, approvedFields, ctx) {
    const input = proposedPayload as BomStagedPayload;
    const header: Record<string, unknown> = {};
    const approvedLineFields: string[] = [];
    const record = input as unknown as Record<string, unknown>;
    for (const field of approvedFields) {
      if (isChildKey(LINE_PREFIX, field)) {
        approvedLineFields.push(field);
      } else if (
        field === 'bomNo' ||
        field === 'bomName' ||
        field === 'parentItemId' ||
        field === 'status'
      ) {
        header[field] = record[field];
      }
    }
    if (Object.keys(header).length === 0 && approvedLineFields.length === 0) return null;
    // Carry the proposed lines (and the child ids the request was raised
    // against, which tell its NEW lines apart) so applyEdit can rebuild each
    // line from the CURRENT values, overwriting only the approved boxes.
    return {
      header,
      approvedLineFields,
      proposedLines: input.lines,
      requestRowIds: input.boxRowIds?.line ?? null,
      // Only on the first call of this request that applies a change.
      revisionNote: ctx?.firstApply === false ? null : (input.revisionNote ?? null),
      expectedUpdatedAt: input.expectedUpdatedAt,
    };
  },

  async applyEdit(tx, companyId, id, filteredInput, expectedUpdatedAt, user) {
    const filtered = filteredInput as {
      header: Record<string, unknown>;
      approvedLineFields: string[];
      proposedLines: CreateBomMasterLineInput[];
      requestRowIds?: string[] | null;
      revisionNote: string | null;
      expectedUpdatedAt?: string | null;
    };
    const approved = approvedChildBoxes(LINE_PREFIX, filtered.approvedLineFields);

    // Reload CURRENT header + lines (the engine already holds the BOM row lock).
    const headerRows = await tx
      .select()
      .from(bomMasters)
      .where(
        and(
          eq(bomMasters.id, id),
          eq(bomMasters.companyId, companyId),
          isNull(bomMasters.deletedAt),
        ),
      )
      .limit(1);
    const header = headerRows[0];
    if (!header) throw new NotFoundError('BOM not found. It may have been moved to Trash.');

    const currentLines = await tx
      .select()
      .from(bomMasterLines)
      .where(
        and(
          eq(bomMasterLines.bomMasterId, id),
          eq(bomMasterLines.companyId, companyId),
          isNull(bomMasterLines.deletedAt),
        ),
      )
      .orderBy(asc(bomMasterLines.lineNo));

    // Rebuild the FULL line set (line-boxes.ts rebuildChildRows): every CURRENT
    // child at its current values, overwritten ONLY by its approved attr boxes;
    // an approved removal left out; an approved new line appended. An
    // unapproved / rejected / superseded box is never applied — a rejected
    // remove keeps the line, a rejected add never lands.
    const currentInputs = currentLines.map((c) => ({
      id: c.childItemId,
      input: lineInputFromRow(c),
    }));
    const lines: CreateBomMasterLineInput[] = (
      approved.any
        ? rebuildChildRows(
            approved,
            currentInputs,
            keyedLines(
              filtered.proposedLines,
              filtered.requestRowIds ?? currentLines.map((c) => c.childItemId),
            ),
            applyLineAttr,
          )
        : currentInputs.map((c) => c.input)
    ).map(writerLine);

    const h = filtered.header;
    const payload: UpdateBomMasterInput = {
      bomNo: ('bomNo' in h ? h['bomNo'] : header.bomNo) as string,
      bomName: ('bomName' in h ? h['bomName'] : header.bomName) as string,
      parentItemId: ('parentItemId' in h ? h['parentItemId'] : header.parentItemId) as string,
      status: ('status' in h ? h['status'] : header.status) as UpdateBomMasterInput['status'],
      lines,
      revisionNote: filtered.revisionNote,
      // The engine resolved per-change drift under this tx's BOM row lock, so the
      // whole-row updated_at check inside updateBomMasterTx must see the CURRENT
      // token (a no-op match), not the request's original.
      expectedUpdatedAt: expectedUpdatedAt ?? undefined,
    };

    await updateBomMasterTx(tx, id, payload, user);
  },

  async loadUpdatedAts(tx, companyId, ids) {
    const map = new Map<string, Date | string | null>();
    if (ids.length === 0) return map;
    const rows = await tx
      .select({ id: bomMasters.id, updatedAt: bomMasters.updatedAt })
      .from(bomMasters)
      .where(and(inArray(bomMasters.id, ids), eq(bomMasters.companyId, companyId)));
    for (const r of rows) map.set(r.id, r.updatedAt);
    return map;
  },
};
