// Reports › JWSO Line / Qty Status (ADR-333) — the days page. The screen is
// shared with SO Line / Qty Status (ADR-358).

import { createRoute } from '@tanstack/react-router';
import { todayIst } from '@/lib/date';
import { authenticatedRoute } from '@/routes/_authenticated';
import { useJwsoLineDays } from '../api';
import { LineDaysView } from '../components/days-view';
import { rangeProblem, resolveRange } from '../lib/days';
import { JWSO_LINE_REPORT } from '../lib/line-report';
import { lineDaysSearchSchema, rangeSearch } from '../lib/search';

export const jwsoLineDaysRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'jwso-line-status',
  validateSearch: lineDaysSearchSchema,
  component: JwsoLineDaysPage,
});

function JwsoLineDaysPage(): React.JSX.Element {
  const navigate = jwsoLineDaysRoute.useNavigate();
  const range = resolveRange(jwsoLineDaysRoute.useSearch(), todayIst());
  const q = useJwsoLineDays(range.from, range.to, rangeProblem(range) === null);
  return (
    <LineDaysView
      report={JWSO_LINE_REPORT}
      q={q}
      range={range}
      onRange={(next) => void navigate({ search: rangeSearch(next), replace: true })}
      onOpenDay={(date) =>
        void navigate({
          to: '/jwso-line-status/$date',
          params: { date },
          search: { from: range.from, to: range.to, table: range.table, summary: range.summary },
        })
      }
    />
  );
}
