import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth';
import { coreRoutes } from './core';
import { crmRoutes } from './crm';
import { partnerRoutes } from './partners';
import { projectRoutes } from './projects';
import { financeRoutes } from './finance';
import { maintenanceRoutes } from './maintenance';

export async function registerRoutes(app: FastifyInstance) {
  await authRoutes(app);
  await coreRoutes(app);
  await crmRoutes(app);
  await partnerRoutes(app);
  await projectRoutes(app);
  await financeRoutes(app);
  await maintenanceRoutes(app);
}
