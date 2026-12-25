// Reports › JWSO Line / Qty Status › one day (ADR-333). The screen is shared
// with SO Line / Qty Status (ADR-358).

import { createRoute } from '@tanstack/react-router';
import { authenticatedRoute } from '@/routes/_authenticated';
import { useJwsoLineDay } from '../api';
import { LineDayView } from '../components/day-view';
import { JWSO_LINE_REPORT } from '../lib/line-report';
import { backSearch, lineDaySearchSchema } from '../lib/search';

export const jwsoLineDayRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'jwso-line-status/$date',
  validateSearch: lineDaySearchSchema,
  component: JwsoLineDayPage,
});

function JwsoLineDayPage(): React.JSX.Element {
  const { date } = jwsoLineDayRoute.useParams();
  const search = jwsoLineDayRoute.useSearch();
  const navigate = jwsoLineDayRoute.useNavigate();
  const q = useJwsoLineDay(date);
  return (
    <LineDayView
      report={JWSO_LINE_REPORT}
      date={date}
      q={q}
      search={search}
      onSearch={(patch) => void navigate({ search: (s) => ({ ...s, ...patch }), replace: true })}
      onBack={() => void navigate({ to: '/jwso-line-status', search: backSearch(search) })}
      onDay={(next) =>
        void navigate({ to: '/jwso-line-status/$date', params: { date: next }, search })
      }
      onOpenOrder={(id) => void navigate({ to: '/job-work-orders/$id', params: { id } })}
    />
  );
}
