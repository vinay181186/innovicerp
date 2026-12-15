import { CUSTOMER_JWSO_STATUS_TITLE, customerJwsoFilterSchema, sfTodayIst } from '@innovic/shared';
import type { FastifyInstance } from 'fastify';
import { AuthenticationError } from '../../lib/errors';
import { XLSX_CONTENT_TYPE } from '../../lib/excel';
import { logExportSafely } from '../activity-log/export-log';
import { CUSTOMER_JWSO_STATUS_FILE_PREFIX } from './constants';
import { buildCustomerJwsoWorkbook } from './excel';
import * as service from './service';

// ADR-336 — Customer JWSO Status.
export async function customerJwsoStatusRoutes(app: FastifyInstance): Promise<void> {
  app.get('/customer-jwso-status', async (req) => {
    if (!req.user) throw new AuthenticationError();
    return service.getRows(req.user);
  });

  app.get('/customer-jwso-status/export.xlsx', async (req, reply) => {
    if (!req.user) throw new AuthenticationError();
    const filter = customerJwsoFilterSchema.parse(req.query);
    const { rows, filterWords } = await service.getExport(req.user, filter);
    const today = sfTodayIst();
    const buffer = await buildCustomerJwsoWorkbook(rows, filterWords, today);
    // ADR-310 — one EXPORT row; never blocks or fails the download.
    void logExportSafely(
      {
        listTitle: CUSTOMER_JWSO_STATUS_TITLE,
        rowCount: rows.length,
        filterSummary: filterWords,
      },
      req.user,
      req.log,
    );
    reply
      .type(XLSX_CONTENT_TYPE)
      .header(
        'content-disposition',
        `attachment; filename="${CUSTOMER_JWSO_STATUS_FILE_PREFIX} ${today}.xlsx"`,
      );
    return reply.send(buffer);
  });
}
