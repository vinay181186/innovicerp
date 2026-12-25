import { salesReportQuerySchema } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import * as service from './service';

// ADR-354 — SO Sales Report / JWSO Sales Report.
export async function salesReportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/sales-report', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = salesReportQuerySchema.parse(req.query);
    return service.getSalesReport(query.kind, req.user);
  });
}
