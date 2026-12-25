import { soLineStatusDayParamsSchema, soLineStatusDaysQuerySchema } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import * as service from './service';

// ADR-357 — SO Line / Qty Status by day.
export async function soLineStatusRoutes(app: FastifyInstance): Promise<void> {
  app.get('/so-line-status/days', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = soLineStatusDaysQuerySchema.parse(req.query);
    return service.getDays(req.user, query);
  });

  app.get('/so-line-status/day/:date', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { date } = soLineStatusDayParamsSchema.parse(req.params);
    return service.getDay(req.user, date);
  });
}
