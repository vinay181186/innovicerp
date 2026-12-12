// Access Control client helpers.
//
// `useMyAccess()` fetches the caller's effective access matrix once per
// session and caches it. Re-exports the typed gate helpers from
// `@innovic/shared` so components can do:
//
//   const { eff } = useMyAccess();
//   if (!canEditForm(eff, 'po_create')) return null;
//   if (!hasDeptAccess(eff, 'qc')) hideSection();
//
// Unconfigured users (no full_access + no depts + no forms) fall through
// to allow-all — that's the day-one rollout shape per docs/PARITY/
// access-control.md §10 DELTA #6.

import type { EffectiveAccess } from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './api';

export const myAccessKey = ['access-control', 'me'] as const;

export function useMyAccess() {
  return useQuery<EffectiveAccess>({
    queryKey: myAccessKey,
    queryFn: () => apiFetch<EffectiveAccess>('/access-control/me'),
    staleTime: 60_000,
  });
}

// Re-export the typed helpers so callers don't have to dual-import.
export {
  canViewForm,
  canEntryForm,
  // Whole-account switch, not a per-form one: "may this person SAVE a copy of a
  // drawing". Read by the Download buttons AND by the server route that mints
  // the link, so a hidden button and a refused request can never disagree.
  canDownloadDrawings,
  // ADR-289 — "may this person PRINT a drawing"; same whole-account shape.
  canPrintDrawings,
  canAdvanceForm,
  canDeleteRecords,
  // ADR-335 — the 🗑 Delete tick on Item / Customer / Vendor Master.
  canDeleteForm,
  DELETE_TICK_FORMS,
  isDeleteTickForm,
  canEditForm,
  canApproveForm,
  effectiveFormPerms,
  deptTier,
  normalizeDeptsMap,
  hasDeptAccess,
  ACCESS_DEPTS,
  ACCESS_FORMS,
  ACCESS_DEPT_KEYS,
  ACCESS_FORM_KEYS,
  ACCESS_TIERS,
  ACCESS_TIER_KEYS,
  accessTier,
  accessFormsByDept,
  type AccessDeptKey,
  type AccessFormKey,
  type AccessTier,
  type AccessTierKey,
  type EffectiveAccess,
} from '@innovic/shared';
