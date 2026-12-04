import type { FastifyInstance } from 'fastify';
import { syncPush, syncResolve } from '@aiec/shared';
import { withTx } from '../app';
import * as sync from '../services/sync';

export async function syncRoutes(app: FastifyInstance) {
  app.get('/api/sync/pull', async (req) => withTx(req, (tx, a) => sync.pullAssignments(tx, a)));
  app.post('/api/sync/push', async (req) => {
    const b = syncPush.parse(req.body);
    return withTx(req, (tx, a) => sync.pushOperations(tx, a, b.operations));
  });
  app.get('/api/sync/conflicts', async (req) => ({ rows: await withTx(req, (tx, a) => sync.listConflicts(tx, a)) }));
  app.post('/api/sync/conflicts/:id/resolve', async (req) => {
    const b = syncResolve.parse(req.body);
    return withTx(req, (tx, a) => sync.resolveConflict(tx, a, (req.params as { id: string }).id, b.resolution, b.version));
  });
}
