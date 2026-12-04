import type { FastifyInstance } from 'fastify';
import { withTx } from '../app';
import { myDashboard } from '../services/dashboards';
import { listReports, runReport, toCsv } from '../services/reports';

export async function insightRoutes(app: FastifyInstance) {
  app.get('/api/dashboard', async (req) => withTx(req, (tx, a) => myDashboard(tx, a)));
  app.get('/api/reports', async (req) => ({ rows: listReports(req.actor) }));
  app.get('/api/reports/:key', async (req) => withTx(req, (tx, a) => runReport(tx, a, (req.params as { key: string }).key, req.query as Record<string, string>)));
  app.get('/api/reports/:key/export.csv', async (req, reply) => {
    const r = await withTx(req, (tx, a) => runReport(tx, a, (req.params as { key: string }).key, req.query as Record<string, string>));
    const name = `${r.key}-${new Date().toISOString().slice(0, 10)}.csv`;
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`).header('cache-control', 'no-store');
    return `﻿${toCsv(r.columns, r.rows)}${r.truncated ? '\r\n"Export truncated at 5,000 rows; narrow the period."' : ''}`;
  });
}
