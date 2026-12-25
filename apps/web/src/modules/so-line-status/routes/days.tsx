// Reports › SO Line / Qty Status (ADR-358) — the days page. The screen is
// shared with JWSO Line / Qty Status (ADR-333).

import { createRoute } from '@tanstack/react-router';
import { todayIst } from '@/lib/date';
import { authenticatedRoute } from '@/routes/_authenticated';
import { useSoLineDays } from '../api';
import { LineDaysView } from '@/modules/jwso-line-status/components/days-view';
import { rangeProblem, resolveRange } from '@/modules/jwso-line-status/lib/days';
import { SO_LINE_REPORT } from '@/modules/jwso-line-status/lib/line-report';
import { lineDaysSearchSchema, rangeSearch } from '@/modules/jwso-line-status/lib/search';

export const soLineDaysRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'so-line-status',
  validateSearch: lineDaysSearchSchema,
  component: SoLineDaysPage,
});

function SoLineDaysPage(): React.JSX.Element {
  const navigate = soLineDaysRoute.useNavigate();
  const range = resolveRange(soLineDaysRoute.useSearch(), todayIst());
  const q = useSoLineDays(range.from, range.to, rangeProblem(range) === null);
  return (
    <LineDaysView
      report={SO_LINE_REPORT}
      q={q}
      range={range}
      onRange={(next) => void navigate({ search: rangeSearch(next), replace: true })}
      onOpenDay={(date) =>
        void navigate({
          to: '/so-line-status/$date',
          params: { date },
          search: { from: range.from, to: range.to, table: range.table, summary: range.summary },
        })
      }
    />
  );
}
