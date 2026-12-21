// Configure-access modal — per-user permissions editor.
//
// This is now the ONLY place a user's role and PO approval limit are set.
// Both left User Management, which handles identity (name, email, password,
// phone, active) and nothing else. Role and limit are access decisions, and
// splitting them across two screens meant "what can this person do?" had two
// half-answers and no whole one.
//
// ADR-136: the role dropdown is gone. An admin picks a DEPARTMENT — "is this
// person in Design?" is a question the business can answer; "is this person a
// manager?" is not. Picking one seeds that department's tier at L3 Editor /
// Executor, and `users.role` is derived from the resulting access rather than
// chosen beside it, which is what stops the two contradicting each other.
// Changing the main department clears the old one and seeds the new; anything
// the admin added by hand below is left alone.
//
// Rebuilt for the (Tier + Department) model (0100). Layout is a single tight
// worksheet — a one-line header (user · home dept · PO limit · JSON clone), an
// access-level segmented control, then ONE department worksheet where each
// department carries its own tier segments AND, when expanded, its own
// form/feature checklist. The old design stacked "department tiers" and
// "form/feature extras" as two separate blocks; folding each department's tier
// and its forms into one collapsible group is what lets the whole matrix read
// top-to-bottom without hunting between two tables. Tier selection moved from a
// dropdown to segmented pills so a level is picked in one click and every
// available level is visible at once.
//
// Why tiers are one choice (segments), not four loose checkboxes: the checklist
// asks for one named level per department, and a level is a single choice. Four
// loose checkboxes per department would let an admin build "edit but not view",
// which is not a tier and cannot be enforced coherently downstream. The
// per-form checkboxes below the tier are EXTRAS on top of it — a right the tier
// already grants shows ticked and locked (grey), so it is obvious where it came
// from.
//
// On save: if the role changed, fire useUpdateUser FIRST (legacy L13996),
// then save the access matrix. Both succeed or modal stays open with error.
//
// ADR-226 / §20.4 — THIS BOX REFUSES, IT DOES NOT MERGE, and that is an owner
// decision, not a shortcut. `departments` and `forms` are single JSONB blocks
// replaced wholesale; merging two admins' partial matrices could produce a
// permission set NEITHER of them approved — the one domain where that is
// unacceptable. `clearDeptForms` below also deliberately wipes a department's
// per-page overrides when its tier changes, and a field-level diff would quietly
// stop doing that. So the save carries the version the box OPENED with, and when
// someone else got there first nothing is written: the orange notice names them,
// the stored matrix is reloaded, and the admin re-applies their change. The
// twelve other edit screens use `useEditConflict`, which retries; this one uses
// the same two primitives underneath it (`useOpenedVersion` + `useRecordWatch`)
// precisely so that it cannot.

import {
  ACCESS_DEPTS,
  ACCESS_FORMS,
  ACCESS_TIERS,
  MAIN_DEPT_DEFAULT_TIER,
  emptyFormPerms,
  isEditConflictCode,
  parseEditConflictDetails,
  priceStartTier,
  roleForAccess,
  saveUserAccessInputSchema,
  tierPermsForDept,
  type AccessDeptKey,
  type AccessFormPerms,
  type AccessTierKey,
  type UserAccess,
} from '@innovic/shared';
import { ChevronDown, ChevronRight, ClipboardPaste, Copy, Loader2 } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isDeleteTickForm, useMyAccess } from '@/lib/access-control';
import { useOpenedVersion } from '@/lib/use-opened-version';
import { useRecordWatch } from '@/lib/use-record-watch';
import { useUpdateUser, useUser } from '@/modules/users/api';
import { useFetchUserAccess, useSaveUserAccess, useUserAccess, useUserAccessList } from '../api';
import { roleLabel } from '@/lib/role-label';
import { Banner, Modal, useToast } from '@/ui/feedback';
import { SearchableSelect } from '@/ui/forms';
import { ActivityLogScope, Seg } from './activity-log-scope';

interface Props {
  userId: string;
  userName: string;
  onClose: () => void;
}

type FormPerms = AccessFormPerms;
type DeptTiers = Record<string, AccessTierKey>;
type Action = 'view' | 'entry' | 'advance' | 'edit' | 'approve' | 'price' | 'delete';
// The actions that have a per-page OFF switch. Delete (ADR-335) has none: no
// tier grants it, so there is nothing to switch off — it is only ever added.
type OffAction = Exclude<Action, 'delete'>;

/** One row of the Special Rights section — tick + label + hint. */
const SPECIAL_ROW: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 'var(--sp-3)',
  padding: 'var(--sp-2) var(--sp-3)',
  background: 'var(--bg2)',
};

// The seven checkbox columns, in display order. `advance` (ADR-231 — move a
// saved record to its next step) sits between Entry and Edit; `price`
// (can-see-money) sits after Approve; `delete` (ADR-335 — the 🗑 Delete tick)
// is last, and its box shows only on DELETE_TICK_FORMS rows.
const ACTIONS: readonly Action[] = [
  'view',
  'entry',
  'advance',
  'edit',
  'approve',
  'price',
  'delete',
];
// ADR-232: the write actions an L7 Auditor never holds, and the one reason shown
// on every box / tier switch that is locked because of it.
const AUDITOR_LOCKED_ACTIONS: readonly Action[] = ['entry', 'advance', 'edit', 'approve', 'delete'];
// ADR-335: only an L6 Super Admin may GIVE Delete; anyone may take it away.
const DELETE_LOCK_TITLE = 'Only a Super Admin can give Delete';
const AUDITOR_LOCK_TITLE = 'Auditor is view-only';

const NO_PERMS: FormPerms = {
  view: false,
  entry: false,
  advance: false,
  edit: false,
  approve: false,
  price: false,
  priceOff: false,
  viewOff: false,
  entryOff: false,
  advanceOff: false,
  editOff: false,
  approveOff: false,
  delete: false,
};

// The stored "OFF switch" field that backs each action's per-page removal.
// Ticking a tier-granted box off writes the matching flag; the resolver
// (effectiveFormPerms) subtracts it. Mirror of the long-standing priceOff.
const OFF_FIELD: Record<OffAction, keyof FormPerms> = {
  view: 'viewOff',
  entry: 'entryOff',
  advance: 'advanceOff',
  edit: 'editOff',
  approve: 'approveOff',
  price: 'priceOff',
};

// Departments where the single-toggle per-page OFF switches are live. Enabled
// only where BOTH are true: every write endpoint is server-gated
// (requireFormAccess), so "No create/edit/approve" is actually enforced; and the
// sidebar links + list/detail routes carry the Hide-page guard. Purchase / Store
// / QC / Production first (phase 1), then Sales / Planning / Design / Finance
// once their write endpoints were gated (phase 2). Tasks (owner 2026-10-30): its
// four pages (Task Board, Day Log, Alerts, Activity Log) are view-only rows whose
// "Hide page" is server-gated; without it here the tier-given View box is locked
// and the page could never be hidden. The only ACCESS_DEPTS not here are the
// non-form sections (reports, system).
const OFF_SWITCH_DEPTS: readonly string[] = [
  'tasks',
  'purchase',
  'store',
  'qc',
  'production',
  'sales',
  'planning',
  'design',
  'finance',
  'reports', // ADR-325: SO / JWSO Status is the first Reports page row; its Hide page works.
];

// One-word tier captions for the compact TIER legend in the worksheet header.
// The full labels ("Editor / Executor", "Department Admin") are too long for a
// single legend line; the fuller wording still shows on each segment's tooltip.
const TIER_SHORT: Record<string, string> = {
  L1: 'Viewer',
  L2: 'Entry',
  L3: 'Editor',
  L4: 'Approver',
  L5: 'Admin',
};

// Column template shared by the form checklist head and its rows so the
// View / Entry / Advance / Edit / Approve / See-Price columns line up under one
// another. Seven columns are sized to fit the modal width with NO horizontal
// scrollbar — the short-caption columns were trimmed to make room for Advance.
const FORM_GRID = '1fr 44px 44px 58px 44px 58px 58px 44px';

function roleBadgeClass(role: string): string {
  if (role === 'admin') return 'b-red';
  if (role === 'manager') return 'b-blue';
  if (role === 'operator') return 'b-amber';
  if (role === 'qc') return 'b-cyan';
  return 'b-grey';
}

const ACTION_COLOR: Record<Action, string> = {
  view: 'var(--blue)',
  entry: 'var(--amber)',
  advance: 'var(--amber2)',
  edit: 'var(--green)',
  approve: 'var(--purple)',
  price: 'var(--orange)',
  delete: 'var(--red)',
};

// Short column captions. `price` shows as "See ₹" so the money column reads at
// a glance without widening the table.
const ACTION_LABEL: Record<Action, string> = {
  view: 'View',
  entry: 'Entry',
  advance: 'Advance',
  edit: 'Edit',
  approve: 'Approve',
  price: 'See ₹',
  delete: '🗑 Delete',
};

const ACTION_HINT: Record<Action, string> = {
  view: 'View = see data',
  entry: 'Entry = create new records',
  advance:
    'Advance = move a saved record to its next step — close, short close, dispose, mark planned',
  edit: 'Edit = correct a saved record, or undo it (reverse, cancel)',
  approve: 'Approve = sign off / reject (never your own record)',
  price:
    'Can See Price = see rates, amounts, totals & costs on this form. ' +
    'Click a tier-granted tick to force money OFF for this one form.',
  delete:
    'May move this master to Trash — refused while it is used on any document. Only a Super Admin can give it.',
};

export function ConfigureAccessModal({ userId, userName, onClose }: Props): React.JSX.Element {
  const { data, isLoading, isError, error } = useUserAccess(userId);
  // Role + approval limit live on the user record, not the matrix row, so the
  // box loads both and saves both. Reading them here rather than taking them
  // as props keeps the modal correct after an inline edit elsewhere.
  const { data: userDetail } = useUser(userId);
  const save = useSaveUserAccess();
  const updateUser = useUpdateUser(userId);
  const toast = useToast();
  const fetchAccess = useFetchUserAccess();
  // §20.4 — the version the box OPENED with, captured once. Reading `data
  // .updatedAt` at save time instead would be worthless: a background refetch
  // (window focus, an invalidation) pulls in the other admin's newer stamp and
  // silently defeats the check, exactly as lib/use-opened-version.ts warns.
  const opened = useOpenedVersion(data?.updatedAt);
  // The live doorbell on this one `user_access` row, so a second admin saving is
  // announced while this box is open rather than discovered at Save.
  const watch = useRecordWatch({ table: 'user_access', id: data?.id });
  const announcedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!watch.changedByOther) {
      announcedFor.current = null;
      return;
    }
    if (announcedFor.current === userId) return; // once per user, not per event
    announcedFor.current = userId;
    toast.info(
      `Someone else just changed ${userName}'s access. Save will ask you to redo your change.`,
    );
  }, [watch.changedByOther, userId, userName, toast]);

  const [mainDept, setMainDept] = useState('');
  const [approvalLimit, setApprovalLimit] = useState('');
  const [fullAccess, setFullAccess] = useState(false);
  const [auditor, setAuditor] = useState(false);
  // "Can download drawing files" — a WHOLE-ACCOUNT switch, which is why it sits
  // up here with Full Access and Auditor and not in the per-form checklist
  // below. Drawings hang off sales orders, job cards, the item master and the
  // QC pages; as a per-page permission it would have to be set five times and
  // forgotten once.
  const [drawingDownload, setDrawingDownload] = useState(false);
  // ADR-289 — "Can print drawings": the same whole-account shape as download.
  const [drawingPrint, setDrawingPrint] = useState(false);
  // ADR-290 — "Drawing Release button". ADR-323: no longer shown or edited;
  // kept only so a save sends back the value it loaded.
  const [drawingRelease, setDrawingRelease] = useState(false);
  // "Undo chain" — whole-account tick: undo everything holding an SO / JWSO
  // line from one list. Only an L6 Super Admin may tick or untick it, so for
  // anyone else the box is read-only and a copy / paste keeps the loaded value.
  const [undoChain, setUndoChain] = useState(false);
  // ADR-345 — whose entries this person sees on the Activity Log page.
  const [activityLogAll, setActivityLogAll] = useState(false);
  const [activityLogUsers, setActivityLogUsers] = useState<string[]>([]);
  const myAccess = useMyAccess();
  const callerIsL6 = myAccess.data?.fullAccess === true;
  // Special Rights section fold. UI-only, never saved: opens unfolded every
  // time the box opens.
  const [specialOpen, setSpecialOpen] = useState(true);
  const [departments, setDepartments] = useState<DeptTiers>({});
  const [forms, setForms] = useState<Record<string, FormPerms>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Which department groups are open. UI-only — never saved. Seeded so the
  // departments a person actually has (a tier, or their home dept) start open
  // and the rest start folded, keeping the worksheet short on load.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // Set when the server refuses because this save would drop an admin. The
  // box asks, then resends with the flag; it is never sent speculatively.
  const [adminWarning, setAdminWarning] = useState<string | null>(null);
  // JSON matrix clone (AC-1 follow-up): export the current matrix / paste one
  // copied from another user. Replaces the legacy CSV user-import, which does
  // not fit the multi-tenant Supabase Auth model (see docs/PARITY/access-control.md).
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [copyFlash, setCopyFlash] = useState(false);
  // "Copy access from…": pick another user, their saved matrix is read with the
  // same per-user hook this box loads with, and poured into the form. Nothing
  // is saved until Save Access — exactly like Paste Access.
  const userList = useUserAccessList();
  const [copyFromId, setCopyFromId] = useState<string | null>(null);
  const copySource = useUserAccess(copyFromId);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  // "Discard changes?" — asked when the box is closed by ESC / the dim
  // background / × after anything was touched. An admin who set five
  // department tiers must not lose them to one mis-click.

  // Only the approval limit comes from the user record now — the role is
  // derived on save, never read back into an input.
  //
  // ADR-226 — seeded ONCE, when the record arrives. It used to re-run on every
  // change of `userDetail`, so a background refetch (window focus) that picked
  // up somebody else's edit silently retyped this box under the admin's hands,
  // with no save involved. That is the exact fault the ADR found on Plan edit and
  // User edit.
  const limitSeeded = useRef(false);
  useEffect(() => {
    if (!userDetail || limitSeeded.current) return;
    limitSeeded.current = true;
    setApprovalLimit(userDetail.approvalLimit ?? '');
  }, [userDetail]);

  // Seed once when the matrix loads. The server already normalises pre-0100
  // boolean dept values to a tier key, so nothing legacy reaches this state.
  //
  // ADR-226 — "once" is now enforced with a ref, for the same reason as the
  // approval limit above: this effect re-ran whenever `data` changed, so another
  // admin's save arriving on a background refetch wiped whatever tiers and boxes
  // this admin had set, with nothing on screen to say why. The ONLY deliberate
  // re-seed is the one in `onSave`'s conflict branch, which reloads the stored
  // matrix after telling the admin their save was refused.
  const matrixSeeded = useRef(false);
  const applyMatrix = useCallback((m: UserAccess): void => {
    setFullAccess(m.fullAccess);
    setAuditor(m.auditor);
    setDrawingDownload(m.drawingDownload);
    setDrawingPrint(m.drawingPrint);
    setDrawingRelease(m.drawingRelease);
    setUndoChain(m.undoChain);
    setActivityLogAll(m.activityLogAll);
    setActivityLogUsers(m.activityLogUsers);
    setMainDept(m.mainDept ?? '');
    const tiers = loadDeptTiers(m.departments);
    setDepartments(tiers);
    setForms(fillForms(m.forms));
    setExpanded(defaultExpanded(tiers, m.mainDept ?? ''));
  }, []);
  useEffect(() => {
    if (!data || matrixSeeded.current) return;
    matrixSeeded.current = true;
    applyMatrix(data);
  }, [data, applyMatrix]);

  // Load the picked user's matrix into the form once it arrives, then clear
  // the picker so the same person can be picked again after further edits.
  useEffect(() => {
    const src = copySource.data;
    if (!copyFromId || !src || src.userId !== copyFromId) return;
    setFullAccess(src.fullAccess);
    setAuditor(src.auditor);
    setDrawingDownload(src.drawingDownload);
    setDrawingPrint(src.drawingPrint);
    setDrawingRelease(src.drawingRelease);
    if (callerIsL6) setUndoChain(src.undoChain);
    // This person's own entries are always included, so their id is never listed.
    setActivityLogAll(src.activityLogAll);
    setActivityLogUsers(src.activityLogUsers.filter((id) => id !== userId));
    setMainDept(src.mainDept ?? '');
    const tiers = loadDeptTiers(src.departments);
    setDepartments(tiers);
    // ADR-335: only L6 may give Delete, so for anyone else a copy keeps the
    // Delete ticks this box already holds (same rule as Undo chain above).
    const copied = fillForms(src.forms);
    setForms((prev) => (callerIsL6 ? copied : keepDeleteTicks(copied, prev)));
    setExpanded(defaultExpanded(tiers, src.mainDept ?? ''));
    const who = userList.data?.items.find((u) => u.userId === copyFromId);
    setCopiedFrom(who?.userName ?? who?.userEmail ?? 'the selected user');
    setCopyFromId(null);
  }, [copyFromId, copySource.data, userList.data, callerIsL6, userId]);

  // "Standard" means neither of the two whole-account flags is on, so the
  // per-department tiers below are what count.
  const standard = !fullAccess && !auditor;
  const disabled = !standard;

  function setLevel(level: 'standard' | 'full' | 'auditor'): void {
    setFullAccess(level === 'full');
    setAuditor(level === 'auditor');
  }

  function toggleExpand(key: string): void {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Changing the main department moves the seeded tier with it: the old main
  // department is cleared, the new one is seeded at L3. Extras the admin set
  // by hand on OTHER departments are untouched — a Design person given Sales
  // view keeps that Sales view when they move to Production.
  function changeMainDept(next: string): void {
    setDepartments((prev) => {
      const out = { ...prev };
      if (mainDept) delete out[mainDept];
      if (next) out[next] = MAIN_DEPT_DEFAULT_TIER;
      return out;
    });
    // Both departments change tier here — the old home is dropped (→ None) and
    // the new one seeded at L3 — so clear both departments' per-page tweaks to
    // match the auto-refresh rule.
    if (mainDept && mainDept !== next) clearDeptForms(mainDept);
    if (next) clearDeptForms(next);
    setMainDept(next);
    // Open the newly-seeded department so its freshly-granted tier is visible.
    if (next) setExpanded((prev) => new Set(prev).add(next));
  }

  function setDeptTier(key: string, tier: AccessTierKey | ''): void {
    const tierChanged = (departments[key] ?? '') !== tier;
    setDepartments((prev) => {
      const next = { ...prev };
      if (tier === '') delete next[key];
      else next[key] = tier;
      return next;
    });
    // Auto-refresh the boxes: a real tier change wipes this department's per-page
    // tweaks so the checklist reflects the new tier cleanly (re-picking the same
    // tier changes nothing, so nothing is cleared).
    if (tierChanged) clearDeptForms(key);
    // Clearing the main department's own row by hand means it is no longer
    // their department. The server drops a main dept it holds no tier in
    // anyway; matching that here keeps the screen honest before Save.
    if (tier === '' && key === mainDept) setMainDept('');
  }

  // What the department tier alone already grants for a form. Money is asked
  // per department, not per tier: Sales / Purchase / Store / Finance see it
  // from L2, every other department only from L3.
  function tierPermsFor(deptKey: string): FormPerms {
    const t = departments[deptKey];
    if (!t) return NO_PERMS;
    return {
      ...tierPermsForDept(deptKey as AccessDeptKey, t),
      priceOff: false,
      viewOff: false,
      entryOff: false,
      advanceOff: false,
      editOff: false,
      approveOff: false,
      // ADR-335: no tier ever grants Delete — it is only the page's own tick.
      delete: false,
    };
  }

  // How many ticks in a department come from an EXTRA the admin added on top of
  // the tier (not from the tier itself). Drives the "+N" badge on the folded
  // department row so extras are visible without expanding.
  function deptExtraCount(deptKey: string): number {
    const base = tierPermsFor(deptKey);
    let n = 0;
    for (const f of ACCESS_FORMS) {
      if (f.dept !== deptKey) continue;
      const cur = forms[f.key] ?? NO_PERMS;
      const own: FormPerms = {
        view: cur.view || cur.entry || cur.advance || cur.edit || cur.approve,
        entry: cur.entry || cur.edit,
        advance: cur.advance || cur.edit,
        edit: cur.edit,
        approve: cur.approve,
        price: cur.price && !cur.priceOff,
        priceOff: cur.priceOff,
        viewOff: cur.viewOff,
        entryOff: cur.entryOff,
        advanceOff: cur.advanceOff,
        editOff: cur.editOff,
        approveOff: cur.approveOff,
        delete: cur.delete,
      };
      for (const a of ACTIONS) {
        // ADR-335: a Delete tick only counts on a page that offers the box.
        if (a === 'delete' && !isDeleteTickForm(f.key)) continue;
        const fromTier = fullAccess || (auditor && (a === 'view' || a === 'price')) || base[a];
        if (own[a] && !fromTier) n++;
      }
      // A per-page action switched OFF below the tier is a hand-made change too,
      // and the one easiest to forget — count each removed action (money hide
      // included).
      if (cur.priceOff) n++;
      if (cur.viewOff) n++;
      if (cur.entryOff) n++;
      if (cur.advanceOff) n++;
      if (cur.editOff) n++;
      if (cur.approveOff) n++;
    }
    return n;
  }

  // One click on one box. Two worlds meet here:
  //
  // 1. The box's action is GRANTED BY THE TIER (or it is the money column, which
  //    has always worked this way). Then the click is a per-page SUBTRACTION:
  //    flip the OFF switch. Ticked→unticked writes the flag (removed for this
  //    page); unticked→ticked clears it (back to the tier). This is the
  //    single-toggle behaviour rolling out on Purchase — the box just means
  //    "allowed here?", and the resolver works out it is a removal.
  //
  // 2. The tier does NOT grant it. Then the click is the classic ADDITIVE grant,
  //    with the stored cascade: Entry ⇒ View, Advance ⇒ View,
  //    Edit ⇒ View+Entry+Advance, Approve ⇒ View. Entry does NOT give Advance
  //    (ADR-231): creating a paper is not the same right as finishing one.
  //    Approve never implies Edit — an approver who can also rewrite the document
  //    is not a separate pair of eyes.
  function toggleAction(key: string, action: Action, tierGrants: boolean): void {
    setForms((prev) => {
      const cur = prev[key] ?? { ...NO_PERMS };
      const next: FormPerms = { ...cur };

      // ── ADR-335: the 🗑 Delete tick. No tier grants it, so it is always the
      // additive World 2 shape; ticking it gives View (a page you cannot open
      // offers no Delete button). Only an L6 caller may tick it on — the box is
      // disabled otherwise — but anyone may take it off.
      if (action === 'delete') {
        next.delete = !cur.delete;
        if (next.delete) next.view = true;
        return { ...prev, [key]: next };
      }

      // ── World 1: subtract a tier-granted action for this one page ──
      if (tierGrants) {
        const offK = OFF_FIELD[action];
        const turningOff = !cur[offK];
        next[offK] = turningOff;
        // Clear any now-redundant additive grant of the same action so the
        // stored row reads cleanly (the tier already grants it).
        if (turningOff) {
          if (action === 'price') next.price = false;
          else next[action] = false;
        }
        return { ...prev, [key]: next };
      }

      // ── World 2: additive grant above the tier (unchanged) ──
      if (action === 'view') {
        next.view = !cur.view;
      } else if (action === 'entry') {
        next.entry = !cur.entry;
        if (next.entry) next.view = true;
      } else if (action === 'advance') {
        next.advance = !cur.advance;
        if (next.advance) next.view = true;
      } else if (action === 'edit') {
        next.edit = !cur.edit;
        if (next.edit) {
          next.view = true;
          next.entry = true;
          next.advance = true;
        }
      } else if (action === 'approve') {
        next.approve = !cur.approve;
        if (next.approve) next.view = true;
      } else {
        next.price = !cur.price;
      }
      return { ...prev, [key]: next };
    });
  }

  // Auto-refresh: the department tier is the source of truth, and per-page ticks
  // are only tweaks on top of the CURRENT tier. So whenever a department's tier
  // changes — up, down, or to None — that department's per-page overrides are
  // wiped and every box snaps back to exactly what the new tier gives. Changing
  // the tier IS the reset; there is no manual reset control. (Only fires on an
  // in-modal tier change, so an already-saved matrix still shows its stored
  // overrides on load until the admin next touches that department's tier.)
  function clearDeptForms(deptKey: string): void {
    setForms((prev) => {
      const next = { ...prev };
      for (const f of ACCESS_FORMS) {
        if (f.dept === deptKey) next[f.key] = { ...NO_PERMS };
      }
      return next;
    });
  }

  // Export the current matrix as a pretty JSON string + copy to clipboard.
  function handleCopyJson(): void {
    const payload = {
      fullAccess,
      auditor,
      drawingDownload,
      drawingPrint,
      drawingRelease,
      undoChain,
      activityLogAll,
      activityLogUsers,
      mainDept: mainDept || null,
      departments,
      forms,
    };
    // confirmAdminChange is an action, not part of a matrix — never cloned.
    const text = JSON.stringify(payload, null, 2);
    void navigator.clipboard?.writeText(text).then(
      () => {
        setCopyFlash(true);
        window.setTimeout(() => setCopyFlash(false), 1800);
      },
      () => {
        // Clipboard blocked — fall back to opening the paste box pre-filled so
        // the admin can copy manually.
        setImportText(text);
        setShowImport(true);
      },
    );
  }

  // Parse + validate a pasted matrix and load it into the editor (not saved
  // until the admin clicks Save Access). Unknown form keys are ignored; every
  // known key is filled so the table renders fully. A matrix copied before
  // 0100 still parses — `auditor` and `approve` default to false, and boolean
  // dept values are read as L1.
  function handleApplyJson(): void {
    setImportError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      setImportError('Not valid JSON.');
      return;
    }
    const result = saveUserAccessInputSchema.safeParse(parsed);
    if (!result.success) {
      setImportError(
        'JSON does not match the access-matrix shape (fullAccess / auditor / departments / forms).',
      );
      return;
    }
    const m = result.data;
    setFullAccess(m.fullAccess);
    setAuditor(m.auditor);
    setDrawingDownload(m.drawingDownload);
    setDrawingPrint(m.drawingPrint);
    setDrawingRelease(m.drawingRelease);
    // A matrix copied before 0266 has no undoChain key; the schema would
    // default it to false and silently untick the person. Keep it then.
    const pastedUndo = (parsed as { undoChain?: unknown } | null)?.undoChain;
    if (callerIsL6 && typeof pastedUndo === 'boolean') setUndoChain(pastedUndo);
    // Copied before ADR-345: no keys, so the current choice stays.
    if (m.activityLogAll !== undefined) setActivityLogAll(m.activityLogAll);
    if (m.activityLogUsers) setActivityLogUsers(m.activityLogUsers.filter((id) => id !== userId));
    setMainDept(m.mainDept ?? '');
    const tiers = loadDeptTiers(m.departments);
    setDepartments(tiers);
    // ADR-335: a pasted matrix cannot give Delete unless the caller is L6.
    const pasted = fillForms(m.forms);
    setForms((prev) => (callerIsL6 ? pasted : keepDeleteTicks(pasted, prev)));
    setExpanded(defaultExpanded(tiers, m.mainDept ?? ''));
    setShowImport(false);
    setImportText('');
  }

  async function onSave(confirmAdminChange = false): Promise<void> {
    setSubmitError(null);
    if (!confirmAdminChange) setAdminWarning(null);
    try {
      // The approval limit is a user-record field, so it still goes through
      // updateUser — but it is written AFTER the matrix, never before.
      //
      // ADR-226 review finding. It used to go first, in its own transaction with
      // no version token of its own. So when the matrix save was then refused
      // (someone else had saved this person's access a second earlier), the 409
      // branch below told the admin "Nothing was saved" while the Approval Limit
      // had ALREADY COMMITTED: ₹50,000 → ₹2,00,000 stayed, the admin closed the
      // box believing nothing happened, and nobody believed they had granted it.
      // Ordering it last makes that message true — on a refused matrix save the
      // limit is not touched at all. Nothing depends on the order: the role is
      // derived server-side from the matrix, not from the limit.
      const trimmedLimit = approvalLimit.trim();
      const parsedLimit = trimmedLimit === '' ? null : Number(trimmedLimit);
      const limitChanged = userDetail ? trimmedLimit !== (userDetail.approvalLimit ?? '') : false;
      // The role is NOT sent — saveUserAccess derives it from this same
      // access, in one transaction, so the two can never drift apart.
      const savedAccess = await save.mutateAsync({
        userId,
        input: {
          fullAccess,
          auditor,
          drawingDownload,
          drawingPrint,
          drawingRelease,
          undoChain,
          activityLogAll,
          activityLogUsers,
          mainDept: mainDept || null,
          confirmAdminChange,
          departments,
          forms,
          // §20.4 — refuse rather than overwrite a matrix that moved since this
          // box opened. Undefined only for a person who has no access row yet,
          // and then there is nothing to overwrite.
          ...(opened.expected() ? { expectedUpdatedAt: opened.expected() } : {}),
        },
      });
      // The matrix is stored, so the version this box holds has moved on. Record
      // it before anything else can fail: the box stays open on a failed limit
      // write below, and without this the admin's next Save would be refused as
      // a clash with their own save.
      opened.saved(savedAccess.updatedAt);
      if (limitChanged) {
        try {
          await updateUser.mutateAsync({
            approvalLimit: parsedLimit !== null && Number.isNaN(parsedLimit) ? null : parsedLimit,
          });
        } catch (limitError) {
          // The boxes ARE saved and the limit is not. Say exactly that and keep
          // the box open — the opposite failure to the one above, and just as
          // dishonest if reported as a plain "could not save".
          watch.acknowledge();
          setSubmitError(
            `${userName}'s access boxes were saved, but the Approval Limit was not: ` +
              `${limitError instanceof Error ? limitError.message : 'the save failed'}. ` +
              `Set the limit again and press Save.`,
          );
          return;
        }
      }
      watch.acknowledge(); // our own save rang the doorbell; swallow it
      toast.ok(`${userName}'s access saved`);
      onClose();
    } catch (e) {
      // ADR-226 — someone else saved this person's access first. NOTHING was
      // written. Say who, reload the stored matrix (the seed effect above
      // re-fills every box from it) and let this admin re-apply their change —
      // the one screen where a merge could produce a permission set neither
      // admin approved.
      if (isEditConflictCode((e as { code?: unknown } | null)?.code)) {
        const details = parseEditConflictDetails((e as { details?: unknown }).details);
        const who = details?.changedByName ?? 'Another admin';
        toast.show(
          `${who} changed ${userName}'s access while this box was open. Nothing was saved — ` +
            `the boxes below now show what is stored. Please make your change again.`,
          { kind: 'warn' },
        );
        try {
          const fresh = await fetchAccess(userId);
          applyMatrix(fresh); // the boxes now show what is STORED
          opened.saved(fresh.updatedAt);
        } catch {
          // The re-read failed (offline, or the row went). Leave the box as it
          // is and let the next Save answer; nothing has been written either way.
        }
        watch.acknowledge();
        return;
      }
      const msg = e instanceof Error ? e.message : 'Could not save access settings. Try again.';
      // The server refuses an admin demotion once, with the reason. Surface it
      // as a question rather than an error — the admin may well have meant it.
      if (msg.includes('is an admin')) setAdminWarning(msg);
      else setSubmitError(msg);
    }
  }

  // What role this access will be saved as. Shown, not chosen — the old
  // "tier exceeds role" warning is gone because that contradiction can no
  // longer occur: the role now follows the tiers instead of capping them.
  const derivedRole = roleForAccess({ fullAccess, auditor, departments });
  const grantedCount = Object.keys(departments).length;
  const tierLegend = ACCESS_TIERS.map((t) => `${t.key} ${TIER_SHORT[t.key] ?? t.label}`).join(
    ' · ',
  );

  // Dirty = the form differs from what was loaded. Compared as JSON of the
  // same fields the seed effects fill, so opening and closing untouched never
  // asks.
  const loadedSnapshot = useMemo(
    () =>
      data
        ? JSON.stringify({
            mainDept: data.mainDept ?? '',
            approvalLimit: userDetail?.approvalLimit ?? '',
            fullAccess: data.fullAccess,
            auditor: data.auditor,
            drawingDownload: data.drawingDownload,
            drawingPrint: data.drawingPrint,
            drawingRelease: data.drawingRelease,
            undoChain: data.undoChain,
            activityLogAll: data.activityLogAll,
            activityLogUsers: data.activityLogUsers,
            departments: loadDeptTiers(data.departments),
            forms: fillForms(data.forms),
          })
        : null,
    [data, userDetail],
  );
  const dirty =
    loadedSnapshot !== null &&
    JSON.stringify({
      mainDept,
      approvalLimit,
      fullAccess,
      auditor,
      drawingDownload,
      drawingPrint,
      drawingRelease,
      undoChain,
      activityLogAll,
      activityLogUsers,
      departments,
      forms,
    }) !== loadedSnapshot;

  // Special Rights head: count + folded summary. L6 holds all three.
  const hasDownload = fullAccess || drawingDownload;
  const hasPrint = fullAccess || drawingPrint;
  const hasUndo = fullAccess || undoChain;
  const specialGiven = [hasDownload, hasPrint, hasUndo].filter(Boolean).length;
  const specialSummary = `Download ${hasDownload ? '✓' : '—'} · Print ${hasPrint ? '✓' : '—'} · Undo chain ${hasUndo ? '✓' : '—'}`;
  const undoChainLocked = fullAccess || !callerIsL6;

  return (
    <Modal
      title="Access Control"
      onClose={onClose}
      // The Modal's own question, but only while the form really differs from
      // what was loaded: opening a tab or undoing a tick is not a change.
      confirmExit={dirty}
      bodyStyle={{ padding: 0 }}
      footer={
        isLoading || isError ? undefined : (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={save.isPending || updateUser.isPending}
              onClick={() => void onSave(false)}
            >
              {save.isPending || updateUser.isPending ? (
                <>
                  <Loader2 className="inline h-3 w-3 animate-spin" /> Saving…
                </>
              ) : (
                'Save Access'
              )}
            </button>
          </>
        )
      }
    >
      <div>
        {/* ── Header strip: user · role · home dept · PO limit · JSON clone ── */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--sp-3)',
            flexWrap: 'wrap',
            padding: '10px 14px',
            borderBottom: '1px solid var(--border)',
            background: 'linear-gradient(180deg, var(--bg3), var(--bg2))',
            position: 'sticky',
            top: 0,
            zIndex: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)' }}>
            <span className="fw-700" style={{ fontSize: 'var(--fs-sm)' }}>
              {userName}
            </span>
            <span
              className={`badge ${roleBadgeClass(derivedRole)}`}
              title="System role — worked out from the departments below, not chosen. This role decides what the user may do."
            >
              {roleLabel(derivedRole)}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--sp-3)',
              marginLeft: 'auto',
              flexWrap: 'wrap',
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="form-label" style={{ margin: 0, whiteSpace: 'nowrap' }}>
                Home Dept
              </span>
              <select
                className="innovic-select"
                value={mainDept}
                disabled={disabled}
                onChange={(e) => changeMainDept(e.target.value)}
                style={{
                  fontSize: 'var(--fs-sm)',
                  fontWeight: 700,
                  width: 130,
                  padding: '5px 8px',
                }}
              >
                <option value="">— none —</option>
                {ACCESS_DEPTS.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
              <span className="text3" style={{ fontSize: 'var(--fs-xs)', whiteSpace: 'nowrap' }}>
                (sets L3)
              </span>
            </label>

            {/* Moved here from User Management: the PO approval ceiling is an
                approval right, and approval is an Access Control action now. */}
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="form-label" style={{ margin: 0, whiteSpace: 'nowrap' }}>
                PO Limit ₹
              </span>
              <input
                className="innovic-input"
                type="number"
                min={0}
                step={1000}
                autoComplete="off"
                placeholder="e.g. 100000"
                disabled={fullAccess}
                value={approvalLimit}
                onChange={(e) => setApprovalLimit(e.target.value)}
                title={
                  fullAccess
                    ? 'Super Admin approves any amount.'
                    : 'Blank = use the company limit from System Settings → Approvals.'
                }
                style={{ fontSize: 'var(--fs-sm)', width: 110, padding: '5px 8px' }}
              />
            </label>

            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <div
                title="Load another user's saved access into this form. Nothing is saved until Save Access."
                style={{ width: 200 }}
              >
                <SearchableSelect
                  ariaLabel="Copy access from another user"
                  value={copyFromId}
                  disabled={Boolean(copyFromId) && !copySource.isError}
                  clearable
                  placeholder="Copy access from…"
                  options={(userList.data?.items ?? [])
                    .filter((u) => u.userId !== userId)
                    .map((u) => ({
                      id: u.userId,
                      name: `${u.userName ?? u.userEmail}${u.isActive ? '' : ' (inactive)'}`,
                    }))}
                  onChange={(id) => {
                    setCopiedFrom(null);
                    setCopyFromId(id);
                  }}
                />
              </div>
              {copiedFrom ? (
                <span className="badge b-amber" role="status">
                  Loaded from {copiedFrom} — Save to keep
                </span>
              ) : null}
              {copySource.isError && copyFromId ? (
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--red2)' }}>
                  Could not load that user&apos;s access. Try again.
                </span>
              ) : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyJson}>
                <Copy size={13} /> {copyFlash ? 'Copied ✓' : 'Copy Access'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setShowImport((v) => !v);
                  setImportError(null);
                }}
              >
                <ClipboardPaste size={13} /> Paste Access
              </button>
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="empty-state" style={{ padding: 40 }}>
            <Loader2 className="inline h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : isError ? (
          <div className="empty-state" style={{ padding: 40, color: 'var(--red2)' }}>
            {error instanceof Error ? error.message : 'Could not load access settings. Try again.'}
          </div>
        ) : (
          <div style={{ padding: 14 }}>
            {showImport ? (
              <div
                style={{
                  marginBottom: 14,
                  padding: 'var(--sp-3)',
                  background: 'var(--bg3)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius2)',
                }}
              >
                <div className="text3" style={{ fontSize: 'var(--fs-xs)', marginBottom: 6 }}>
                  Clone permissions from another user — copy there, paste here, then Save.
                </div>
                <textarea
                  className="innovic-input"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder='{"fullAccess":false,"auditor":false,"mainDept":"design","departments":{"design":"L3"},"forms":{...}}'
                  rows={5}
                  style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 'var(--fs-xs)' }}
                />
                {importError ? (
                  <div style={{ marginTop: 6, color: 'var(--red2)', fontSize: 'var(--fs-xs)' }}>
                    {importError}
                  </div>
                ) : null}
                <div
                  style={{
                    marginTop: 'var(--sp-2)',
                    display: 'flex',
                    justifyContent: 'flex-end',
                    gap: 6,
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setShowImport(false);
                      setImportError(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleApplyJson}
                    disabled={!importText.trim()}
                    title={!importText.trim() ? 'Paste the access text first' : undefined}
                  >
                    Apply to editor
                  </button>
                </div>
              </div>
            ) : null}

            {/* ── Access level: Standard / L6 / L7 ── */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--sp-3)',
                flexWrap: 'wrap',
                marginBottom: 14,
              }}
            >
              <span className="form-label" style={{ margin: 0 }}>
                Access Level
              </span>
              <Seg
                value={standard ? 'standard' : fullAccess ? 'full' : 'auditor'}
                onChange={(v) => setLevel(v as 'standard' | 'full' | 'auditor')}
                options={[
                  // No tooltips: the side text below already says what each level does.
                  { value: 'standard', label: 'Standard' },
                  { value: 'full', label: 'L6 Super Admin' },
                  { value: 'auditor', label: 'L7 Auditor' },
                ]}
              />
              <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
                {standard
                  ? 'Set a tier per department below'
                  : fullAccess
                    ? 'Everything, everywhere — the worksheet below is ignored'
                    : 'Reads every department, writes nothing'}
              </span>
              <span
                className="text3"
                style={{ fontSize: 'var(--fs-xs)', marginLeft: 'auto', fontFamily: 'var(--mono)' }}
              >
                {grantedCount} of {ACCESS_DEPTS.length} departments granted
              </span>
            </div>

            {/* ── Special Rights: the per-person ticks, in one foldable section ──
                Whole-account switches, not part of any department tier. Each is
                ticked and locked for L6, because Full Access already grants it
                and an unticked box beside "everything, everywhere" reads as a
                contradiction. L7 Auditor is NOT implied — reading every
                department is one decision, keeping the company's drawings or
                printing them (ADR-289) is another, and has to be ticked on
                purpose. Undo chain can only be changed by an L6 Super Admin. */}
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius2)',
                overflow: 'hidden',
                marginBottom: 'var(--sp-4)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 'var(--sp-3)',
                  padding: '6px 12px',
                  background: 'var(--bg3)',
                  borderBottom: specialOpen ? '1px solid var(--border2)' : undefined,
                }}
              >
                <span style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>Special Rights</span>
                <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
                  Ticks for this one person. Not part of any department tier.
                </span>
                <span
                  className="text3"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    marginLeft: 'auto',
                    fontFamily: 'var(--mono)',
                  }}
                >
                  {specialGiven} of 3 given
                </span>
                {!specialOpen ? (
                  <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
                    {specialSummary}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-expanded={specialOpen}
                  aria-controls="ac-special-rights"
                  onClick={() => setSpecialOpen((v) => !v)}
                >
                  {specialOpen ? '▾ Hide' : '▸ Show'}
                </button>
              </div>
              {specialOpen ? (
                <div id="ac-special-rights">
                  <div style={SPECIAL_ROW}>
                    <input
                      id="ac-drawing-download"
                      type="checkbox"
                      checked={fullAccess || drawingDownload}
                      disabled={fullAccess}
                      onChange={(e) => setDrawingDownload(e.target.checked)}
                      style={{ marginTop: 'var(--sp-0)' }}
                    />
                    <div>
                      <label
                        htmlFor="ac-drawing-download"
                        style={{
                          fontSize: 'var(--fs-sm)',
                          fontWeight: 700,
                          cursor: fullAccess ? 'default' : 'pointer',
                        }}
                      >
                        Can download drawing files
                      </label>
                      <div
                        className="text3"
                        style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-0)' }}
                      >
                        {fullAccess
                          ? 'Included in L6 Super Admin — everyone at this level can save drawings.'
                          : 'Everyone can view drawings. Only ticked users can save a copy — every view and download is logged.'}
                      </div>
                    </div>
                  </div>
                  <div style={{ ...SPECIAL_ROW, borderTop: '1px solid var(--border)' }}>
                    <input
                      id="ac-drawing-print"
                      type="checkbox"
                      checked={fullAccess || drawingPrint}
                      disabled={fullAccess}
                      onChange={(e) => setDrawingPrint(e.target.checked)}
                      style={{ marginTop: 'var(--sp-0)' }}
                    />
                    <div>
                      <label
                        htmlFor="ac-drawing-print"
                        style={{
                          fontSize: 'var(--fs-sm)',
                          fontWeight: 700,
                          cursor: fullAccess ? 'default' : 'pointer',
                        }}
                      >
                        Drawing Print button
                      </label>
                      <div
                        className="text3"
                        style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-0)' }}
                      >
                        {fullAccess
                          ? 'Included in L6 Super Admin — everyone at this level sees the Print button on the drawing page.'
                          : "Shows the Print button on the drawing page; every print from it is logged. A PDF opened in the browser can still be printed from the browser's own viewer."}
                      </div>
                    </div>
                  </div>
                  <div style={{ ...SPECIAL_ROW, borderTop: '1px solid var(--border)' }}>
                    <input
                      id="ac-undo-chain"
                      type="checkbox"
                      checked={fullAccess || undoChain}
                      disabled={undoChainLocked}
                      onChange={(e) => setUndoChain(e.target.checked)}
                      style={{ marginTop: 'var(--sp-0)' }}
                    />
                    <div>
                      <label
                        htmlFor="ac-undo-chain"
                        style={{
                          fontSize: 'var(--fs-sm)',
                          fontWeight: 700,
                          cursor: undoChainLocked ? 'default' : 'pointer',
                        }}
                      >
                        Undo chain
                      </label>
                      <div
                        className="text3"
                        style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-0)' }}
                      >
                        {fullAccess
                          ? 'Included in L6 Super Admin — everyone at this level can undo the whole chain.'
                          : !callerIsL6
                            ? 'Only an L6 Super Admin can tick or untick this.'
                            : 'Lets this person undo everything holding an SO / JWSO line from one list, in one go. Every use is logged.'}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* ADR-323 — no Drawing Release switch any more: Verify is the
                Drawing Register Approve tick. The saved value is carried
                through untouched (drawingRelease above), only not shown. */}

            {/* ── Department worksheet ── */}
            <div
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius2)',
                overflow: 'hidden',
                opacity: disabled ? 0.55 : 1,
              }}
            >
              {/* Column header — DEPARTMENT | TIER (legend) | EXTRA */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 'var(--sp-3)',
                  padding: '6px 12px',
                  background: 'var(--bg3)',
                  borderBottom: '1px solid var(--border2)',
                }}
              >
                <span
                  className="mono"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    letterSpacing: '0.08em',
                    color: 'var(--text3)',
                    minWidth: 190,
                  }}
                >
                  Department
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    letterSpacing: '0.06em',
                    color: 'var(--text3)',
                    flex: 1,
                  }}
                >
                  Tier — {tierLegend}
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    letterSpacing: '0.08em',
                    color: 'var(--text3)',
                  }}
                >
                  Extra
                </span>
              </div>

              {ACCESS_DEPTS.map((d) => {
                const tier = departments[d.key] ?? '';
                const isMain = d.key === mainDept;
                const isOpen = expanded.has(d.key);
                const extras = deptExtraCount(d.key);
                const deptForms = ACCESS_FORMS.filter((f) => f.dept === d.key);
                return (
                  <div key={d.key} style={{ borderTop: '1px solid var(--border)' }}>
                    {/* Department row: caret + name + tier segments + extra */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 'var(--sp-3)',
                        padding: '7px 12px',
                        background: 'var(--bg2)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpand(d.key)}
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${d.label}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          minWidth: 190,
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          padding: 0,
                          textAlign: 'left',
                        }}
                      >
                        {isOpen ? (
                          <ChevronDown size={14} color="var(--text3)" />
                        ) : (
                          <ChevronRight size={14} color="var(--text3)" />
                        )}
                        <span style={{ color: d.color, fontWeight: 700, fontSize: 'var(--fs-sm)' }}>
                          {d.label}
                        </span>
                        {isMain ? (
                          <span
                            className="tag"
                            style={{ color: 'var(--amber2)', background: 'var(--amber3)' }}
                          >
                            Home
                          </span>
                        ) : null}
                      </button>

                      <div style={{ flex: 1 }}>
                        <Seg
                          value={tier}
                          onChange={(v) => setDeptTier(d.key, v as AccessTierKey | '')}
                          disabled={disabled}
                          // ADR-232: an L7 Auditor writes nothing, whatever
                          // tier is stored — say so on the locked switches.
                          options={[
                            {
                              value: '',
                              label: 'None',
                              title: auditor ? AUDITOR_LOCK_TITLE : 'No access to this department.',
                            },
                            ...ACCESS_TIERS.map((t) => ({
                              value: t.key,
                              label: t.key,
                              title: auditor
                                ? AUDITOR_LOCK_TITLE
                                : `${t.key} ${t.label} — ${t.hint}`,
                            })),
                          ]}
                        />
                      </div>

                      <span
                        className="mono"
                        style={{
                          fontSize: 'var(--fs-xs)',
                          fontWeight: 700,
                          minWidth: 26,
                          textAlign: 'right',
                          color: extras > 0 ? 'var(--blue)' : 'var(--text3)',
                        }}
                        title={
                          extras > 0
                            ? `${extras} extra right(s) on top of the tier`
                            : 'No extras beyond the tier'
                        }
                      >
                        {extras > 0 ? `+${extras}` : '—'}
                      </span>
                    </div>

                    {/* Form / feature checklist for this department */}
                    {isOpen ? (
                      <div
                        style={{ background: 'var(--bg3)', borderTop: '1px solid var(--border)' }}
                      >
                        {/* Money starts at a different level depending on the
                            department, so say which one applies here rather
                            than making the admin remember the rule. */}
                        <div
                          style={{
                            padding: '5px 12px 5px 30px',
                            fontSize: 'var(--fs-xs)',
                            color: 'var(--text3)',
                            borderBottom: '1px solid var(--border)',
                          }}
                        >
                          <span style={{ color: 'var(--orange2)', fontWeight: 700 }}>
                            ₹ from {priceStartTier(d.key)}
                          </span>
                          {OFF_SWITCH_DEPTS.includes(d.key) ? (
                            <>
                              {' · '}
                              <span style={{ color: 'var(--text2)', fontWeight: 700 }}>
                                grey dot
                              </span>{' '}
                              = switched off{' · '}
                              <span style={{ color: 'var(--blue)', fontWeight: 700 }}>
                                blue dot
                              </span>{' '}
                              = added
                            </>
                          ) : null}{' '}
                          <span
                            style={{ cursor: 'help', fontWeight: 700 }}
                            title={
                              `Prices show from ${priceStartTier(d.key)} upwards. Click a ticked ₹ box to hide money on that one form.` +
                              (OFF_SWITCH_DEPTS.includes(d.key)
                                ? ' Untick any box (View, Entry, Advance, Edit, Approve) to remove that action for one page; untick View to hide the whole page. Advance = move a saved record to its next step (close, short close, dispose, mark planned). Changing the tier resets this department’s pages to the new level.'
                                : '')
                            }
                          >
                            ?
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: FORM_GRID,
                            padding: '4px 12px 4px 30px',
                            borderBottom: '1px solid var(--border)',
                          }}
                        >
                          <span
                            className="mono"
                            style={{
                              fontSize: 'var(--fs-xs)',
                              letterSpacing: '0.08em',
                              color: 'var(--text3)',
                            }}
                          >
                            Form / Feature
                          </span>
                          {ACTIONS.map((a) => (
                            <span
                              key={a}
                              className="mono"
                              title={ACTION_HINT[a]}
                              style={{
                                fontSize: 'var(--fs-xs)',
                                letterSpacing: '0.06em',
                                color:
                                  a === 'price'
                                    ? 'var(--orange2)'
                                    : a === 'delete'
                                      ? 'var(--red2)'
                                      : 'var(--text3)',
                                textAlign: 'center',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {a === 'price' ? (
                                <>
                                  See{' '}
                                  <span
                                    style={{
                                      fontSize: 'var(--fs-sm)',
                                      fontWeight: 800,
                                      color: 'var(--orange)',
                                      verticalAlign: 'middle',
                                    }}
                                  >
                                    ₹
                                  </span>
                                </>
                              ) : a === 'delete' ? (
                                // Short caption so the column stays 44px wide;
                                // the full "🗑 Delete" + hint is on hover.
                                <span aria-label={ACTION_LABEL.delete}>🗑 Del</span>
                              ) : (
                                ACTION_LABEL[a]
                              )}
                            </span>
                          ))}
                        </div>

                        {deptForms.map((f, i) => {
                          const cur = forms[f.key] ?? { ...NO_PERMS };
                          const base = tierPermsFor(f.dept);
                          const deptTierKey = departments[f.dept];
                          // Displayed state = own ticks after cascade, unioned
                          // with whatever the department tier already gives.
                          const own: FormPerms = {
                            view: cur.view || cur.entry || cur.advance || cur.edit || cur.approve,
                            entry: cur.entry || cur.edit,
                            advance: cur.advance || cur.edit,
                            edit: cur.edit,
                            approve: cur.approve,
                            price: cur.price,
                            priceOff: cur.priceOff,
                            viewOff: cur.viewOff,
                            entryOff: cur.entryOff,
                            advanceOff: cur.advanceOff,
                            editOff: cur.editOff,
                            approveOff: cur.approveOff,
                            delete: cur.delete,
                          };
                          // On an OFF-switch department every box is a single
                          // toggle against the tier; elsewhere only money is.
                          const offDept = OFF_SWITCH_DEPTS.includes(f.dept);
                          // "Hide page" cascades in the UI too: with View removed,
                          // the other boxes read as off and are not clickable.
                          const pageHidden = offDept && cur.viewOff === true;
                          const rowBg = i % 2 ? 'var(--bg3)' : 'var(--bg2)';
                          // ADR-345: the line shows while the View box reads ticked.
                          const showLogScope =
                            f.key === 'activitylog_view' &&
                            !pageHidden &&
                            (fullAccess || auditor || base.view || own.view);
                          return (
                            <Fragment key={f.key}>
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: FORM_GRID,
                                  alignItems: 'center',
                                  padding: '4px 12px 4px 30px',
                                  background: rowBg,
                                }}
                              >
                                <span style={{ fontSize: 'var(--fs-sm)' }}>{f.label}</span>
                                {ACTIONS.map((action) => {
                                  // ── ADR-335: the 🗑 Delete box. Only on Item /
                                  // Customer / Vendor Master; every other row keeps
                                  // an empty cell so the grid never shifts.
                                  if (action === 'delete') {
                                    if (!isDeleteTickForm(f.key)) return <span key={action} />;
                                    const delAuditorLock = auditor && !fullAccess;
                                    const delForcedByHide = pageHidden;
                                    const delChecked =
                                      fullAccess ||
                                      (!delAuditorLock && !delForcedByHide && cur.delete);
                                    // Only L6 may GIVE it: an unticked box is locked
                                    // for anyone else, a ticked one may still be
                                    // unticked.
                                    const delL6Lock = !callerIsL6 && !cur.delete;
                                    const delLocked =
                                      disabled ||
                                      fullAccess ||
                                      delAuditorLock ||
                                      delForcedByHide ||
                                      delL6Lock;
                                    return (
                                      <span key={action} style={{ textAlign: 'center' }}>
                                        <input
                                          type="checkbox"
                                          aria-label={`${ACTION_LABEL.delete} — ${f.label}`}
                                          disabled={delLocked}
                                          checked={delChecked}
                                          onChange={() => toggleAction(f.key, 'delete', false)}
                                          title={
                                            fullAccess
                                              ? 'Included in L6 Super Admin'
                                              : delAuditorLock
                                                ? AUDITOR_LOCK_TITLE
                                                : delForcedByHide
                                                  ? 'Page is hidden (View removed). Tick View to use this page again.'
                                                  : delL6Lock
                                                    ? DELETE_LOCK_TITLE
                                                    : cur.delete
                                                      ? 'Delete given on this page. Click to take it away.'
                                                      : ACTION_HINT.delete
                                          }
                                          style={{
                                            width: 16,
                                            height: 16,
                                            accentColor: ACTION_COLOR.delete,
                                          }}
                                        />
                                      </span>
                                    );
                                  }
                                  const isPrice = action === 'price';
                                  // Does the department TIER grant this action?
                                  // (Money follows tierSeesPrice, already folded
                                  // into `base.price`.)
                                  const tierGrants =
                                    fullAccess ||
                                    (auditor && (action === 'view' || isPrice)) ||
                                    base[action];
                                  // Which actions behave as a single per-page toggle
                                  // against the tier: money everywhere (long-standing),
                                  // everything on an OFF-switch department.
                                  const offCapable = isPrice || offDept;
                                  // Removed for this page = the OFF flag is set AND
                                  // the tier actually grants it (nothing to remove
                                  // otherwise).
                                  const removed = tierGrants && cur[OFF_FIELD[action]] === true;
                                  // Added above the tier = a hand tick where the tier
                                  // gives nothing.
                                  const added = !tierGrants && own[action];
                                  // With the page hidden, the non-View boxes are
                                  // forced off and not clickable.
                                  const forcedByHide = pageHidden && action !== 'view';
                                  // ADR-232: an L7 Auditor is view-only — every
                                  // write box reads unticked and locked, whatever
                                  // is stored (what is saved is not touched).
                                  const auditorLock =
                                    auditor &&
                                    !fullAccess &&
                                    AUDITOR_LOCKED_ACTIONS.includes(action);
                                  // Locked: non-standard access levels lock the lot;
                                  // a tier-granted box stays locked ONLY where it is
                                  // not off-capable (the classic grey tick).
                                  const locked =
                                    disabled ||
                                    fullAccess ||
                                    auditorLock ||
                                    forcedByHide ||
                                    (tierGrants && !offCapable);
                                  const checked =
                                    !auditorLock &&
                                    !forcedByHide &&
                                    !removed &&
                                    (tierGrants || own[action]);
                                  // A quiet neutral cue — NOT the old red ✕ — on any box
                                  // that differs from the tier, so "off on purpose" never
                                  // looks like "off by default". Grey dot = switched off
                                  // for this page (money-hide included, any department);
                                  // blue dot = added above the tier (OFF-switch depts).
                                  // A plain empty box is just the tier — no dot.
                                  const marker = removed
                                    ? 'removed'
                                    : added && offDept
                                      ? 'added'
                                      : null;
                                  return (
                                    <span key={action} style={{ textAlign: 'center' }}>
                                      <input
                                        type="checkbox"
                                        disabled={locked}
                                        checked={checked}
                                        onChange={() => toggleAction(f.key, action, tierGrants)}
                                        title={
                                          auditorLock
                                            ? AUDITOR_LOCK_TITLE
                                            : forcedByHide
                                              ? 'Page is hidden (View removed). Tick View to use this page again.'
                                              : removed
                                                ? isPrice
                                                  ? 'Money hidden on this page. Click to show it again.'
                                                  : `Removed for this page. Click to restore what the ${f.dept} tier (${deptTierKey}) grants.`
                                                : offCapable &&
                                                    tierGrants &&
                                                    deptTierKey &&
                                                    !disabled
                                                  ? isPrice
                                                    ? `Shown by the ${f.dept} level (${deptTierKey}) — click to hide money on this page only`
                                                    : `Granted by the ${f.dept} tier (${deptTierKey}) — click to remove it on this page only`
                                                  : added
                                                    ? 'Added for this page, above the tier. Click to remove.'
                                                    : tierGrants && deptTierKey && !disabled
                                                      ? `Granted by the ${f.dept} tier (${deptTierKey})`
                                                      : ACTION_HINT[action]
                                        }
                                        style={{
                                          width: 16,
                                          height: 16,
                                          accentColor: ACTION_COLOR[action],
                                        }}
                                      />
                                      {marker ? (
                                        <span
                                          aria-hidden
                                          title={
                                            marker === 'removed'
                                              ? 'Switched off for this page'
                                              : 'Added above the tier for this page'
                                          }
                                          style={{
                                            display: 'inline-block',
                                            width: 6,
                                            height: 6,
                                            borderRadius: '50%',
                                            marginLeft: 3,
                                            verticalAlign: 'middle',
                                            background:
                                              marker === 'removed' ? 'var(--text3)' : 'var(--blue)',
                                          }}
                                        />
                                      ) : null}
                                    </span>
                                  );
                                })}
                              </div>
                              {showLogScope ? (
                                <ActivityLogScope
                                  userId={userId}
                                  userName={userName}
                                  all={activityLogAll}
                                  users={activityLogUsers}
                                  locked={disabled}
                                  background={rowBg}
                                  onAllChange={setActivityLogAll}
                                  onUsersChange={setActivityLogUsers}
                                />
                              ) : null}
                            </Fragment>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {adminWarning ? (
              <div
                style={{
                  marginTop: 'var(--sp-3)',
                  padding: '10px 12px',
                  background: 'var(--bg3)',
                  border: '1px solid var(--amber)',
                  borderRadius: 'var(--radius)',
                  color: 'var(--amber2)',
                  fontSize: 'var(--fs-sm)',
                }}
              >
                <div style={{ marginBottom: 'var(--sp-2)' }}>⚠ {adminWarning}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setAdminWarning(null)}
                  >
                    Cancel — keep them an admin
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => void onSave(true)}
                    disabled={save.isPending}
                  >
                    Yes, remove their admin rights
                  </button>
                </div>
              </div>
            ) : null}

            {submitError ? (
              <div style={{ marginTop: 'var(--sp-3)' }}>
                <Banner tone="error" role="alert">
                  {submitError}
                </Banner>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── helpers ───────────────────────────────────────────────────────

// Collapse whatever the wire sent (tier keys, or pre-0100 booleans) into
// dept → tier. `true` reads as L1, matching the shared normaliser.
function loadDeptTiers(m: Record<string, boolean | AccessTierKey>): DeptTiers {
  const out: DeptTiers = {};
  for (const [k, v] of Object.entries(m)) {
    if (v === true) out[k] = 'L1';
    else if (typeof v === 'string') out[k] = v;
  }
  return out;
}

// Departments that start expanded: the ones with a tier, plus the home
// department (so a just-picked home dept's seed is visible). UI-only.
function defaultExpanded(tiers: DeptTiers, main: string): Set<string> {
  const out = new Set<string>();
  for (const d of ACCESS_DEPTS) {
    if (tiers[d.key] || d.key === main) out.add(d.key);
  }
  return out;
}

// Every known form key present, so the table renders fully and a save never
// silently drops a row the admin never touched.
// ADR-335: carry every page's 🗑 Delete tick over from `prev` into `next` —
// used when a non-L6 admin copies or pastes a matrix, so neither can give it.
function keepDeleteTicks(
  next: Record<string, FormPerms>,
  prev: Record<string, FormPerms>,
): Record<string, FormPerms> {
  const out: Record<string, FormPerms> = {};
  for (const [k, v] of Object.entries(next)) out[k] = { ...v, delete: prev[k]?.delete ?? false };
  return out;
}

function fillForms(m: Record<string, AccessFormPerms>): Record<string, FormPerms> {
  const filled: Record<string, FormPerms> = {};
  for (const f of ACCESS_FORMS) {
    const existing = m[f.key];
    filled[f.key] = existing ? { ...NO_PERMS, ...existing } : emptyFormPerms();
  }
  return filled;
}
