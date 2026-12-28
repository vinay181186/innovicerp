// JC Status content — the mode dispatcher plus the EDIT body.
//
// VIEW mode (the read-only status page, laid out to the owner-approved
// jobcard-detail-mockup.html) lives in jc-status-view.tsx. EDIT mode below is
// the SAME page — same header line, same banners, same fact block, same one
// filling panel of operations — with the header's editable fields as inputs in
// their cells (owner, 2026-10-06: "jobcard detail page mockup is ok — apply to JC
// edit"; screen-layout rule 8: Create, Edit and View share one grid and one
// sequence, only the controls differ). Precedent: production-orders/routes/
// edit.tsx.
//
//   header     ← Back · JC No. · Edit Job Card · JC status badge
//   bottom     FormActions: (pending-edit note) · Cancel · Save Changes
//   banners    short-closed Production Order stop
//              (ADR-182) · rework / repair child note
//   facts      jc-edit-fact-block.tsx — the detail page's block with Item
//              Code, Due Date, Priority, Order Qty and Remarks as inputs
//   notes      save error · outsource-balance result · op added · the
//              "no QC directly after OSP" hint
//   panel      Operations — jc-edit-ops-table.tsx, one read-only row per op;
//              the Operation name opens its fields (jc-edit-op-popup.tsx)
//
// The save is unchanged: buildJcWriteInput + useUpdateJobCard, the same
// payload (source / date / drawing / raw material / QC docs carried through
// from the model), the same staged-for-approval result handling, and the shared
// OutsourceBalanceModal for ADR-081. The rework/repair banner both modes show
// is in jc-recovery-banner.tsx.
import type {
  JcOpEnriched,
  JcOpInput,
  JobCardEditModel,
  JobCardListItem,
  ListVendorsQuery,
  ListVendorsResponse,
  OpLog,
} from '@innovic/shared';
import { fmtOpSrNo, isProductionOrderStopped } from '@innovic/shared';
import { Link, useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import {
  isStagedResult,
  undecidedChangesOf,
  usePendingEditForDoc,
} from '@/modules/document-edits/api';
import { FilePreviewModal } from '@/components/shared/file-preview-modal';
import { SearchableSelect } from '@/ui/forms';
import { useExitConfirm } from '@/lib/exit-guard';
import { useFormDraft } from '@/lib/use-form-draft';
import { useEditConflict } from '@/lib/use-edit-conflict';
import { useOpFlow } from '@/modules/flow-views/api';
import { useItemsList } from '@/modules/items/api';
import { useMachineGroupsList, useMachinesList } from '@/modules/machines/api';
import { useProductionOrderForJobCard } from '@/modules/production-orders/api';
import { useVendorsList, vendorsKeys } from '@/modules/vendors/api';
import { opEntryKeys, useJcOpsEnriched, useOpLog } from '@/modules/op-entry/api';
import { Banner, useToast } from '@/ui/feedback';
import { DetailHeader, FormActions, useSaveShortcut } from '@/ui/layout';
import {
  jobCardsKeys,
  useFetchJobCardEditModel,
  useJobCard,
  useJobCardEditModel,
  useUpdateJobCard,
} from '../api';
import { jcOpsDigest } from '../lib/jc-ops-digest';
import { endsWithPinnedFinalQc, isPinnedFinalQcOp } from '../lib/jc-pinned-final-qc';
import { useJcDrawing } from '../lib/jc-drawing';
import { toastRouteCardWriteBack } from '../lib/jc-route-card-note';
import { JcEditFactBlock, jcEditQtyRule } from './jc-edit-fact-block';
import { JcFactStrip } from './jc-fact-strip';
import { JcEditOpPopup } from './jc-edit-op-popup';
import {
  addAtBlockedReason,
  type JcAddSide,
  type JcOpEditValues,
  type JcOpKind,
} from './jc-edit-op-row';
import { JcEditOpsTable } from './jc-edit-ops-table';
import { OutsourceBalanceModal } from './outsource-balance-modal';
import { RecoveryBanner } from './jc-recovery-banner';
import { JcStatusBadge } from './jc-status-badge';
import { JcStatusViewContent } from './jc-status-view';
import { JcStoppedBanner } from './jc-stopped-banner';
import {
  buildJcWriteInput,
  grandfatheredOspQcPairs,
  opsSequenceError,
  opsSequenceOffender,
} from '../lib/build-jc-write-input';
import './jc-detail.css';
import './jc-edit.css';
import { docDrawingRev } from '@/lib/item-code';

/** The server's own words when a second edit is sent while one waits
 *  (document-edits/service.ts) — Save's hover text while it is off for that. */
const PENDING_EDIT_MESSAGE = 'This document already has an edit waiting for approval.';

// Stable row keys for ops added on this screen (display-only, never saved —
// buildJcWriteInput maps the op fields one by one). A saved op's key is its id.
let editOpRowSeq = 0;
const nextEditOpRowKey = (): string => `new-${++editOpRowSeq}`;

// ADR-226 — the five HEADER fields this screen can edit, plus the operations as
// ONE value, and what the user calls each one (the labels on the fact block,
// which come from docs/NAMING.md).
//
// THE OPERATIONS DO NOT MERGE, by owner decision (ADR-226): an operation's step
// number IS its position in the `ops` array, and the shared schema keeps `ops` a
// required whole array with `.default([])` — so an absent `ops` key means
// "delete every operation", and a partial array cannot express a reorder. The
// ops therefore go on every save in full; if two people edit the routing of one
// card the second save wins outright, and the orange notice says so. Only the
// five header fields merge per field.
//
// `ops` is nonetheless in this list, as a DIGEST string (jc-ops-digest.ts), for
// two reasons: an ops-only edit (change a machine, add a step) would otherwise
// be refused as "nothing changed", because the hook will not send an empty diff;
// and it is what lets the notice say the other person changed the ROUTING rather
// than a header field.
const JC_EDITABLE = ['itemCode', 'orderQty', 'dueDate', 'priority', 'remarks', 'ops'] as const;

const JC_LABELS: Record<string, string> = {
  itemCode: 'Item Code',
  orderQty: 'Order Qty',
  dueDate: 'Due Date',
  priority: 'Priority',
  remarks: 'Remarks',
  ops: 'The operations',
};

// Mode dispatcher. VIEW mode renders the read-only status body
// (jc-status-view.tsx); EDIT mode renders the same page with inputs. No hooks
// here → the branch is safe for rules-of-hooks.
export function JcStatusContent({
  id,
  mode = 'view',
}: {
  id: string;
  mode?: 'view' | 'edit';
}): React.JSX.Element {
  // BOTH branches are keyed on the id, for the same reason: the router reuses
  // this component when only $id changes (the parent-JC link on a rework child,
  // a Related Records row), so without the key the mounted instance — and every
  // ref inside it — carries over to the next card. On VIEW that showed the
  // previous card's open/collapsed ops, Show All and tab choice. On EDIT it was
  // worse: `useOpenedVersion` captures the version ONCE per mount, so the second
  // card's screen held the FIRST card's `updatedAt`. Every save on it was then
  // refused as a clash, auto-merged, and reported "Someone else also changed
  // this Job Card" with an empty field list — three requests and a lie.
  if (mode === 'edit') return <JcStatusEditContent key={id} id={id} />;
  return <JcStatusViewContent key={id} id={id} />;
}

// ─── EDIT MODE ──────────────────────────────────────────────────────────────
/** Editable op row shape (`JcOpEditValues`, jc-edit-op-row.tsx). */
type EditOp = JcOpEditValues;

// Loader: fetches the editable model + the read-only enriched ops/logs,
// then renders the form once everything resolves (so the form seeds its state
// from props, exactly like job-card-form seeds from its `model` prop).
function JcStatusEditContent({ id }: { id: string }): React.JSX.Element {
  const { data: jc, isLoading, error } = useJobCard(id);
  const { data: model, isLoading: modelLoading } = useJobCardEditModel(id);
  const { data: enrichedOps = [] } = useJcOpsEnriched({ jobCardId: id }, { enabled: Boolean(id) });
  const { data: logs = [] } = useOpLog({ jobCardId: id, limit: 300 }, { enabled: Boolean(id) });

  if (isLoading || modelLoading) {
    return (
      <div className="empty-state">
        <Loader2 className="inline h-4 w-4 animate-spin" /> Loading job card…
      </div>
    );
  }
  // ADR-235 — a Cancelled card is read-only: the edit screen never opens on it
  // (the server refuses the save anyway).
  if (jc?.cancelledAt) {
    return (
      <div>
        <Link to="/job-cards/$id" params={{ id }} className="btn btn-ghost btn-sm">
          ← Back
        </Link>
        <div className="empty-state" style={{ color: 'var(--red2)' }}>
          Job Card {jc.code} is Cancelled — it cannot be edited.
        </div>
      </div>
    );
  }
  // ADR-230 — a failed BACKGROUND re-read keeps the data it had (TanStack v5
  // sets isError while data stays). Only a load with nothing to show is an
  // error; otherwise a network blip during a live refresh would unmount the
  // form and throw away what is being typed.
  if (!jc || !model) {
    return (
      <div>
        <Link to="/job-cards" className="btn btn-ghost btn-sm">
          ← Back
        </Link>
        <div className="empty-state" style={{ color: 'var(--red2)' }}>
          {error instanceof Error ? error.message : 'Job Card not found.'}
        </div>
      </div>
    );
  }
  return <JcStatusEditForm id={id} jc={jc} model={model} enrichedOps={enrichedOps} logs={logs} />;
}

function JcStatusEditForm({
  id,
  jc,
  model,
  enrichedOps,
  logs,
}: {
  id: string;
  jc: JobCardListItem;
  model: JobCardEditModel;
  enrichedOps: JcOpEnriched[];
  logs: OpLog[];
}): React.JSX.Element {
  const navigate = useNavigate();
  const goBack = useCallback(
    () => void navigate({ to: '/job-cards/$id', params: { id } }),
    [navigate, id],
  );
  const toast = useToast();
  const queryClient = useQueryClient();
  const update = useUpdateJobCard(id);
  const fetchJcModel = useFetchJobCardEditModel();
  // ADR-226 / §20.4 — the version the form loaded travels with the save, a
  // conflict on a HEADER field is merged instead of overwriting the other
  // person's field, and the 3-second notice says what happened. Also subscribes
  // to this one card, so the user is told the moment somebody else saves it.
  //
  // THE VERSION TOKEN AND THE DIFF BASELINE BOTH COME FROM THE EDIT MODEL —
  // `useJobCardEditModel`, the same read the form seeds its boxes from. Never
  // from `useJobCard` (the detail/list row), and this is not a tidy-up:
  //
  //   • They disagree about Due Date. Detail and list return
  //     `COALESCE(jc.due_date, sol.due_date, jwl.due_date)`; the edit model
  //     returns the raw `jc.due_date`, which is what the box holds and what a
  //     save writes. With the detail as baseline, a card whose own column is
  //     NULL but whose SO line is due 05-Nov had a BLANK box and a baseline of
  //     05-Nov, so every save reported `dueDate: null` as this user's change and
  //     the notice blamed them for a box they never touched. Worse, the merge
  //     below took `base.dueDate` from that COALESCED read: if the other person
  //     had deliberately CLEARED the date so the card inherits the order's, our
  //     retry wrote the ORDER's date into `job_cards.due_date` and turned their
  //     inherit back into an own date.
  //   • They are two parallel HTTP requests. The token off one and the form's
  //     data off the other means a third party's save landing between them gives
  //     a token NEWER than the data on screen — the server accepts the save, no
  //     409, no notice, and the other person's work is gone. One source closes
  //     that too.
  //
  // `jobCardEditModelSchema` carries `updatedAt` for exactly this, and its own
  // comment says "the edit screen reads THIS shape".
  //
  // `freshModel` is how the merge is actually honest here. The Job Card header is
  // written by ONE unguarded UPDATE server-side (`.set({ itemId, orderQty,
  // priority, dueDate, remarks, … })` — no `if (input.x !== undefined)`), and
  // `itemCode` / `orderQty` are REQUIRED by the shared schema, so this screen
  // cannot send a partial header the way the GRN and DC screens do: every field
  // must be in the payload. Re-sending a photograph of the four fields we did not
  // touch is exactly §20.4's bug. So on the retry the payload is rebuilt with the
  // FRESH values for the fields this user did not change, and this user's own
  // values only where they did. On the first attempt `freshModel` is null and the
  // payload is what the form holds, unchanged from before.
  //
  // The record the hook compares against is the edit model plus an `ops` digest
  // — see the note on JC_EDITABLE.
  const freshModel = useRef<JobCardEditModel | null>(null);
  const freshOps = useRef<JcOpInput[] | null>(null);
  const conflictRecord = useMemo(() => ({ ...model, ops: jcOpsDigest(model.ops) }), [model]);
  const conflict = useEditConflict({
    table: 'job_cards',
    id,
    record: conflictRecord,
    refetch: async () => {
      const latestModel = await fetchJcModel(id);
      freshModel.current = latestModel;
      // The routing as it stands NOW, in write shape. Used only when this user
      // did not touch the operations: the whole array has to be sent on every
      // save, so without this a "I only changed the due date" save would push
      // the screen's old routing back over somebody else's change to it.
      freshOps.current = latestModel.ops.map((o) => ({
        id: o.id,
        machineCode: o.machineCode,
        operation: o.operation,
        opType: o.opType,
        cycleTimeMin: o.cycleTimeMin,
        program: o.program,
        toolNo: o.toolNo,
        toolDetails: o.toolDetails,
        qcRequired: o.qcRequired,
        outsourceVendorCode: o.outsourceVendorCode,
        // null = this login may not see the cost; the server's money-in rule
        // then keeps the stored value instead of letting a blinded 0 write it.
        outsourceCost: o.outsourceCost ?? 0,
      }));
      return { ...latestModel, ops: jcOpsDigest(latestModel.ops) };
    },
    editableKeys: JC_EDITABLE,
    label: (f) => JC_LABELS[f] ?? f,
    noun: 'Job Card',
  });

  // Read-only context for the fact block — the same reads the detail page
  // makes (jc-status-view.tsx). ADR-182: the Production Order that built this
  // card (actual size, and whether it was SHORT CLOSED — the server refuses
  // every edit to a stopped order's card, so Save is off with its reason).
  // The drawing ref + thumbnail come from the shared useJcDrawing. None of this
  // touches the editable header/ops state or the save payload.
  const { order: productionOrder, isLoading: productionOrderLoading } =
    useProductionOrderForJobCard(id);
  const stopped = productionOrder ? isProductionOrderStopped(productionOrder.status) : false;
  const { drawing, drawingRef } = useJcDrawing(jc, model);
  const [drawingPreviewOpen, setDrawingPreviewOpen] = useState(false);
  // ADR-212 — the server's Job Card check for the Quantity cluster (same query
  // the detail page reads, so it comes from cache when arriving from there).
  const opFlow = useOpFlow(id);
  // ADR-202 — an edit already waiting for approval on this Job Card. Its
  // per-field changes drive the orange chips in the input cells, and while it
  // waits Save is off: the server keeps ONE open edit per document and refuses
  // a second. Until the check answers Save stays off too.
  const pendingEdit = usePendingEditForDoc('JobCard', id);
  const pendingRows = pendingEdit.data?.rows ?? [];
  const pendingChanges = undecidedChangesOf(pendingRows);
  const hasPendingEdit = pendingRows.length > 0;
  // Also off while the Production Order is still being looked up: until it
  // answers, a short-closed order's card would look editable (no banner is
  // shown for that — only Save waits).
  const saveBlocked = hasPendingEdit || pendingEdit.isLoading || productionOrderLoading;
  const pendingCount = pendingChanges.length || pendingRows.length;

  // Item Code picker searches the SERVER (?search=), like the create form's —
  // a fixed first page (was 500) left every item after it unpickable.
  const [itemSearch, setItemSearch] = useState('');
  const { data: itemsData, isFetching: itemsFetching } = useItemsList({
    ...(itemSearch.trim() ? { search: itemSearch.trim() } : {}),
    limit: 50,
    offset: 0,
  });
  // machines & vendors list-query schemas cap `limit` at 200 — asking for 500
  // makes the route's zod .parse() 400, so the picker got ZERO options and the
  // machine dropdown showed "No matches". Stay within the cap.
  const { data: machinesData } = useMachinesList({ limit: 200, offset: 0 });
  // OSP vendor picker searches the SERVER (same wiring as JobCardForm and SO
  // Planning): the endpoint caps `limit` at 200 and the vendor master runs past
  // that, so a static first page left later vendors unreachable ("No matches").
  const [vendorSearch, setVendorSearch] = useState('');
  const { data: vendorsData, isFetching: vendorsFetching } = useVendorsList({
    ...(vendorSearch.trim() ? { search: vendorSearch.trim() } : {}),
    limit: 200,
    offset: 0,
  });
  // Machine groups exist only to label and narrow the machine picker; the id →
  // code map lets a row show 'VMC' for the group its machine belongs to.
  const { data: machineGroupsData } = useMachineGroupsList({ limit: 200, offset: 0 });
  const items = itemsData?.items ?? [];
  const machines = machinesData?.machines ?? [];
  // Every vendor row seen so far (by code), so an op's picked vendor keeps its
  // "CODE — Name" label after the search page moves on to another row.
  const [knownVendors, setKnownVendors] = useState<
    Map<string, { id: string; code: string; name: string }>
  >(() => new Map());
  useEffect(() => {
    const rows = vendorsData?.vendors ?? [];
    if (rows.length === 0) return;
    setKnownVendors((prev) => {
      let next: typeof prev | null = null;
      for (const v of rows) {
        if (prev.has(v.code)) continue;
        next ??= new Map(prev);
        next.set(v.code, { id: v.id, code: v.code, name: v.name });
      }
      return next ?? prev;
    });
  }, [vendorsData]);
  const machineGroupCodeById = useMemo(
    () => new Map((machineGroupsData?.groups ?? []).map((g) => [g.id, g.code])),
    [machineGroupsData],
  );
  // T32a: the edit machine picker now uses the shared SearchableSelect (like
  // create/plan) instead of a datalist, which collapsed on a pre-filled value.
  // Only one row's dropdown is open at a time, so a shared search term is fine.
  const [machineSearch, setMachineSearch] = useState('');
  const machineOptions = machines
    .filter(
      (m) =>
        !machineSearch.trim() ||
        `${m.code} ${m.name}`.toLowerCase().includes(machineSearch.trim().toLowerCase()),
    )
    .map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      machineGroupId: m.machineGroupId ?? null,
    }));

  // ── Editable header (item code, order qty, due date, priority, remarks).
  //    Source, date, drawing and existing QC docs are preserved unchanged from
  //    the model on save (not editable on this screen). ──
  const [itemCode, setItemCode] = useState(model.itemCode);
  const [orderQty, setOrderQty] = useState<string>(String(model.orderQty));
  const [dueDate, setDueDate] = useState(model.dueDate ?? '');
  const [priority, setPriority] = useState<'normal' | 'high'>(model.priority);
  const [remarks, setRemarks] = useState(model.remarks ?? '');

  const [ops, setOps] = useState<EditOp[]>(
    model.ops.map((o) => ({
      rowKey: o.id,
      id: o.id,
      // DISPLAY-ONLY, never saved: the stored op_seq, so the Op No. cell shows
      // the number the SERVER will name if it refuses the save.
      opSeq: o.opSeq,
      // Group is display-only and not stored on the op — back-filled from the
      // machine master once the machine list loads (effect below).
      machineGroupId: null,
      machineCode: o.machineCode ?? '',
      operation: o.operation,
      opType: o.opType,
      cycleTimeMin: o.cycleTimeMin,
      program: o.program ?? '',
      toolNo: o.toolNo ?? '',
      toolDetails: o.toolDetails ?? '',
      qcRequired: o.qcRequired,
      outsourceVendorCode: o.outsourceVendorCode ?? '',
      outsourceCost: o.outsourceCost,
      hasStarted: o.hasStarted,
      available: o.available ?? 0,
    })),
  );

  // ADR-313 — a half-typed edit survives a tab switch. The draft's version is
  // the edit model's `updatedAt` AS THIS SCREEN OPENED IT, frozen for the
  // mount — the same value useEditConflict's useOpenedVersion freezes and sends
  // back on Save. A live re-read that brings a newer `model` must NOT move it:
  // a draft stamped with the newer version would come back over a record this
  // screen never saw and its save would skip the 409 (§20.4). On return, a
  // record saved by anyone since makes the draft stale, so it is dropped and
  // the form opens on the fresh read. The form seeds from `model` in its
  // useState initialisers, so it is ready on the first render. The ADR-226
  // diff baseline is the model this mount opened, which is the record the
  // draft was typed over (same version), so the merge is unchanged.
  const [openedVersion] = useState(model.updatedAt);
  const draft = useFormDraft({
    key: `jc-edit:${id}`,
    ready: true,
    values: { itemCode, orderQty, dueDate, priority, remarks, ops },
    version: openedVersion,
    apply: (v) => {
      // The op's server facts (started, available, stored Op No.) come from
      // the current read, not the draft: logging work does not move the card's
      // version. Rows added here get fresh keys (the counter restarts on reload).
      const fromModel = new Map(model.ops.map((o) => [o.id, o]));
      setItemCode(v.itemCode);
      setOrderQty(v.orderQty);
      setDueDate(v.dueDate);
      setPriority(v.priority);
      setRemarks(v.remarks);
      setOps(
        v.ops.map((o) => {
          const m = o.id ? fromModel.get(o.id) : undefined;
          if (!o.id) return { ...o, rowKey: nextEditOpRowKey() };
          return m
            ? { ...o, opSeq: m.opSeq, hasStarted: m.hasStarted, available: m.available ?? 0 }
            : o;
        }),
      );
    },
  });
  const exit = useExitConfirm({ onExit: goBack, draft });

  // Edit-page gap (test row R3-07b-1): an op's saved vendor past the first 200
  // rows (VND-959) is on no page this form has fetched, so knownVendors had no
  // name for it and the op card showed the bare code until a search happened to
  // bring it in. The op carries only `outsourceVendorCode` (no name), so look
  // each still-unknown code up by itself — one small keyed vendors-list query
  // per code, the same key/fetch shape as useVendorsList so react-query caches
  // it like any other page — and keep only the exact code match (the search is
  // a substring match, so "VND-95" would also hit VND-950…). A deleted/unknown
  // code resolves to nothing and simply stays a bare code.
  const missingVendorCodes = useMemo(() => {
    const onPage = new Set((vendorsData?.vendors ?? []).map((v) => v.code));
    const codes = new Set<string>();
    for (const o of ops) {
      const code = o.outsourceVendorCode;
      if (code && !knownVendors.has(code) && !onPage.has(code)) codes.add(code);
    }
    return [...codes].sort();
  }, [ops, knownVendors, vendorsData]);
  const combineVendorLookups = useCallback(
    (results: { data?: ListVendorsResponse | undefined }[]) =>
      results.flatMap((r, i) => {
        const code = missingVendorCodes[i];
        const v = r.data?.vendors.find((x) => x.code === code);
        return v ? [{ id: v.id, code: v.code, name: v.name }] : [];
      }),
    [missingVendorCodes],
  );
  const resolvedOpVendors = useQueries({
    queries: missingVendorCodes.map((code) => {
      const q: ListVendorsQuery = { search: code, limit: 200, offset: 0 };
      return {
        queryKey: vendorsKeys.list(q),
        queryFn: () =>
          apiFetch<ListVendorsResponse>(
            `/vendors?search=${encodeURIComponent(code)}&limit=200&offset=0`,
          ),
        // Wait for the first page so codes it already carries are not fetched
        // again one by one.
        enabled: vendorsData !== undefined,
      };
    }),
    combine: combineVendorLookups,
  });
  useEffect(() => {
    if (resolvedOpVendors.length === 0) return;
    setKnownVendors((prev) => {
      let next: typeof prev | null = null;
      for (const v of resolvedOpVendors) {
        if (prev.has(v.code)) continue;
        next ??= new Map(prev);
        next.set(v.code, v);
      }
      return next ?? prev;
    });
  }, [resolvedOpVendors]);

  // Picker rows = the server's page for the current term, plus any op's
  // already-picked vendor that page does not contain (from the rows seen so
  // far), so its "CODE — Name" label and highlight survive a re-search.
  const vendorOptions = useMemo(() => {
    const page = (vendorsData?.vendors ?? [])
      .filter((v) => v.isActive)
      .map((v) => ({ id: v.id, code: v.code, name: v.name }));
    const seen = new Set(page.map((v) => v.code));
    for (const o of ops) {
      const code = o.outsourceVendorCode;
      if (!code || seen.has(code)) continue;
      const known = knownVendors.get(code);
      if (known) {
        page.push(known);
        seen.add(code);
      }
    }
    return page;
  }, [vendorsData, ops, knownVendors]);
  const [error, setError] = useState<string | null>(null);
  // Bumped when Save is refused by the OSP → QC rule: re-mounts the hint, so it
  // scrolls into view instead of a second copy showing.
  const [seqRefusals, setSeqRefusals] = useState(0);
  // ▴ Hide details / ▾ Show details — Edit always opens with the details
  // hidden (owner 2026-12-26). Not remembered, and separate from the detail
  // page's own setting, so using it here never changes that page.
  const [factsCollapsed, setFactsCollapsed] = useState(true);
  // The op whose pop-up is open, AS IT WAS when the pop-up opened on it (what
  // Undo changes puts back); null = closed. The live op is found by its rowKey,
  // never by position, so a move or a restored draft cannot switch the op under
  // the pop-up.
  const [openedOp, setOpenedOp] = useState<EditOp | null>(null);
  const openedIdx = openedOp ? ops.findIndex((o) => o.rowKey === openedOp.rowKey) : -1;
  const opened = ops[openedIdx];
  // The op is gone (removed, or a draft came back over it): close for good, so
  // the pop-up does not reopen by itself if the op returns.
  useEffect(() => {
    if (openedOp && !opened) setOpenedOp(null);
  }, [openedOp, opened]);
  // The op whose outsource-balance pop-up is open, by rowKey.
  const [balanceKey, setBalanceKey] = useState<string | null>(null);
  const balanceIdx = ops.findIndex((o) => o.rowKey === balanceKey);
  const balanceOp = ops[balanceIdx];
  // Friendly "op line added — fill it in" feedback. addNote identifies the row
  // that was added (by its rowKey) and what it still needs. The banner names NO
  // Op number: a row added here has no stored op_seq, the Op No. cell shows an
  // em dash until Save, and a number worked out from the row's position would be
  // a number neither the cell nor the server's error messages use. flashKey
  // briefly rings the freshly-added row; the row's ref scrolls it into view
  // inside the table's own scroll box.
  const [addNote, setAddNote] = useState<{
    rowKey: string;
    kindLabel: string;
    need: string;
  } | null>(null);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const scrollToNewOp = useRef(false);
  const newRowRef = useCallback((el: HTMLTableRowElement | null) => {
    if (!el || !scrollToNewOp.current) return;
    scrollToNewOp.current = false;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);
  // Timers auto-clear the banner + highlight; cleaned up on unmount / re-fire.
  useEffect(() => {
    if (!addNote) return undefined;
    const t1 = setTimeout(() => setFlashKey(null), 2500);
    const t2 = setTimeout(() => setAddNote(null), 5000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [addNote]);
  // The banner's words. The row is still looked up by its rowKey, so the banner
  // disappears if the row was removed before it timed out — but it names the row
  // by WHAT IT IS (Machining / QC / Outsource), not by a number, because an
  // unsaved row has none.
  const addNoteText = useMemo(() => {
    if (!addNote) return null;
    const idx = ops.findIndex((o) => o.rowKey === addNote.rowKey);
    if (idx < 0) return null;
    return `New ${addNote.kindLabel} operation added — ${addNote.need}, then Save.`;
  }, [addNote, ops]);

  // Read-only enriched columns + recent logs keyed by op id, so each editable
  // row shows the SAME live progress the view shows.
  const enrichedById = useMemo(() => new Map(enrichedOps.map((o) => [o.id, o])), [enrichedOps]);
  const logsByOp = useMemo(() => {
    const m = new Map<string, OpLog[]>();
    for (const l of logs) {
      const arr = m.get(l.jcOpId) ?? [];
      arr.push(l);
      m.set(l.jcOpId, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => b.logDate.localeCompare(a.logDate));
    return m;
  }, [logs]);

  const setOp = (key: string, patch: Partial<EditOp>): void => {
    setOps((prev) => prev.map((o) => (o.rowKey === key ? { ...o, ...patch } : o)));
  };

  // Picking a machine seeds the row's group from that machine's master group
  // when the Group box is still empty (SO Planning / Route Card parity).
  const onOpMachineChange = (op: EditOp, code: string): void => {
    const match = machines.find((m) => m.code.toUpperCase() === code.trim().toUpperCase());
    setOp(op.rowKey, {
      machineCode: code,
      ...(op.machineGroupId == null && match?.machineGroupId
        ? { machineGroupId: match.machineGroupId }
        : {}),
    });
  };

  // Picking a group narrows the row's machine list; a machine already picked that
  // is NOT in the new group is cleared, only when the mismatch is PROVEN.
  const onOpGroupChange = (op: EditOp, groupId: string | null): void => {
    const machine = op.machineCode ? machines.find((m) => m.code === op.machineCode) : undefined;
    const mismatch = groupId != null && machine != null && machine.machineGroupId !== groupId;
    setOp(op.rowKey, {
      machineGroupId: groupId,
      ...(mismatch ? { machineCode: '' } : {}),
    });
  };

  // Group is display-only and not stored, so an op opened for edit (incl. the RW
  // child JC) has an empty group even though its machine belongs to one. Read it
  // back off the master once the machine list is in, for rows with a machine but
  // no group yet — exactly as Route Card does.
  useEffect(() => {
    if (!machines.length) return;
    const fillGroup = (o: EditOp): EditOp => {
      if (o.opType !== 'process' || o.machineGroupId != null || !o.machineCode) return o;
      const m = machines.find((x) => x.code === o.machineCode);
      return m?.machineGroupId ? { ...o, machineGroupId: m.machineGroupId } : o;
    };
    setOps((prev) => {
      const next = prev.map(fillGroup);
      return next.some((o, i) => o !== prev[i]) ? next : prev;
    });
    // Nobody typed this, so it must not count as a change to undo.
    setOpenedOp((prev) => prev && fillGroup(prev));
  }, [machines]);

  // A swap must never displace a trailing system-added Final Inspection
  // (ADR-227): inspection is the end of the routing. The server strips that op
  // by id before comparing, so a routing posted with it out of last place is
  // either silently dropped ("Nothing changed to approve", approval gate ON) or
  // written as a card that ends on a machining step with no inspection (gate
  // OFF). The ⋯ menu does not offer the two swaps that would do it
  // (jc-edit-op-row.tsx); this is the same rule at the source, so a stale menu
  // cannot post one either. "Pinned" is the ONE predicate in
  // ../lib/jc-pinned-final-qc.ts, the same one the menu uses, so the menu and
  // the swap can no longer disagree: a QC op the person named themselves, and a
  // Final Inspection row they have only just typed (no id yet, so the server
  // would not treat it as its own), both still move freely.
  const moveOp = (i: number, dir: -1 | 1): void => {
    setOps((prev) => {
      const next = [...prev];
      const j = i + dir;
      if (j < 0 || j >= next.length) return prev;
      const lastIdx = next.length - 1;
      if (isPinnedFinalQcOp(next[lastIdx]!) && (i === lastIdx || j === lastIdx)) return prev;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  };
  // Taking a row OUT, with the same guard the swap has (ADR-227). The ⋯ menu
  // greys Remove on the trailing system-added Final Inspection, but the handler
  // used to filter out whatever index it was handed, so a stale menu or a forced
  // click built a routing the server only refuses at Save ("…cannot be removed
  // here") — leaving the form stuck on an error the person cannot undo without
  // reloading and losing their other edits. Same shared predicate as the menu
  // and the swap (../lib/jc-pinned-final-qc), applied to the committed list, so
  // there is one test of "is this the pinned inspection", not three.
  const removeOp = (i: number): void => {
    setOps((prev) => {
      if (endsWithPinnedFinalQc(prev) && i === prev.length - 1) return prev;
      return prev.filter((_, idx) => idx !== i);
    });
  };
  // Where a freshly added op belongs (ADR-227). A trailing system-added Final
  // Inspection must STAY last — inspection is the end of the routing, and
  // appending after it also tripped the "operations changed while you were
  // editing" error on Save. So the new row goes BEFORE it. Two exceptions, both
  // append at the end as before: a last op the shared predicate does not call
  // pinned (a QC op the person named themselves, or an unsaved row they typed —
  // otherwise the next add would go ABOVE their own new row), and a Final
  // Inspection that has already STARTED —
  // inserting above a started op renumbers it, which the server refuses
  // ("Cannot move Op N — it already has logged work."), and with the approval
  // gate ON that refusal lands on the approver, who cannot clear the request.
  // That second exception is now unreachable: `addOp` refuses outright when the
  // trailing inspection has started (the three Add buttons are off for the same
  // case), so no routing is ever built that appends after it. The branch stays
  // as the honest answer to "where would it go", not as a working path.
  const addOpInsertIndex = (
    list: ReadonlyArray<{ id?: string; opType: string; operation: string; hasStarted: boolean }>,
  ): number => {
    const last = list[list.length - 1];
    return endsWithPinnedFinalQc(list) && last && !last.hasStarted ? list.length - 1 : list.length;
  };
  // `besideKey` + `side` (the ⋯ menu's Add … Above / Below) put the new op right
  // above or below that one instead.
  const addOp = (kind: JcOpKind, besideKey?: string, side: JcAddSide = 'below'): void => {
    const offset = side === 'above' ? 0 : 1;
    if (besideKey !== undefined) {
      // The rule the menu greys with, again at the source.
      const row = ops.findIndex((o) => o.rowKey === besideKey);
      if (row < 0 || addAtBlockedReason(ops, row + offset, opFlow.data?.ops ?? [], row)) return;
    }
    // ADR-227: a routing whose trailing Final Inspection has LOGGED WORK has
    // nowhere left to put a new operation — before it renumbers a started op
    // ("Cannot move Op N — it already has logged work.") and after it displaces
    // the inspection, and both are hard server refusals the person cannot clear.
    // The three Add buttons are already off for exactly this case
    // (jc-edit-ops-table.tsx), which is what the person sees; this is the same
    // rule at the source, so a stale or forced click cannot build a routing that
    // can never be saved. Same condition, same shared predicate — the two cannot
    // drift apart.
    const last = ops[ops.length - 1];
    if (endsWithPinnedFinalQc(ops) && last?.hasStarted) return;
    const rowKey = nextEditOpRowKey();
    const newOp: EditOp = {
      rowKey,
      // OSP ops carry no machine (T32b); QC parks on the QC lane.
      machineGroupId: null,
      machineCode: '',
      operation: '',
      opType: kind,
      cycleTimeMin: 0,
      program: '',
      toolNo: '',
      toolDetails: '',
      qcRequired: kind === 'qc',
      outsourceVendorCode: '',
      outsourceCost: 0,
      hasStarted: false,
      available: 0,
    };
    setOps((prev) => {
      const row = prev.findIndex((o) => o.rowKey === besideKey);
      const at = row < 0 ? addOpInsertIndex(prev) : row + offset;
      return [...prev.slice(0, at), newOp, ...prev.slice(at)];
    });
    // Its pop-up opens at once: the row itself has nothing to type in.
    setOpenedOp(newOp);
    const kindLabel = kind === 'qc' ? 'QC' : kind === 'outsource' ? 'Outsource' : 'Machining';
    const need =
      kind === 'qc'
        ? 'pick the QC process'
        : kind === 'outsource'
          ? 'pick a vendor (and operation name)'
          : 'pick a machine and operation name';
    setFlashKey(rowKey);
    scrollToNewOp.current = true;
    // The note names the row by its rowKey, not by a position worked out here:
    // the insert point is computed inside the setOps updater (off `prev`), so a
    // number taken from the render-time `ops` goes stale the moment two adds
    // land in one tick (a double-click) — the second note repeated the first
    // one's Op number. The Op number is read off the committed list below.
    setAddNote({ rowKey, kindLabel, need });
  };

  const submitting = update.isPending;

  // "No QC directly after OSP" routing rule. Pairs already saved that way on
  // this JC are grandfathered so old cards stay editable; rework/repair
  // children skip the rule (the server appends their terminal QC itself). The
  // live hint above the ops list shows the same message Save / the API raise.
  const allowedPairs = useMemo(() => grandfatheredOspQcPairs(model.ops), [model.ops]);
  const startedIds = useMemo(
    () => new Set(model.ops.filter((o) => o.hasStarted).map((o) => o.id)),
    [model.ops],
  );
  const sequenceOpts = { recoveryKind: jc.recoveryKind, allowedPairs, startedIds };
  const opsSequenceHint = opsSequenceError(ops, sequenceOpts);
  const offenderIdx = opsSequenceOffender(ops, sequenceOpts);
  const offender = offenderIdx === null ? undefined : ops[offenderIdx];
  // Same conditions as Remove in the row's ⋯ menu (jc-edit-op-row.tsx).
  const canRemoveOffender =
    offender !== undefined &&
    !offender.hasStarted &&
    !(endsWithPinnedFinalQc(ops) && offenderIdx === ops.length - 1);

  // The Order Qty caps the server enforces on this card (service.ts
  // updateJobCardTx), stated in the cell; a typed qty that breaks one turns
  // Save off with the server's own words. PRO Qty only for the card's OWN
  // order — the server reads head.productionOrderId, not a parent's.
  const ownOrder =
    productionOrder && jc.productionOrderId && productionOrder.id === jc.productionOrderId
      ? productionOrder
      : null;
  const qtyRule = jcEditQtyRule({
    jcCode: jc.code,
    savedQty: model.orderQty,
    typedQty: orderQty.trim() === '' ? Number.NaN : Number(orderQty),
    proCode: ownOrder?.code ?? jc.productionOrderCode ?? null,
    proQty: ownOrder?.orderQty ?? null,
    completedQty: model.ops.reduce((m, o) => Math.max(m, o.completedQty), 0),
    issuedNetQty: jc.customerMaterial
      ? Math.max(0, jc.customerMaterial.issuedToJcQty - jc.customerMaterial.returnedToStoreQty)
      : 0,
  });

  const onSave = async (): Promise<void> => {
    // A refused save is explained on the page, so the pop-up must not cover it.
    setOpenedOp(null);
    // Same gates as the Save button — Ctrl+S cannot slip past them: saving,
    // an edit already waiting (or that check / the Production Order lookup
    // still loading), a stopped order, a qty the server would refuse.
    if (update.isPending || saveBlocked || stopped || qtyRule.error) return;
    setError(null);
    // Shared validation + payload build. Source/date/drawing/docs are carried
    // through from the model unchanged (edit here only touches header + ops).
    const result = buildJcWriteInput({
      isEdit: true,
      jcDate: model.jcDate,
      sourceType: model.sourceSoLineId ? 'so' : model.sourceJwLineId ? 'jw' : null,
      sourceLineId: model.sourceSoLineId ?? model.sourceJwLineId ?? null,
      itemCode,
      orderQty,
      priority,
      dueDate,
      drawingFilePath: model.drawingFilePath,
      remarks,
      // Carried through unchanged — this screen has no raw-material pickers, and
      // omitting them from the payload would blank the JC's grade/size on save.
      rawMaterialGradeId: model.rawMaterialGradeId,
      rawMaterialGradeText: model.rawMaterialGradeText,
      rawMaterialSizeId: model.rawMaterialSizeId,
      rawMaterialSizeText: model.rawMaterialSizeText,
      ops,
      // Existing QC docs already carry ids → filtered out of the write payload
      // (unchanged server-side); no new-doc upload on this screen.
      docs: model.qcDocs.map((d) => ({
        id: d.id,
        docType: d.docType,
        fileName: d.fileName,
        storagePath: d.storagePath,
        fileSize: d.fileSize,
      })),
      recoveryKind: jc.recoveryKind,
      allowedPairs,
      startedIds,
    });
    if (!result.ok) {
      if (result.error === opsSequenceHint) setSeqRefusals((n) => n + 1);
      else setError(result.error);
      return;
    }
    const payload = result.payload;
    // What the five editable header cells hold now, plus the routing as one
    // digest. The hook diffs this against the EDIT MODEL as it was loaded — the
    // same read these boxes were seeded from — and hands back only the keys that
    // moved.
    const current = {
      itemCode: payload.itemCode,
      orderQty: payload.orderQty,
      dueDate: payload.dueDate ?? null,
      priority: payload.priority,
      remarks: payload.remarks ?? null,
      ops: jcOpsDigest(payload.ops),
    };
    // Only a conflict on THIS save may fill these.
    freshModel.current = null;
    freshOps.current = null;
    try {
      const saved = await conflict.save(current, (changed, expectedUpdatedAt) => {
        // Only reached a second time after a 409. `base` is then the card's EDIT
        // MODEL as it is NOW, so a field this user did not touch is sent with the
        // OTHER person's value rather than the photograph the form opened with —
        // the merge, done here because the server writes the whole header in one
        // unguarded UPDATE (see the note on `freshModel` above). It must be the
        // edit model and not the detail read: `dueDate` on the detail read is
        // COALESCED with the SO / JW line's date, so merging from there would
        // write the ORDER's date into this card's own column and undo a
        // deliberate "clear it and inherit".
        const base = freshModel.current;
        const merged = { ...payload, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}) };
        if (base) {
          if (!('itemCode' in changed)) merged.itemCode = base.itemCode;
          if (!('orderQty' in changed)) merged.orderQty = base.orderQty;
          if (!('dueDate' in changed)) merged.dueDate = base.dueDate;
          if (!('priority' in changed)) merged.priority = base.priority;
          if (!('remarks' in changed)) merged.remarks = base.remarks;
          // The ops are NOT merged (ADR-226) — but if this user never touched
          // them, the other person's routing is what should stand, not ours.
          if (!('ops' in changed) && freshOps.current) merged.ops = freshOps.current;
        }
        return update.mutateAsync(merged);
      });
      // null = nothing on the header changed AND nothing else was sent; the user
      // has been told and nothing was written. Stay on the page.
      if (saved === null) return;
      if (isStagedResult(saved)) {
        // The edit-approval gate is on and this Job Card is live: nothing was
        // changed on the card — the edit is now waiting for approval. Say so,
        // then return to the status page (its fields now carry the chip).
        toast.ok('Sent for approval — your changes will apply once an approver signs off.');
        void queryClient.invalidateQueries({ queryKey: jobCardsKeys.detail(id) });
        exit.leave(goBack);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: jobCardsKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: opEntryKeys.all });
      // ADR-282 — say what the save did to the Route Card, as New Job Card does.
      if (saved.routeCardWriteBack) {
        toastRouteCardWriteBack(toast, saved.routeCardWriteBack, `Job Card ${jc.code} saved.`);
      } else {
        toast.ok(`Job Card ${jc.code} saved`);
      }
      exit.leave(goBack);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save Job Card. Try again.');
    }
  };

  // Ctrl+S runs the same Save as the bottom button. Always bound, so the
  // browser's "Save page as" never opens; onSave's own guard refuses while
  // Save is off.
  useSaveShortcut(() => void onSave());

  // Item Code → item name (dependent field): the saved item's name while the
  // box holds the saved code, else the picked item's from the search page.
  const typedCode = itemCode.trim().toUpperCase();
  const itemName =
    typedCode === model.itemCode.trim().toUpperCase()
      ? jc.itemName
      : (items.find((i) => i.code.toUpperCase() === typedCode)?.name ?? '');

  // Why Save is off, first reason first: a stopped order (the server refuses
  // every edit to its card), then an edit already waiting for approval, then a
  // typed Order Qty the server would refuse.
  const stoppedMessage =
    stopped && productionOrder
      ? `Production Order ${productionOrder.code} was short closed — no further work is allowed on Job Card ${jc.code}.`
      : undefined;
  const saveOffTitle =
    stoppedMessage ?? (hasPendingEdit ? PENDING_EDIT_MESSAGE : (qtyRule.error ?? undefined));
  // A refused save, or an Order Qty the server would refuse, may be about a
  // box inside the hidden details: open them so the person can see the box.
  const qtyError = qtyRule.error;
  useEffect(() => {
    if (factsCollapsed && (error || qtyError)) setFactsCollapsed(false);
  }, [factsCollapsed, error, qtyError, setFactsCollapsed]);
  const pendingNote = `${pendingCount} change${
    pendingCount === 1 ? '' : 's'
  } waiting for approval · Save is off until it is decided`;

  return (
    <div className="page-fill jc-detail jc-edit">
      {exit.dialog}
      <DetailHeader
        backLabel="Back"
        backTo="/job-cards"
        renderLink={(p) => <Link {...p} />}
        code={jc.code}
        // One header line, as on the detail page: code · page name · status.
        badges={
          <>
            <span className="panel-title">Edit Job Card</span>
            <JcStatusBadge status={jc.computedStatus} />
          </>
        }
        actions={
          factsCollapsed ? null : (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-expanded="true"
              title="Hide the Job Card details (the one-line summary stays)"
              onClick={() => setFactsCollapsed(true)}
            >
              ▴ Hide details
            </button>
          )
        }
      >
        {draft.band}
        <JcStoppedBanner order={productionOrder} />
        <RecoveryBanner jc={jc} />
        {factsCollapsed ? (
          // The summary shows what is TYPED in the hidden boxes (Item Code,
          // Order Qty, Due Date); its other figures are the saved card's.
          <JcFactStrip
            jc={{
              ...jc,
              itemCode: itemCode || jc.itemCode,
              itemName: itemName || jc.itemName,
              orderQty: Number(orderQty) || jc.orderQty,
              dueDate: dueDate || null,
            }}
            productionOrder={productionOrder}
            check={opFlow.data?.jobCardCheck}
            showJcNo={false}
            collapsed
            onShowDetails={() => setFactsCollapsed(false)}
            onTop={() => window.scrollTo({ top: 0 })}
          />
        ) : (
          <JcEditFactBlock
            jc={jc}
            productionOrder={productionOrder}
            drawing={drawingRef}
            onOpenDrawing={() => setDrawingPreviewOpen(true)}
            pendingChanges={pendingChanges}
            check={opFlow.data?.jobCardCheck}
            checkError={opFlow.isError}
            typedOrderQty={Number(orderQty)}
            itemName={itemName}
            qtyRule={qtyRule}
            fields={{
              // Stores the item CODE, exactly as before; the label comes from
              // the code itself so it survives the search page moving on.
              item: (
                <SearchableSelect
                  id="jc-edit-item"
                  value={items.find((i) => i.code.toUpperCase() === typedCode)?.id ?? null}
                  onChange={(pickedId) =>
                    setItemCode(items.find((i) => i.id === pickedId)?.code ?? '')
                  }
                  onSearch={setItemSearch}
                  loading={itemsFetching}
                  options={items.map((i) => ({ id: i.id, code: i.code, name: i.name }))}
                  valueLabel={itemCode || undefined}
                  selectedLabel={(o) => o.code ?? o.name}
                  placeholder="🔍 Search item code or name…"
                />
              ),
              dueDate: (
                <input
                  id="jc-edit-due"
                  type="date"
                  className="innovic-input jc-in-date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              ),
              priority: (
                <select
                  id="jc-edit-priority"
                  className="innovic-select jc-in-sel"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'normal' | 'high')}
                >
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                </select>
              ),
              orderQty: (
                <input
                  id="jc-edit-qty"
                  type="number"
                  min={1}
                  className="innovic-input jc-in-qty"
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                />
              ),
              remarks: (
                <textarea
                  id="jc-edit-remarks"
                  className="innovic-textarea"
                  rows={1}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              ),
            }}
          />
        )}
      </DetailHeader>
      {drawingPreviewOpen && drawing ? (
        <FilePreviewModal
          storagePath={drawing.path}
          kind="drawing"
          source={drawing.source}
          refCode={jc.code}
          onClose={() => setDrawingPreviewOpen(false)}
        />
      ) : null}

      {error && error !== opsSequenceHint ? <Banner tone="error">{error}</Banner> : null}
      {addNoteText ? <Banner tone="success">{addNoteText}</Banner> : null}
      {/* The live "no QC directly after OSP" hint — the same message Save and
          the API raise. */}
      {opsSequenceHint ? (
        <Banner key={`${seqRefusals}:${opsSequenceHint}`} tone="error" role="alert">
          <span>{opsSequenceHint}</span>
          {canRemoveOffender && offenderIdx !== null ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginLeft: 'var(--sp-2)' }}
              onClick={() => removeOp(offenderIdx)}
            >
              {/* The stored number when there is one, as the message uses. */}
              Remove Op {fmtOpSrNo(offender?.opSeq ?? offenderIdx + 1)}
            </button>
          ) : null}
        </Banner>
      ) : null}

      {/* The figure columns read the op flow: a failed read must not look like
          "nothing produced" (CLAUDE.md §22.2.8) — same words as the detail tab. */}
      {opFlow.isError ? (
        <Banner tone="error">
          {opFlow.error instanceof Error ? opFlow.error.message : 'Could not load the op qty flow.'}
        </Banner>
      ) : null}
      <JcEditOpsTable
        ops={ops}
        enrichedById={enrichedById}
        flowOps={opFlow.data?.ops ?? []}
        machines={machines}
        vendors={vendorOptions}
        flashKey={flashKey}
        newRowRef={newRowRef}
        onOpen={(key) => setOpenedOp(ops.find((o) => o.rowKey === key) ?? null)}
        onAdd={addOp}
        onMove={moveOp}
        onRemove={removeOp}
      />

      {opened && openedOp ? (
        <JcEditOpPopup
          op={opened}
          before={openedOp}
          enriched={opened.id ? enrichedById.get(opened.id) : undefined}
          flow={opFlow.data?.ops.find((f) => f.jcOpId === opened.id)}
          logs={opened.id ? (logsByOp.get(opened.id) ?? []).slice(0, 3) : []}
          pickers={{
            machines,
            machineOptions,
            machineGroupCodeById,
            onMachineSearch: setMachineSearch,
            vendorOptions,
            onVendorSearch: setVendorSearch,
            vendorsLoading: vendorsFetching,
          }}
          isPinnedFinalQc={endsWithPinnedFinalQc(ops) && openedIdx === ops.length - 1}
          isFirst={openedIdx === 0}
          isLast={openedIdx === ops.length - 1}
          onChange={(patch) => setOp(opened.rowKey, patch)}
          onMachineChange={(code) => onOpMachineChange(opened, code)}
          onGroupChange={(gid) => onOpGroupChange(opened, gid)}
          onOutsourceBalance={() => {
            setOpenedOp(null);
            setBalanceKey(opened.rowKey);
          }}
          onStep={(dir) => setOpenedOp(ops[openedIdx + dir] ?? openedOp)}
          onSave={() => void onSave()}
          onClose={() => setOpenedOp(null)}
        />
      ) : null}

      {balanceOp?.id ? (
        <OutsourceBalanceModal
          jcId={id}
          jcCode={model.code}
          opId={balanceOp.id}
          opSeq={enrichedById.get(balanceOp.id)?.opSeq ?? balanceIdx + 1}
          operation={balanceOp.operation}
          itemCode={itemCode}
          itemRevision={docDrawingRev(jc)}
          available={balanceOp.available}
          defaultVendorCode={balanceOp.outsourceVendorCode}
          onClose={() => setBalanceKey(null)}
          onDone={(qtyDone) => {
            setOp(balanceOp.rowKey, { available: Math.max(0, balanceOp.available - qtyDone) });
            const seq =
              (balanceOp.id ? enrichedById.get(balanceOp.id)?.opSeq : undefined) ?? balanceIdx + 1;
            toast.ok(`Outsource PR raised for ${qtyDone} pcs (Op ${fmtOpSrNo(seq)}).`);
            setBalanceKey(null);
          }}
        />
      ) : null}

      <FormActions
        note={
          hasPendingEdit ? (
            <span className="jc-edit-pend" role="status" title={PENDING_EDIT_MESSAGE}>
              {pendingNote}
            </span>
          ) : undefined
        }
      >
        <Link
          to="/job-cards/$id"
          params={{ id }}
          className="btn btn-ghost btn-sm"
          onClick={exit.allow}
        >
          Cancel
        </Link>
        {/* The wrapper carries the hover text: a disabled button gets none. */}
        <span title={saveOffTitle}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={submitting || saveBlocked || stopped || Boolean(qtyRule.error)}
            title={saveOffTitle}
            onClick={() => void onSave()}
          >
            {submitting ? (
              <>
                <Loader2 size={13} className="animate-spin" /> Saving…
              </>
            ) : (
              'Save Changes'
            )}
          </button>
        </span>
      </FormActions>
    </div>
  );
}
