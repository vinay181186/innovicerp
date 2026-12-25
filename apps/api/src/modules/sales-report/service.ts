// SO Sales Report / JWSO Sales Report (ADR-354) — the read.
//
// Access: Super Admin, or View on the report's own row under Reports, checked
// before any SQL. Prices follow See ₹ on the order page (so_create / jw_create)
// and are removed here, not on the screen.

import {
  effectiveFormPerms,
  SALES_REPORT_PAGES,
  type SalesReportKind,
  type SalesReportResponse,
} from '@innovic/shared';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice } from '../../lib/access';
import { AuthorizationError } from '../../lib/errors';
import { getMyAccess } from '../access-control/service';
import { foldSalesReport, loadSalesReport } from './figures';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

async function requireView(user: AuthContext, kind: SalesReportKind): Promise<void> {
  if (user.role === 'admin') return;
  const eff = await getMyAccess(user);
  const { form, title } = SALES_REPORT_PAGES[kind];
  if (!effectiveFormPerms(eff, form).view) {
    throw new AuthorizationError(`You do not have access to ${title}`);
  }
}

export async function getSalesReport(
  kind: SalesReportKind,
  user: AuthContext,
): Promise<SalesReportResponse> {
  const companyId = requireCompany(user);
  await requireView(user, kind);
  const priceVisible = await canSeeFormPrice(user, SALES_REPORT_PAGES[kind].priceForm);
  const { lines, pros } = await withUserContext(user, (tx) => loadSalesReport(tx, companyId, kind));
  return { priceVisible, rows: foldSalesReport(lines, pros, priceVisible) };
}
