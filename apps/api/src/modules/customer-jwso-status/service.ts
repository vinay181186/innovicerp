// Customer JWSO Status (ADR-337) — the read routes.
//
//   getRows(user)           → every live JWSO line with its documents.
//   getExport(user, filter) → the lines of the chosen filter, for the Excel.
//
// Figures: the ADR-333 reader (jwso-line-status/figures.ts). Filter and counts:
// the shared functions (§26.3).
//
// Access: Super Admin, or View on 'customerjwsostatus_view' (Reports). Checked
// before any SQL; the caller's access is read once per request (ADR-229).

import {
  CUSTOMER_JWSO_STATUS_FORM,
  CUSTOMER_JWSO_STATUS_TITLE,
  effectiveFormPerms,
  filterCustomerJwsoLines,
  type CustomerJwsoFilter,
  type CustomerJwsoLine,
  type CustomerJwsoStatusResponse,
} from '@innovic/shared';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { AuthorizationError } from '../../lib/errors';
import { getMyAccess } from '../access-control/service';
import { loadJwsoLineRowsWithJcs } from '../jwso-line-status/figures';
import { foldJwsoDocuments, loadJwsoDocuments } from './documents';
import { filterInWords } from './excel';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

async function requireView(user: AuthContext): Promise<void> {
  if (user.role === 'admin') return;
  const eff = await getMyAccess(user);
  if (!effectiveFormPerms(eff, CUSTOMER_JWSO_STATUS_FORM).view) {
    throw new AuthorizationError(`You do not have access to ${CUSTOMER_JWSO_STATUS_TITLE}`);
  }
}

async function loadLines(user: AuthContext): Promise<CustomerJwsoLine[]> {
  const companyId = requireCompany(user);
  await requireView(user);
  return withUserContext(user, async (tx) => {
    const { rows, jcFacts } = await loadJwsoLineRowsWithJcs(tx, companyId);
    if (rows.length === 0) return [];
    return foldJwsoDocuments(rows, await loadJwsoDocuments(tx, companyId), jcFacts);
  });
}

export async function getRows(user: AuthContext): Promise<CustomerJwsoStatusResponse> {
  return { rows: await loadLines(user) };
}

export async function getExport(
  user: AuthContext,
  filter: CustomerJwsoFilter,
): Promise<{ rows: CustomerJwsoLine[]; filterWords: string }> {
  const all = await loadLines(user);
  return { rows: filterCustomerJwsoLines(all, filter), filterWords: filterInWords(all, filter) };
}
