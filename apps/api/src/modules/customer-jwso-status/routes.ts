import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import * as service from './service';

// ADR-337 — Customer JWSO Status.
export async function customerJwsoStatusRoutes(app: FastifyInstance): Promise<void> {
  app.get('/customer-jwso-status', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.getRows(req.user);
  });
}
