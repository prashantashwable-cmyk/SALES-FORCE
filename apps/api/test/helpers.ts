import type { FastifyInstance } from 'fastify';
import { sql, eq, and } from 'drizzle-orm';
import { buildApp } from '../src/app';
import { getDb, schema as s } from '../src/db';
import { runMigrations } from '../src/db/migrate';
import { bootstrap } from '../src/seed/bootstrap';
import { hashPassword } from '../src/auth/crypto';

export const PASSWORD = 'TestPassw0rd!';
export const ADMIN_EMAIL = 'admin@test.aiec';

/** Drop and rebuild the test database, then bootstrap a fresh organisation. */
export async function resetDatabase() {
  const url = process.env.DATABASE_URL ?? '';
  if (!/aiec_test/.test(url)) throw new Error(`Refusing to reset a non-test database: ${url}`);
  const db = getDb();
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await runMigrations();
  return bootstrap({ orgName: 'AIEC Test Org', adminEmail: ADMIN_EMAIL, adminName: 'Test Admin', adminPassword: PASSWORD, dataMode: 'sample' });
}

let pwHash: string | null = null;
export async function createInternalUser(orgId: string, roleKeys: string[], name: string, email: string, managerId?: string) {
  const db = getDb();
  pwHash ??= await hashPassword(PASSWORD);
  const [u] = await db.insert(s.users).values({ orgId, email, name, userType: 'internal', status: 'active', passwordHash: pwHash, managerId: managerId ?? null }).returning();
  for (const key of roleKeys) {
    const [r] = await db.select().from(s.roles).where(and(eq(s.roles.orgId, orgId), eq(s.roles.key, key)));
    await db.insert(s.userRoleAssignments).values({ userId: u.id, roleId: r.id });
  }
  return u;
}

export interface Res<T = any> { status: number; body: T }

export class Client {
  cookie = '';
  constructor(private app: FastifyInstance) {}
  private headers(extra: Record<string, string> = {}) {
    return { 'x-requested-with': 'aiec', ...(this.cookie ? { cookie: this.cookie } : {}), ...extra };
  }
  async req<T = any>(method: string, url: string, payload?: unknown): Promise<Res<T>> {
    const r = await this.app.inject({ method: method as any, url, headers: this.headers(payload !== undefined ? { 'content-type': 'application/json' } : {}), payload: payload as any });
    const setCookie = r.headers['set-cookie'];
    if (setCookie) this.cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0];
    let body: any = r.body;
    try { body = JSON.parse(r.body); } catch { /* binary or text */ }
    return { status: r.statusCode, body };
  }
  get<T = any>(url: string) { return this.req<T>('GET', url); }
  post<T = any>(url: string, payload: unknown = {}) { return this.req<T>('POST', url, payload); }
  patch<T = any>(url: string, payload: unknown) { return this.req<T>('PATCH', url, payload); }
  put<T = any>(url: string, payload: unknown) { return this.req<T>('PUT', url, payload); }
  /** Multipart upload with optional text fields. */
  async upload<T = any>(url: string, file: { name: string; type: string; data: Buffer }, fields: Record<string, string> = {}): Promise<Res<T>> {
    const boundary = '----aiectest' + Math.random().toString(16).slice(2);
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`), file.data, Buffer.from(`\r\n--${boundary}--\r\n`));
    const r = await this.app.inject({ method: 'POST', url, headers: this.headers({ 'content-type': `multipart/form-data; boundary=${boundary}` }), payload: Buffer.concat(parts) });
    let body: any = r.body;
    try { body = JSON.parse(r.body); } catch { /* text */ }
    return { status: r.statusCode, body };
  }
}

export async function login(app: FastifyInstance, email: string, password = PASSWORD) {
  const c = new Client(app);
  const r = await c.post('/api/auth/login', { email, password });
  if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export async function loginOtp(app: FastifyInstance, email: string) {
  const c = new Client(app);
  const r = await c.post('/api/auth/otp/request', { email });
  if (!r.body.devCode) throw new Error(`No dev OTP for ${email}: ${JSON.stringify(r.body)}`);
  const v = await c.post('/api/auth/otp/verify', { email, code: r.body.devCode });
  if (v.status !== 200) throw new Error(`OTP login failed for ${email}: ${JSON.stringify(v.body)}`);
  return c;
}

/** A small valid PNG whose bytes vary with `seed` (distinct files hash differently). */
export function png(seed = 0): Buffer {
  const base = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4cf0000000049454e44ae426082', 'hex');
  return Buffer.concat([base, Buffer.from(`seed:${seed}:${Math.random()}`)]);
}

export function expectOk(r: Res, label: string) {
  if (r.status >= 300) throw new Error(`${label} failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export async function makeApp() {
  return buildApp({ logger: false });
}
