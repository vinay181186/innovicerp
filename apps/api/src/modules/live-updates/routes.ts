// ADR-230 v3 — the change poll. Thin route: validate, call service. The
// company is req.user's — the query carries only the cursor.

import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import { liveChangesQuerySchema } from './schema';
import * as service from './service';

export async function liveUpdatesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/live/changes', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = liveChangesQuerySchema.parse(req.query);
    return service.listChangesSince(query, req.user);
  });
}
