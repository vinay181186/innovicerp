// Reports › SO Line / Qty Status › one day (ADR-357). The screen is shared
// with JWSO Line / Qty Status (ADR-333).

import { createRoute } from '@tanstack/react-router';
import { authenticatedRoute } from '@/routes/_authenticated';
import { useSoLineDay } from '../api';
import { LineDayView } from '@/modules/jwso-line-status/components/day-view';
import { SO_LINE_REPORT } from '@/modules/jwso-line-status/lib/line-report';
import { backSearch, lineDaySearchSchema } from '@/modules/jwso-line-status/lib/search';

export const soLineDayRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'so-line-status/$date',
  validateSearch: lineDaySearchSchema,
  component: SoLineDayPage,
});

function SoLineDayPage(): React.JSX.Element {
  const { date } = soLineDayRoute.useParams();
  const search = soLineDayRoute.useSearch();
  const navigate = soLineDayRoute.useNavigate();
  const q = useSoLineDay(date);
  return (
    <LineDayView
      report={SO_LINE_REPORT}
      date={date}
      q={q}
      search={search}
      onSearch={(patch) => void navigate({ search: (s) => ({ ...s, ...patch }), replace: true })}
      onBack={() => void navigate({ to: '/so-line-status', search: backSearch(search) })}
      onDay={(next) =>
        void navigate({ to: '/so-line-status/$date', params: { date: next }, search })
      }
      onOpenOrder={(id) => void navigate({ to: '/sales-orders/$id', params: { id } })}
    />
  );
}
