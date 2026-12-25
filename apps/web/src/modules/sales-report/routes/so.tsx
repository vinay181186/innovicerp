// Reports › SO Sales Report (ADR-354). The screen is shared with JWSO Sales Report.

import { createRoute } from '@tanstack/react-router';
import { authenticatedRoute } from '@/routes/_authenticated';
import { SalesReportScreen, salesReportSearchSchema } from '../components/sales-report-screen';

export const soSalesReportRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'so-sales-report',
  validateSearch: salesReportSearchSchema,
  component: SoSalesReportPage,
});

function SoSalesReportPage(): React.JSX.Element {
  const params = soSalesReportRoute.useSearch();
  const navigate = soSalesReportRoute.useNavigate();
  return (
    <SalesReportScreen
      kind="SO"
      params={params}
      setParams={(search) => void navigate({ search, replace: true })}
    />
  );
}
