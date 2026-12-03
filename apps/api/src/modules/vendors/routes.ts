import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AuthenticationError, ValidationError } from '../../lib/errors';
import { EXPECTED_VERSION_MISSING } from '../../lib/party-usage';
import {
  bulkCreateVendorsInputSchema,
  createVendorInputSchema,
  listVendorsQuerySchema,
  updateVendorInputSchema,
  deleteVendorInputSchema,
} from './schema';
import { getVendorRelated } from './related';
import * as service from './service';

const idParamSchema = z.object({ id: z.string().uuid() });

export async function vendorsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/vendors', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = listVendorsQuerySchema.parse(req.query);
    return service.listVendors(query, req.user);
  });

  // Must precede '/vendors/:id' so 'next-code' isn't captured as an :id param.
  app.get('/vendors/next-code', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.getNextVendorCode(req.user);
  });

  // Related Documents panel for the master (ADR-190).
  app.get('/vendors/:id/related', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return getVendorRelated(id, req.user);
  });

  // Where the vendor is used (owner plan 2026-12-03).
  app.get('/vendors/:id/usage', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getVendorUsage(id, req.user);
  });

  app.get('/vendors/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getVendor(id, req.user);
  });

  app.post('/vendors', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const body = createVendorInputSchema.parse(req.body);
    const row = await service.createVendor(body, req.user);
    reply.code(201);
    return row;
  });

  // Whole-sheet import. Must precede '/vendors/:id' patterns is not an issue
  // (different method), but it sits beside the single create on purpose: same
  // gate, same shape per row — only the round trips differ.
  app.post('/vendors/bulk', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const body = bulkCreateVendorsInputSchema.parse(req.body);
    const result = await service.createVendorsBulk(body, req.user);
    // A preview (dryRun) writes nothing — 200; a real import creates — 201.
    reply.code(body.dryRun ? 200 : 201);
    return result;
  });

  app.patch('/vendors/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    const body = updateVendorInputSchema.parse(req.body);
    // §20.4: the edit page must say which version it opened. Enforced here, not
    // in the service — Excel update and edit-approval replay call it without.
    if (!body.expectedUpdatedAt) throw new ValidationError(EXPECTED_VERSION_MISSING);
    return service.updateVendorOrStage(id, body, req.user);
  });

  app.delete('/vendors/:id', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    const { reason } = deleteVendorInputSchema.parse(req.body ?? {});
    await service.softDeleteVendor(id, reason, req.user);
    reply.code(204);
    return null;
  });
}
