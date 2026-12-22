import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { changePasswordInput, forgotPasswordInput, loginInput, otpRequestInput, otpVerifyInput, resetPasswordInput, ROLES } from '@aiec/shared';
import { config } from '../config';
import { getDb, schema as s } from '../db';
import { SESSION_COOKIE } from '../app';
import { hashPassword, newOtp, newToken, passwordProblems, sha256, verifyPassword } from '../auth/crypto';
import { AppError, badRequest, ruleViolation, unauthorized } from '../lib/errors';
import { audit } from '../lib/audit';
import { sendMessage } from '../integrations/messaging';
import { requirePerm, type Actor } from '../lib/actor';

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const OTP_TTL_MIN = 10;

async function findUserByEmail(email: string) {
  const db = getDb();
  const [u] = await db.select().from(s.users).where(and(sql`lower(${s.users.email}) = ${email.toLowerCase()}`, isNull(s.users.deletedAt)));
  return u;
}

async function startSession(reply: any, req: any, userId: string) {
  const db = getDb();
  const token = newToken();
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 3600_000);
  await db.insert(s.sessions).values({ userId, tokenHash: sha256(token), expiresAt, ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) });
  await db.update(s.users).set({ lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null }).where(eq(s.users.id, userId));
  reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.isProd, expires: expiresAt });
}

function sysActorFor(u: { id: string; orgId: string; name: string; email: string }, ip?: string): Actor {
  return { userId: u.id, orgId: u.orgId, name: u.name, email: u.email, kind: 'internal', roles: [], perms: new Set(), partnerIds: [], partnerRole: null, accountIds: [], ip };
}

/** Issue a one-time code and attempt delivery. Never reveals whether the account exists. */
async function issueCode(u: typeof s.users.$inferSelect, purpose: 'otp_login' | 'password_reset') {
  const db = getDb();
  const code = newOtp();
  await db.update(s.authTokens).set({ usedAt: new Date() }).where(and(eq(s.authTokens.userId, u.id), eq(s.authTokens.purpose, purpose), isNull(s.authTokens.usedAt)));
  await db.insert(s.authTokens).values({ userId: u.id, purpose, codeHash: sha256(`${u.id}:${code}`), expiresAt: new Date(Date.now() + OTP_TTL_MIN * 60_000) });
  const subject = purpose === 'otp_login' ? 'Your AIEC sign-in code' : 'Your AIEC password reset code';
  const body = `${code} is your code. It expires in ${OTP_TTL_MIN} minutes. Do not share it with anyone.`;
  const channel = u.phone ? 'sms' : 'email';
  const r = await sendMessage(channel, channel === 'sms' ? u.phone! : u.email, subject, body);
  const fallback = r.status !== 'submitted' && channel === 'sms' ? await sendMessage('email', u.email, subject, body) : null;
  const final = fallback ?? r;
  await db.insert(s.communicationLogs).values({
    orgId: u.orgId, recordType: 'user', recordId: u.id, channel: fallback ? 'email' : channel, recipient: fallback ? u.email : channel === 'sms' ? u.phone : u.email,
    recipientUserId: u.id, subject, body: '[one-time code redacted]', templateKey: purpose, provider: final.provider,
    providerMessageId: final.status === 'submitted' ? final.providerMessageId ?? null : null, status: final.status, error: final.status === 'submitted' ? null : final.error, attempts: 1,
  });
  // Development/test only: when no messaging provider is configured, expose the code so the
  // flow can be exercised. Never in production.
  return !config.isProd && final.status !== 'submitted' ? code : undefined;
}

async function consumeCode(u: typeof s.users.$inferSelect, purpose: 'otp_login' | 'password_reset', code: string) {
  const db = getDb();
  const [tok] = await db.select().from(s.authTokens)
    .where(and(eq(s.authTokens.userId, u.id), eq(s.authTokens.purpose, purpose), isNull(s.authTokens.usedAt), gt(s.authTokens.expiresAt, new Date())))
    .orderBy(desc(s.authTokens.createdAt)).limit(1);
  if (!tok) return false;
  if (tok.attempts >= 5) {
    await db.update(s.authTokens).set({ usedAt: new Date() }).where(eq(s.authTokens.id, tok.id));
    return false;
  }
  if (tok.codeHash !== sha256(`${u.id}:${code}`)) {
    await db.update(s.authTokens).set({ attempts: tok.attempts + 1 }).where(eq(s.authTokens.id, tok.id));
    return false;
  }
  await db.update(s.authTokens).set({ usedAt: new Date() }).where(eq(s.authTokens.id, tok.id));
  return true;
}

export async function authRoutes(app: FastifyInstance) {
  const strict = { config: { rateLimit: { max: config.isTest ? 10_000 : 10, timeWindow: '1 minute' } } };

  app.post('/api/auth/login', strict, async (req, reply) => {
    const { email, password } = loginInput.parse(req.body);
    const u = await findUserByEmail(email);
    const generic = unauthorized('Invalid email or password');
    if (!u) { await verifyPassword(password, 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA'); throw generic; }
    if (u.status !== 'active') throw generic;
    if (u.lockedUntil && u.lockedUntil > new Date()) throw new AppError(423, 'locked', `Too many failed attempts. Try again after ${u.lockedUntil.toLocaleTimeString('en-IN')}.`);
    const ok = await verifyPassword(password, u.passwordHash);
    const db = getDb();
    if (!ok) {
      const failed = u.failedLoginCount + 1;
      await db.update(s.users).set({ failedLoginCount: failed, lockedUntil: failed >= LOCK_AFTER ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null }).where(eq(s.users.id, u.id));
      await audit(db, sysActorFor(u, req.ip), { action: 'auth.login_failed', recordType: 'user', recordId: u.id });
      throw generic;
    }
    await startSession(reply, req, u.id);
    await audit(db, sysActorFor(u, req.ip), { action: 'auth.login', recordType: 'user', recordId: u.id });
    return { ok: true };
  });

  app.post('/api/auth/otp/request', strict, async (req) => {
    const { email } = otpRequestInput.parse(req.body);
    const u = await findUserByEmail(email);
    let devCode: string | undefined;
    if (u && u.status === 'active') devCode = await issueCode(u, 'otp_login');
    return { ok: true, message: 'If the account exists, a sign-in code has been sent.', ...(devCode ? { devCode, devNotice: 'Messaging is not configured; code shown for development only.' } : {}) };
  });

  app.post('/api/auth/otp/verify', strict, async (req, reply) => {
    const { email, code } = otpVerifyInput.parse(req.body);
    const u = await findUserByEmail(email);
    if (!u || u.status !== 'active' || !(await consumeCode(u, 'otp_login', code))) throw unauthorized('Invalid or expired code');
    await startSession(reply, req, u.id);
    await audit(getDb(), sysActorFor(u, req.ip), { action: 'auth.login_otp', recordType: 'user', recordId: u.id });
    return { ok: true };
  });

  app.post('/api/auth/password/forgot', strict, async (req) => {
    const { email } = forgotPasswordInput.parse(req.body);
    const u = await findUserByEmail(email);
    let devCode: string | undefined;
    if (u && u.status === 'active') devCode = await issueCode(u, 'password_reset');
    return { ok: true, message: 'If the account exists, a reset code has been sent.', ...(devCode ? { devCode } : {}) };
  });

  app.post('/api/auth/password/reset', strict, async (req) => {
    const { email, code, newPassword } = resetPasswordInput.parse(req.body);
    const problem = passwordProblems(newPassword);
    if (problem) throw badRequest(problem);
    const u = await findUserByEmail(email);
    if (!u || !(await consumeCode(u, 'password_reset', code))) throw unauthorized('Invalid or expired code');
    const db = getDb();
    await db.update(s.users).set({ passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null }).where(eq(s.users.id, u.id));
    await db.update(s.sessions).set({ revokedAt: new Date() }).where(and(eq(s.sessions.userId, u.id), isNull(s.sessions.revokedAt)));
    await audit(db, sysActorFor(u, req.ip), { action: 'auth.password_reset', recordType: 'user', recordId: u.id });
    return { ok: true };
  });

  app.post('/api/auth/password/change', async (req) => {
    const { currentPassword, newPassword } = changePasswordInput.parse(req.body);
    const problem = passwordProblems(newPassword);
    if (problem) throw badRequest(problem);
    const db = getDb();
    const [u] = await db.select().from(s.users).where(eq(s.users.id, req.actor.userId));
    if (!(await verifyPassword(currentPassword, u.passwordHash))) throw ruleViolation('Current password is incorrect');
    await db.update(s.users).set({ passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() }).where(eq(s.users.id, u.id));
    await audit(db, req.actor, { action: 'auth.password_change', recordType: 'user', recordId: u.id });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await getDb().update(s.sessions).set({ revokedAt: new Date() }).where(eq(s.sessions.tokenHash, sha256(token)));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const a = req.actor;
    const db = getDb();
    const [org] = await db.select({ name: s.organizations.name, dataMode: s.organizations.dataMode }).from(s.organizations).where(eq(s.organizations.id, a.orgId));
    let partnerName: string | null = null;
    if (a.partnerIds.length) {
      const [p] = await db.select({ name: s.partners.companyName }).from(s.partners).where(eq(s.partners.id, a.partnerIds[0]));
      partnerName = p?.name ?? null;
    }
    return {
      user: { id: a.userId, name: a.name, email: a.email, kind: a.kind, roles: a.roles, roleLabels: a.roles.map((r) => (ROLES as any)[r]?.label ?? r), partnerIds: a.partnerIds, partnerRole: a.partnerRole, partnerName, accountIds: a.accountIds },
      permissions: [...a.perms],
      organization: org?.name ?? 'AIEC',
      dataMode: org?.dataMode ?? 'live',
      demoMode: config.demoMode && org?.dataMode === 'sample',
      ...(config.demoMode && org?.dataMode === 'sample' ? { demoResetHours: config.demoResetHours } : {}),
    };
  });

  // ── Demo mode ───────────────────────────────────────────────────────────
  // Enabled only with DEMO_MODE=true (refused at start-up in production). Lists and signs in
  // users of organisations whose dataMode is 'sample' — never a live organisation's users.
  // The signed-in demo user has exactly that user's roles; every permission is still checked.
  async function demoUsers() {
    const db = getDb();
    const orgs = await db.select({ id: s.organizations.id }).from(s.organizations).where(eq(s.organizations.dataMode, 'sample'));
    if (!orgs.length) return [];
    const rows = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, kind: s.users.userType, role: s.roles.name, roleKey: s.roles.key })
      .from(s.users)
      .leftJoin(s.userRoleAssignments, eq(s.userRoleAssignments.userId, s.users.id))
      .leftJoin(s.roles, eq(s.roles.id, s.userRoleAssignments.roleId))
      .where(and(inArray(s.users.orgId, orgs.map((o) => o.id)), eq(s.users.status, 'active'), isNull(s.users.deletedAt)))
      .orderBy(asc(s.users.createdAt));
    const byId = new Map<string, { id: string; name: string; email: string; kind: string; roles: string[]; roleKeys: string[] }>();
    for (const r of rows) {
      const u = byId.get(r.id) ?? { id: r.id, name: r.name, email: r.email, kind: r.kind, roles: [], roleKeys: [] };
      if (r.role) { u.roles.push(r.role); u.roleKeys.push(r.roleKey!); }
      byId.set(r.id, u);
    }
    return [...byId.values()];
  }

  app.get('/api/demo', async () => {
    if (!config.demoMode) return { enabled: false, users: [] };
    const users = await demoUsers();
    return { enabled: users.length > 0, users: users.map(({ id, name, email, kind, roles, roleKeys }) => ({ id, name, email, kind, roles, roleKeys })) };
  });

  app.post('/api/demo/login', { config: { rateLimit: { max: config.isTest ? 10_000 : 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!config.demoMode) throw new AppError(404, 'not_found', 'Demo mode is not enabled');
    const { userId } = z.object({ userId: z.string().uuid() }).parse(req.body);
    const db = getDb();
    const [u] = await db.select({ user: s.users, dataMode: s.organizations.dataMode }).from(s.users)
      .innerJoin(s.organizations, eq(s.organizations.id, s.users.orgId))
      .where(and(eq(s.users.id, userId), isNull(s.users.deletedAt)));
    if (!u || u.dataMode !== 'sample' || u.user.status !== 'active') throw new AppError(403, 'forbidden', 'Only active users of a sample-data organisation can be used in demo mode');
    const old = req.cookies[SESSION_COOKIE];
    if (old) await db.update(s.sessions).set({ revokedAt: new Date() }).where(eq(s.sessions.tokenHash, sha256(old)));
    await startSession(reply, req, u.user.id);
    await audit(db, sysActorFor(u.user, req.ip), { action: 'auth.login_demo', recordType: 'user', recordId: u.user.id });
    return { ok: true };
  });

  let lastReset = 0;
  app.post('/api/admin/demo/reset', async (req, reply) => {
    if (!config.demoMode) throw new AppError(404, 'not_found', 'Demo mode is not enabled');
    requirePerm(req.actor, 'admin.system');
    const [org] = await getDb().select({ dataMode: s.organizations.dataMode }).from(s.organizations).where(eq(s.organizations.id, req.actor.orgId));
    if (org?.dataMode !== 'sample') throw new AppError(403, 'forbidden', 'Only a sample-data organisation can be reset');
    if (Date.now() - lastReset < 60_000) throw ruleViolation('The demo was reset less than a minute ago. Try again shortly.');
    lastReset = Date.now();
    req.log.warn({ by: req.actor.email }, 'demo reset requested');
    const { resetSampleData } = await import('../seed/sample');
    await resetSampleData();
    // Every session was removed with the old data; clear this browser's cookie too.
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/health', async () => {
    const db = getDb();
    const t = Date.now();
    await db.execute(sql`select 1`);
    return { ok: true, db: 'up', dbLatencyMs: Date.now() - t, time: new Date().toISOString() };
  });
}
