import { placeQcOpHoldInputSchema, releaseQcHoldsInputSchema } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import { placeQcOpHold } from './place-op-hold';
import { releaseQcHolds } from './release';

export async function qcHoldsRoutes(app: FastifyInstance): Promise<void> {
  // Hold only, on a Job Card QC operation.
  app.post('/qc-holds', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return placeQcOpHold(placeQcOpHoldInputSchema.parse(req.body), req.user);
  });

  // Release QC Hold — all the picked holds or none.
  app.post('/qc-holds/release', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return releaseQcHolds(releaseQcHoldsInputSchema.parse(req.body), req.user);
  });
}
