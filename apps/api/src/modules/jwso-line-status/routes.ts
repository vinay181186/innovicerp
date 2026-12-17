import { jwsoLineStatusDayParamsSchema, jwsoLineStatusDaysQuerySchema } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import * as service from './service';

// ADR-333 — JWSO Line / Qty Status by day.
export async function jwsoLineStatusRoutes(app: FastifyInstance): Promise<void> {
  app.get('/jwso-line-status/days', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = jwsoLineStatusDaysQuerySchema.parse(req.query);
    return service.getDays(req.user, query);
  });

  app.get('/jwso-line-status/day/:date', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { date } = jwsoLineStatusDayParamsSchema.parse(req.params);
    return service.getDay(req.user, date);
  });
}
