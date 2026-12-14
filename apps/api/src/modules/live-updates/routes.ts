// ADR-230 v2 — GET /live/stream: the browser's open line for "what changed".
//
// Auth is the normal Authorization: Bearer header (the browser reads this with
// fetch streaming, NOT EventSource, precisely so the token never goes into a
// URL / proxy log). The token is checked once, at connect; the browser
// reconnects with a fresh one whenever the stream drops. An open stream is NOT
// re-checked: a login disabled or signed out mid-stream keeps hearing
// "table X, id Y changed" (never the data itself — every re-read is authorised)
// until the stream next drops.
//
// The reply is hijacked so Fastify does not try to serialise or end it. A
// hijacked reply skips Fastify's own header writing, so every header the
// earlier hooks already put on the reply — @fastify/cors's
// Access-Control-Allow-Origin / -Credentials / Vary, helmet's security headers
// — is copied from reply.getHeaders() into writeHead. Without that copy the
// browser blocks the cross-origin stream (the web app and API are on different
// hosts) and live updates silently never start.

import type { FastifyInstance, FastifyReply } from 'fastify';
import type { OutgoingHttpHeaders } from 'node:http';
import { AppError, AuthenticationError, AuthorizationError } from '../../lib/errors';
import { runStream } from './service';

const SSE_HEADERS: OutgoingHttpHeaders = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  // nginx-style proxies (and Railway's edge) must pass bytes through as they come.
  'x-accel-buffering': 'no',
};

/** The headers earlier hooks set (CORS, helmet), minus empty ones. */
function headersSetSoFar(reply: FastifyReply): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(reply.getHeaders())) {
    if (value !== undefined) out[name] = value;
  }
  return out;
}

export async function liveUpdatesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/live/stream', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const { id: userId, companyId } = req.user;
    if (!companyId) throw new AuthorizationError('This login is not attached to a company');

    const registry = app.liveStreams;
    if (!registry.tryReserve(userId)) {
      throw new AppError(
        429,
        'too_many_live_streams',
        `Live updates are already open in ${registry.maxPerUser} windows for this login — close some ERP tabs`,
      );
    }

    try {
      reply.hijack();
      reply.raw.writeHead(200, { ...headersSetSoFar(reply), ...SSE_HEADERS });
      // Node holds the headers until the first body byte, and `ready` may now
      // wait for Redis — send them at once so the browser sees the 200.
      reply.raw.flushHeaders();
    } catch (err) {
      registry.release(userId);
      req.log.warn({ err }, 'live-updates: could not open stream');
      reply.raw.destroy();
      return;
    }
    await runStream({
      req: req.raw,
      res: reply.raw,
      hub: app.liveHub,
      registry,
      companyId,
      userId,
      log: req.log,
    });
  });
}
