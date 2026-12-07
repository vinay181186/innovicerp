// Reports › JWSO Line / Qty Status (ADR-333) — the days page. From / To / Table /
// % Summary live in the address, so Back from a day returns to the same view.

import { createRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { todayIst } from '@/lib/date';
import { authenticatedRoute } from '@/routes/_authenticated';
import { JwsoLineDaysView } from '../components/days-view';
import { type LineRange, TABLE_CHOICES, resolveRange } from '../lib/days';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

export const lineDaysSearchSchema = z.object({
  from: isoDate,
  to: isoDate,
  table: z.enum(TABLE_CHOICES).optional().catch(undefined),
  summary: z.boolean().optional().catch(undefined),
});

export const jwsoLineDaysRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'jwso-line-status',
  validateSearch: lineDaysSearchSchema,
  component: JwsoLineDaysPage,
});

function JwsoLineDaysPage(): React.JSX.Element {
  const search = jwsoLineDaysRoute.useSearch();
  const navigate = jwsoLineDaysRoute.useNavigate();
  const range = resolveRange(search, todayIst());
  const onRange = (next: LineRange): void => {
    void navigate({
      search: {
        from: next.from,
        to: next.to,
        table: next.table === 'line' ? undefined : next.table,
        summary: next.summary ? true : undefined,
      },
      replace: true,
    });
  };
  return <JwsoLineDaysView range={range} onRange={onRange} />;
}
