/** Demo mode: one-tap sign-in, limited to sample-data organisations and off unless DEMO_MODE is set. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { config } from '../src/config';
import { closeDb, getDb, schema as s } from '../src/db';
import { Client, createInternalUser, login, makeApp, resetDatabase, ADMIN_EMAIL } from './helpers';

let app: FastifyInstance;
let orgId: string;
let repId: string;

beforeAll(async () => {
  ({ orgId } = await resetDatabase());
  app = await makeApp();
  repId = (await createInternalUser(orgId, ['sales_rep'], 'Demo Rep', 'rep@test.aiec')).id;
});
afterAll(async () => { config.demoMode = false; await app.close(); await closeDb(); });

describe('demo mode', () => {
  it('is off by default: nothing listed and sign-in refused', async () => {
    config.demoMode = false;
    const c = new Client(app);
    expect((await c.get('/api/demo')).body).toEqual({ enabled: false, users: [] });
    expect((await c.post('/api/demo/login', { userId: repId })).status).toBe(404);
  });

  it('lists sample-organisation users with their roles when on', async () => {
    config.demoMode = true;
    const r = await new Client(app).get('/api/demo');
    expect(r.body.enabled).toBe(true);
    const rep = r.body.users.find((u: any) => u.id === repId);
    expect(rep).toMatchObject({ name: 'Demo Rep', roleKeys: ['sales_rep'] });
    expect(JSON.stringify(r.body)).not.toMatch(/password/i);
  });

  it('signs in as the chosen user with only that user’s permissions, and audits it', async () => {
    const c = new Client(app);
    expect((await c.post('/api/demo/login', { userId: repId })).status).toBe(200);
    const me = await c.get('/api/auth/me');
    expect(me.body.user.id).toBe(repId);
    expect(me.body.demoMode).toBe(true);
    expect(me.body.permissions).not.toContain('admin.users');
    expect((await c.get('/api/admin/users')).status).toBe(403);
    const [a] = await getDb().select().from(s.auditLogs).where(sql`${s.auditLogs.action} = 'auth.login_demo' and ${s.auditLogs.recordId} = ${repId}`);
    expect(a).toBeTruthy();
  });

  it('revokes the previous session when switching role', async () => {
    const c = await login(app, ADMIN_EMAIL);
    const oldCookie = c.cookie;
    expect((await c.post('/api/demo/login', { userId: repId })).status).toBe(200);
    expect(c.cookie).not.toBe(oldCookie);
    const stale = new Client(app); stale.cookie = oldCookie;
    expect((await stale.get('/api/auth/me')).status).toBe(401);
  });

  it('never exposes or signs in users of a live organisation', async () => {
    await getDb().update(s.organizations).set({ dataMode: 'live' }).where(eq(s.organizations.id, orgId));
    const c = new Client(app);
    expect((await c.get('/api/demo')).body.enabled).toBe(false);
    expect((await c.post('/api/demo/login', { userId: repId })).status).toBe(403);
    await getDb().update(s.organizations).set({ dataMode: 'sample' }).where(eq(s.organizations.id, orgId));
  });

  it('rejects malformed input', async () => {
    expect((await new Client(app).post('/api/demo/login', { userId: 'not-a-uuid' })).status).toBe(400);
  });
});
