import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assetRegister, contractCreate, serviceAssign, serviceCaseCreate, serviceFeedback, serviceResolve, versionField, visitComplete } from '@aiec/shared';
import { withTx } from '../app';
import * as m from '../services/maintenance';

const idParam = (req: any) => (req.params as { id: string }).id;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function maintenanceRoutes(app: FastifyInstance) {
  app.post('/api/assets', async (req) => withTx(req, (tx, a) => m.registerAsset(tx, a, assetRegister.parse(req.body))));
  app.get('/api/assets/:id/history', async (req) => withTx(req, (tx, a) => m.assetHistory(tx, a, idParam(req))));
  app.post('/api/contracts', async (req) => withTx(req, (tx, a) => m.createContract(tx, a, contractCreate.parse(req.body))));
  app.post('/api/contracts/:id/renew', async (req) => {
    const b = z.object({ startDate: isoDate.optional(), endDate: isoDate.optional(), contractValue: z.number().int().min(0), type: z.enum(['warranty', 'amc_comprehensive', 'amc_non_comprehensive']).optional(), notes: z.string().max(2000).nullish() }).parse(req.body);
    return withTx(req, (tx, a) => m.proposeRenewal(tx, a, idParam(req), b as any));
  });
  app.post('/api/service-cases', async (req) => withTx(req, (tx, a) => m.createServiceCase(tx, a, serviceCaseCreate.parse(req.body))));
  app.post('/api/service-cases/:id/assign', async (req) => {
    const b = serviceAssign.parse(req.body);
    return withTx(req, (tx, a) => m.assignServiceCase(tx, a, idParam(req), b.partnerId, b.technicianId, b.version));
  });
  app.post('/api/service-cases/:id/dispatch', async (req) => {
    const b = z.object({ technicianId: z.uuid() }).parse(req.body);
    return withTx(req, (tx, a) => m.dispatchTechnician(tx, a, idParam(req), b.technicianId));
  });
  app.post('/api/service-cases/:id/resolve', async (req) => {
    const b = serviceResolve.parse(req.body);
    return withTx(req, (tx, a) => m.resolveServiceCase(tx, a, idParam(req), b.resolution, b.version));
  });
  app.post('/api/service-cases/:id/close', async (req) => {
    const b = serviceFeedback.partial().extend({ note: z.string().max(2000).nullish(), ...versionField }).parse(req.body);
    return withTx(req, (tx, a) => m.closeServiceCase(tx, a, idParam(req), b));
  });
  app.post('/api/visits/:id/assign', async (req) => {
    const b = z.object({ technicianId: z.uuid(), scheduledDate: isoDate.optional() }).parse(req.body);
    await withTx(req, (tx, a) => m.assignVisit(tx, a, idParam(req), b.technicianId, b.scheduledDate));
    return { ok: true };
  });
  app.post('/api/visits/:id/complete', async (req) => {
    const b = visitComplete.parse(req.body);
    await withTx(req, (tx, a) => m.completeVisit(tx, a, idParam(req), b.report, b.checklist));
    return { ok: true };
  });
}
