import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth';
import { coreRoutes } from './core';
import { crmRoutes } from './crm';
import { partnerRoutes } from './partners';
import { projectRoutes } from './projects';
import { financeRoutes } from './finance';
import { maintenanceRoutes } from './maintenance';
import { adminRoutes } from './admin';
import { insightRoutes } from './insights';
import { syncRoutes } from './sync';

export async function registerRoutes(app: FastifyInstance) {
  await authRoutes(app);
  await coreRoutes(app);
  await crmRoutes(app);
  await partnerRoutes(app);
  await projectRoutes(app);
  await financeRoutes(app);
  await maintenanceRoutes(app);
  await adminRoutes(app);
  await insightRoutes(app);
  await syncRoutes(app);
}
