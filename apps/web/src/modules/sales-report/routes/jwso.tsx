// Reports › JWSO Sales Report (ADR-354). The screen is shared with SO Sales Report.

import { createRoute } from '@tanstack/react-router';
import { authenticatedRoute } from '@/routes/_authenticated';
import { SalesReportScreen, salesReportSearchSchema } from '../components/sales-report-screen';

export const jwsoSalesReportRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'jwso-sales-report',
  validateSearch: salesReportSearchSchema,
  component: JwsoSalesReportPage,
});

function JwsoSalesReportPage(): React.JSX.Element {
  const params = jwsoSalesReportRoute.useSearch();
  const navigate = jwsoSalesReportRoute.useNavigate();
  return (
    <SalesReportScreen
      kind="JWSO"
      params={params}
      setParams={(search) => void navigate({ search, replace: true })}
    />
  );
}
