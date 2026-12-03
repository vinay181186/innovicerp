import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AuthenticationError, ValidationError } from '../../lib/errors';
import { EXPECTED_VERSION_MISSING } from '../../lib/party-usage';
import {
  bulkCreateClientsInputSchema,
  createClientInputSchema,
  listClientsQuerySchema,
  updateClientInputSchema,
  deleteClientInputSchema,
} from './schema';
import { getClientRelated } from './related';
import * as service from './service';

const idParamSchema = z.object({ id: z.string().uuid() });

export async function clientsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/clients', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = listClientsQuerySchema.parse(req.query);
    return service.listClients(query, req.user);
  });

  // Must precede '/clients/:id' so 'next-code' isn't captured as an :id param.
  app.get('/clients/next-code', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.getNextClientCode(req.user);
  });

  // Related Documents panel for the master (ADR-190).
  app.get('/clients/:id/related', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return getClientRelated(id, req.user);
  });

  // Where the customer is used (owner plan 2026-12-03).
  app.get('/clients/:id/usage', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getClientUsage(id, req.user);
  });

  app.get('/clients/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getClient(id, req.user);
  });

  app.post('/clients', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const body = createClientInputSchema.parse(req.body);
    const row = await service.createClient(body, req.user);
    reply.code(201);
    return row;
  });

  // Whole-sheet import. It sits beside the single create on purpose: same gate,
  // same shape per row — only the number of round trips differs.
  app.post('/clients/bulk', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const body = bulkCreateClientsInputSchema.parse(req.body);
    const result = await service.createClientsBulk(body, req.user);
    // A preview (dryRun) writes nothing — 200; a real import creates — 201.
    reply.code(body.dryRun ? 200 : 201);
    return result;
  });

  app.patch('/clients/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    const body = updateClientInputSchema.parse(req.body);
    // §20.4: the edit page must say which version it opened. Enforced here, not
    // in the service — Excel update and edit-approval replay call it without.
    if (!body.expectedUpdatedAt) throw new ValidationError(EXPECTED_VERSION_MISSING);
    return service.updateClientOrStage(id, body, req.user);
  });

  app.delete('/clients/:id', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    const { reason } = deleteClientInputSchema.parse(req.body ?? {});
    await service.softDeleteClient(id, reason, req.user);
    reply.code(204);
    return null;
  });
}
