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

  it('reset requires admin.system and is refused for other roles', async () => {
    config.demoMode = true;
    const c = new Client(app);
    await c.post('/api/demo/login', { userId: repId });
    expect((await c.post('/api/admin/demo/reset', {})).status).toBe(403);
  });

  it('the reset function refuses when a live organisation exists', async () => {
    const { resetSampleData } = await import('../src/seed/sample');
    await getDb().update(s.organizations).set({ dataMode: 'live' }).where(eq(s.organizations.id, orgId));
    await expect(resetSampleData()).rejects.toThrow(/live organisation/);
    await getDb().update(s.organizations).set({ dataMode: 'sample' }).where(eq(s.organizations.id, orgId));
  });

  it('admin reset wipes the data, reloads the sample set, signs everyone out and is rate-limited', async () => {
    const admin = await login(app, ADMIN_EMAIL);
    const bystander = await login(app, 'rep@test.aiec');
    const r = await admin.post('/api/admin/demo/reset', {});
    expect(r.status).toBe(200);
    expect((await bystander.get('/api/auth/me')).status).toBe(401);
    const list = (await new Client(app).get('/api/demo')).body;
    const emails = list.users.map((u: any) => u.email);
    expect(emails).toContain('admin@sample.aiec.test');
    expect(emails).not.toContain('rep@test.aiec');
    const leads = await getDb().execute(sql`select count(*)::int as n from leads`);
    expect((leads.rows[0] as any).n).toBeGreaterThan(0);
    // Sign in as the new sample admin and try again straight away: refused by the cooldown.
    const newAdmin = new Client(app);
    await newAdmin.post('/api/demo/login', { userId: list.users.find((u: any) => u.email === 'admin@sample.aiec.test').id });
    expect((await newAdmin.post('/api/admin/demo/reset', {})).status).toBe(422);
  });
});
