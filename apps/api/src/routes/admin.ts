import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notificationTemplateUpsert, picklistUpsert, rolePermissionsUpdate, settingUpdate, userCreate, userUpdate, workflowRuleUpdate } from '@aiec/shared';
import { withTx } from '../app';
import * as admin from '../services/admin';

const idParam = (req: any) => (req.params as { id: string }).id;

export async function adminRoutes(app: FastifyInstance) {
  // Users
  app.get('/api/admin/users', async (req) => ({ rows: await withTx(req, (tx, a) => admin.listUsers(tx, a, req.query as any)) }));
  app.post('/api/admin/users', async (req) => withTx(req, (tx, a) => admin.createUser(tx, a, userCreate.parse(req.body))));
  app.patch('/api/admin/users/:id', async (req) => withTx(req, (tx, a) => admin.updateUser(tx, a, idParam(req), userUpdate.parse(req.body))));
  app.post('/api/admin/users/:id/unlock', async (req) => { await withTx(req, (tx, a) => admin.unlockUser(tx, a, idParam(req))); return { ok: true }; });

  // Roles & permission matrix
  app.get('/api/admin/roles', async (req) => withTx(req, (tx, a) => admin.permissionMatrix(tx, a)));
  app.post('/api/admin/roles', async (req) => {
    const b = z.object({ key: z.string().trim(), name: z.string().trim().min(1).max(100), description: z.string().max(500).nullish(), copyFrom: z.string().nullish() }).parse(req.body);
    return withTx(req, (tx, a) => admin.createRole(tx, a, b));
  });
  app.put('/api/admin/roles/:id/permissions', async (req) => {
    const b = rolePermissionsUpdate.parse(req.body);
    return withTx(req, (tx, a) => admin.updateRolePermissions(tx, a, idParam(req), b.permissions, b.reason));
  });

  // Settings & picklists
  app.get('/api/admin/settings', async (req) => ({ rows: await withTx(req, (tx, a) => admin.listSettings(tx, a)) }));
  app.put('/api/admin/settings/:key', async (req) => {
    const b = settingUpdate.parse(req.body);
    return withTx(req, (tx, a) => admin.updateSetting(tx, a, (req.params as { key: string }).key, b.value, b.reason));
  });
  app.get('/api/admin/settings/:key/history', async (req) => ({ rows: await withTx(req, (tx, a) => admin.settingHistory(tx, a, (req.params as { key: string }).key)) }));
  app.get('/api/admin/picklists', async (req) => ({ rows: await withTx(req, (tx, a) => admin.listPicklists(tx, a)) }));
  app.post('/api/admin/picklists', async (req) => withTx(req, (tx, a) => admin.upsertPicklist(tx, a, picklistUpsert.parse(req.body))));

  // Workflow rules & notification templates
  app.get('/api/admin/workflow-rules', async (req) => ({ rows: await withTx(req, (tx, a) => admin.listWorkflowRules(tx, a)) }));
  app.patch('/api/admin/workflow-rules/:id', async (req) => withTx(req, (tx, a) => admin.updateWorkflowRule(tx, a, idParam(req), workflowRuleUpdate.parse(req.body))));
  app.get('/api/admin/notification-templates', async (req) => ({ rows: await withTx(req, (tx, a) => admin.listTemplates(tx, a)) }));
  app.post('/api/admin/notification-templates', async (req) => withTx(req, (tx, a) => admin.upsertTemplate(tx, a, notificationTemplateUpsert.parse(req.body))));

  // Audit, integrations, system
  app.get('/api/admin/audit', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    return withTx(req, (tx, a) => admin.searchAudit(tx, a, { ...q, page: q.page ? Number(q.page) : undefined }));
  });
  app.get('/api/admin/integrations', async (req) => ({ rows: await withTx(req, (tx, a) => admin.integrationStatus(tx, a)) }));
  app.get('/api/admin/system', async (req) => withTx(req, (tx, a) => admin.systemHealth(tx, a)));
  app.post('/api/admin/system/retry-failed-events', async (req) => withTx(req, (tx, a) => admin.retryFailedEvents(tx, a)));
}
