import { jwsoLineStatusDayParamsSchema, jwsoLineStatusDaysQuerySchema } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import { XLSX_CONTENT_TYPE } from '../../lib/excel';
import { logExportSafely } from '../activity-log/export-log';
import { JWSO_LINE_STATUS_FILE_PREFIX, JWSO_LINE_STATUS_TITLE } from './constants';
import { buildJwsoLineStatusWorkbook } from './excel';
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

  app.get('/jwso-line-status/export.xlsx', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const query = jwsoLineStatusDaysQuerySchema.parse(req.query);
    const { byDay } = await service.getExport(req.user, query);
    const { buffer, lineRows, dayCount } = await buildJwsoLineStatusWorkbook(
      query.from,
      query.to,
      byDay,
    );
    // ADR-310 — one EXPORT row; never blocks or fails the download.
    void logExportSafely(
      {
        listTitle: JWSO_LINE_STATUS_TITLE,
        rowCount: lineRows,
        filterSummary: `From ${query.from} · To ${query.to} · ${dayCount} days`,
      },
      req.user,
      req.log,
    );
    reply
      .type(XLSX_CONTENT_TYPE)
      .header(
        'content-disposition',
        `attachment; filename="${JWSO_LINE_STATUS_FILE_PREFIX} ${query.to}.xlsx"`,
      );
    return reply.send(buffer);
  });
}
