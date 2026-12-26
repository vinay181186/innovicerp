import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { activityReasonSchema } from '@innovic/shared';
import { AuthenticationError } from '../../lib/errors';
import {
  jcOspCountsQuerySchema,
  jcStatusCountsQuerySchema,
  jobCardCreateInputSchema,
  jobCardUpdateInputSchema,
  listJobCardsQuerySchema,
} from './schema';
import * as service from './service';

const deleteJobCardBodySchema = z.object({ reason: activityReasonSchema.optional() });

const idParamSchema = z.object({ id: z.string().uuid() });

export async function jobCardsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/job-cards', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = listJobCardsQuerySchema.parse(req.query);
    return service.listJobCards(query, req.user);
  });

  // JC Status dropdown counts (ADR-201) — every card the list's other filters
  // match, never just the loaded page.
  app.get('/job-cards/status-counts', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = jcStatusCountsQuerySchema.parse(req.query);
    return service.jobCardStatusCounts(query, req.user);
  });

  // OSP dropdown counts (ADR-351) — same scope rule as status-counts.
  app.get('/job-cards/osp-counts', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const query = jcOspCountsQuerySchema.parse(req.query);
    return service.jobCardOspCounts(query, req.user);
  });

  app.post('/job-cards', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const body = jobCardCreateInputSchema.parse(req.body);
    const created = await service.createJobCard(body, req.user);
    reply.code(201);
    return created;
  });

  // Static route registered before the parametric :id route.
  app.get('/job-cards/source-options', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.listJobCardSourceOptions(req.user);
  });

  app.get('/job-cards/next-code', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.getNextJcCode(req.user);
  });

  app.get('/job-cards/:id/edit', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getJobCardEditModel(id, req.user);
  });

  // JC Status extras: QC docs, per-op machine name + tool details, and the
  // merged completion feed with a real total (parity: viewJCStatus L11020).
  app.get('/job-cards/:id/status', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getJobCardStatusExtras(id, req.user);
  });

  app.get('/job-cards/:id/related', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getJobCardRelated(id, req.user);
  });

  app.get('/job-cards/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.getJobCard(id, req.user);
  });

  app.patch('/job-cards/:id', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    const body = jobCardUpdateInputSchema.parse(req.body);
    // Edit-approval (ADR-202): staged for approval when the gate is on and the
    // card is live; a direct edit otherwise.
    return service.updateJobCardOrStage(id, body, req.user);
  });

  // ADR-282 — send a routing change this card held back to its Route Card.
  app.post('/job-cards/:id/send-to-route-card', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.sendJobCardToRouteCard(id, req.user);
  });

  // ADR-364 — close the "Differs from Route Card" line; the Route Card stays as it is.
  app.post('/job-cards/:id/close-route-card-notice', async (req) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    return service.closeRouteCardNotice(id, req.user);
  });

  app.delete('/job-cards/:id', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const { id } = idParamSchema.parse(req.params);
    // ADR-197 — DELETE takes a reason. Optional for now: the delete button
    // does not ask for one yet (reported as a follow-up); logged when sent.
    const body = deleteJobCardBodySchema.parse(req.body ?? {});
    await service.deleteJobCard(id, req.user, body.reason ?? null);
    reply.code(204);
    return null;
  });
}
