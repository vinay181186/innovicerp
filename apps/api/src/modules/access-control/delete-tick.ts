// ADR-335: the 🗑 Delete tick helpers for the access save. Kept apart from
// service.ts so unit tests load them without the database / env.
import {
  ACCESS_FORMS,
  canDeleteForm,
  DELETE_TICK_FORMS,
  type EffectiveAccess,
  isDeleteTickForm,
  type AccessFormKey,
  type AccessFormsMap,
} from '@innovic/shared';
import { AuthorizationError } from '../../lib/errors';

// ── ADR-335: the 🗑 Delete tick ───────────────────────────────────────────────
// It exists only on DELETE_TICK_FORMS; a `delete: true` on any other page is
// dropped before the cascade (so it never implies View there) and never stored.
export function stripNonTickDeletes(forms: AccessFormsMap): AccessFormsMap {
  const out: AccessFormsMap = {};
  for (const [k, v] of Object.entries(forms)) {
    out[k] = v && v.delete && !isDeleteTickForm(k) ? { ...v, delete: false } : v;
  }
  return out;
}

/** The parts of a person's access that decide Delete. */
export type DeleteTickAccess = Pick<
  EffectiveAccess,
  'fullAccess' | 'auditor' | 'departments' | 'forms'
>;

function canDelete(a: DeleteTickAccess, k: AccessFormKey): boolean {
  return canDeleteForm(
    {
      drawingDownload: false,
      drawingPrint: false,
      drawingRelease: false,
      undoChain: false,
      ...a,
    },
    k,
  );
}

/** Which pages a save turns Delete ON / OFF for, judged on the EFFECTIVE right
 *  (not the stored box): a stored tick held back by Auditor or Hide page that a
 *  save brings back to life counts as GIVEN, so it still needs an L6. */
export function deleteTickChanges(
  stored: DeleteTickAccess,
  next: DeleteTickAccess,
): { given: AccessFormKey[]; removed: AccessFormKey[] } {
  const given: AccessFormKey[] = [];
  const removed: AccessFormKey[] = [];
  for (const k of DELETE_TICK_FORMS) {
    const before = canDelete(stored, k);
    const after = canDelete(next, k);
    if (!before && after) given.push(k);
    if (before && !after) removed.push(k);
  }
  return { given, removed };
}

/** Only an L6 Super Admin may GIVE a Delete tick; any admin may remove one
 *  (a tier change wipes the department's ticks, Delete included). */
export function assertDeleteTickLock(given: readonly AccessFormKey[], callerIsL6: boolean): void {
  if (given.length > 0 && !callerIsL6) {
    throw new AuthorizationError('Only a Super Admin can give the Delete tick.');
  }
}

const formName = (k: AccessFormKey): string => ACCESS_FORMS.find((f) => f.key === k)?.label ?? k;

/** Activity-log fragment, e.g. "; Delete tick +Item Master −Vendor Master". */
export function deleteTickLogDetail(changes: {
  given: readonly AccessFormKey[];
  removed: readonly AccessFormKey[];
}): string {
  if (changes.given.length === 0 && changes.removed.length === 0) return '';
  const parts = [
    ...changes.given.map((k) => `+${formName(k)}`),
    ...changes.removed.map((k) => `−${formName(k)}`),
  ];
  return `; Delete tick ${parts.join(' ')}`;
}
