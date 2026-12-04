import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth';
import { coreRoutes } from './core';
import { crmRoutes } from './crm';
import { partnerRoutes } from './partners';
import { projectRoutes } from './projects';

export async function registerRoutes(app: FastifyInstance) {
  await authRoutes(app);
  await coreRoutes(app);
  await crmRoutes(app);
  await partnerRoutes(app);
  await projectRoutes(app);
}
