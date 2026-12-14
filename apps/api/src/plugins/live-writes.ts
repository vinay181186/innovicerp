import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { IDEMPOTENT_REPLAYED_HEADER } from '../lib/idempotency-headers';
import { type LiveWriteCollector, runWithLiveCollector } from '../modules/live-updates/collector';
import type { LiveHub } from '../modules/live-updates/hub';
import { StreamRegistry } from '../modules/live-updates/service';
import { resolveLiveChanges } from '../modules/live-updates/table-map';

// ADR-230 v2 — announce a write to every other open screen of the company,
// only after it succeeded.
//
//   onRequest   — a write (POST / PUT / PATCH / DELETE) gets a fresh collector
//                 in AsyncLocalStorage for the rest of its lifecycle;
//                 emitActivityLog records { entity, entityId } into it.
//   onResponse  — status 2xx: resolve the records + the route into live-table
//                 changes (modules/live-updates/table-map.ts) and publish them
//                 to the user's company. Anything else: drop them.
//
// onResponse, not onSend: it runs once the response has gone out, by which
// time the handler's transaction committed long ago — so a browser that hears
// the doorbell and re-reads cannot read the state from before the write.
// A 4xx / 5xx means the transaction rolled back (or never ran), so nothing is
// announced. An Idempotency-Key replay (ADR-172) is 2xx but never runs the
// handler: it records no document, yet the route alone would still name its
// tables — so a reply marked `idempotent-replayed` is skipped too (the first
// run already announced that write). Nothing false is ever announced.
//
// The onRequest hook uses the callback form on purpose: AsyncLocalStorage.run
// must wrap `done()` so every later hook and the handler inherit the store
// (the same technique as @fastify/request-context).

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;

declare module 'fastify' {
  interface FastifyInstance {
    /** ADR-230 v2 — per-company fan-out of change doorbells. */
    liveHub: LiveHub;
    /** ADR-230 v2 — open /live/stream connections on this replica. */
    liveStreams: StreamRegistry;
  }
  interface FastifyRequest {
    /** Present only on write requests. */
    liveWrites: LiveWriteCollector | null;
  }
}

export type LiveWritesPluginOptions = {
  hub: LiveHub;
  /** Tests only: a smaller per-user cap / faster ping. */
  streams?: { maxPerUser?: number; pingIntervalMs?: number };
};

const liveWritesPluginImpl: FastifyPluginAsync<LiveWritesPluginOptions> = async (app, opts) => {
  app.decorate('liveHub', opts.hub);
  app.decorate('liveStreams', new StreamRegistry(opts.streams));
  app.decorateRequest('liveWrites', null);

  app.addHook('onRequest', (req, _reply, done) => {
    if (!WRITE_METHODS.has(req.method)) {
      done();
      return;
    }
    const collector: LiveWriteCollector = { records: [] };
    req.liveWrites = collector;
    runWithLiveCollector(collector, done);
  });

  app.addHook('onResponse', async (req, reply) => {
    const collector = req.liveWrites;
    if (!collector) return;
    req.liveWrites = null;
    if (reply.statusCode < HTTP_OK_MIN || reply.statusCode > HTTP_OK_MAX) return;
    if (reply.getHeader(IDEMPOTENT_REPLAYED_HEADER) !== undefined) return;
    const companyId = req.user?.companyId;
    if (!companyId) return;
    try {
      const changes = resolveLiveChanges(collector.records, req.routeOptions.url);
      if (changes.length > 0) app.liveHub.publish(companyId, changes);
    } catch (err) {
      // A doorbell that fails to ring is covered by the 60 s safety refresh;
      // it must never surface as an error on a write that succeeded.
      req.log.warn({ err }, 'live-updates: failed to announce a write');
    }
  });

  // End open streams before the server waits for its connections to drain —
  // an SSE response never finishes on its own and would hold close() open.
  // Each gets a last `event: bye` first, so the browser redials at once
  // without reporting a drop (apps/web …/transports/sse-transport.ts).
  app.addHook('preClose', async () => {
    app.liveStreams.closeAll();
  });
  app.addHook('onClose', async () => {
    await opts.hub.close();
  });
};

export const liveWritesPlugin = fp(liveWritesPluginImpl, { name: 'live-writes' });
