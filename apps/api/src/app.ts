import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { ZodError } from 'zod';
import { config } from './config';
import { getDb, schema as s, type Tx } from './db';
import { AppError, fromPgError, unauthorized } from './lib/errors';
import type { Actor } from './lib/actor';
import { loadActor } from './auth/actor-loader';
import { sha256 } from './auth/crypto';
import { registerRoutes } from './routes';
import './services/register-handlers';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
}

export const SESSION_COOKIE = 'aiec_session';
const PUBLIC_PREFIXES = ['/api/auth/login', '/api/auth/otp', '/api/auth/password/forgot', '/api/auth/password/reset', '/api/health', '/api/webhooks/', '/api/demo'];

/** Run `fn` in a database transaction as the request's actor. */
export function withTx<T>(req: FastifyRequest, fn: (tx: Tx, actor: Actor) => Promise<T>): Promise<T> {
  return getDb().transaction((tx) => fn(tx, req.actor));
}

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? (config.isTest ? false : { level: config.isProd ? 'info' : 'warn', redact: ['req.headers.cookie', 'req.headers.authorization'] }),
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"],
      },
    },
  });
  await app.register(cookie, { secret: config.appSecret });
  await app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute', allowList: config.isTest ? () => true : undefined });
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 10 } });

  // CSRF defence: all state-changing API calls must carry a custom header, which browsers
  // only allow same-origin (cross-site requests would need a CORS preflight we never grant).
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.url.startsWith('/api/webhooks/')) {
      if (req.headers['x-requested-with'] !== 'aiec') throw new AppError(403, 'csrf', 'Missing request header');
    }
  });

  // Session authentication for every non-public API route.
  app.addHook('preHandler', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (PUBLIC_PREFIXES.some((p) => req.url.startsWith(p))) return;
    const token = req.cookies[SESSION_COOKIE];
    if (!token) throw unauthorized();
    const db = getDb();
    const [sess] = await db.select().from(s.sessions)
      .where(and(eq(s.sessions.tokenHash, sha256(token)), isNull(s.sessions.revokedAt), gt(s.sessions.expiresAt, new Date())));
    if (!sess) throw unauthorized('Your session has expired. Please sign in again.');
    const actor = await loadActor(db, sess.userId, req.ip);
    if (!actor) throw unauthorized('Your account is not active');
    req.actor = actor;
    if (Date.now() - sess.lastSeenAt.getTime() > 60_000) {
      await db.update(s.sessions).set({ lastSeenAt: new Date() }).where(eq(s.sessions.id, sess.id));
    }
  });

  app.setErrorHandler((err: any, req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'validation', message: 'Please correct the highlighted fields', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
    }
    const pg = fromPgError(err);
    if (pg) return reply.status(pg.status).send({ error: { code: pg.code, message: pg.message, details: pg.details } });
    if (err.statusCode && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: { code: err.code ?? 'request_error', message: err.message } });
    }
    req.log.error({ err }, 'Unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong. The error has been logged.' } });
  });

  await registerRoutes(app);

  // Serve the built web app (single-origin deployment) if present.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDist = [path.resolve(here, '../../web/dist'), path.resolve(here, '../web/dist')].find((p) => existsSync(p));
  if (webDist) {
    // wildcard: files are resolved per request, so a rebuilt web app is served without a restart.
    await app.register(fastifyStatic, { root: webDist, wildcard: true, index: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: { code: 'not_found', message: 'Not found' } });
      // A missing hashed asset is a real 404, not the app shell (avoids serving HTML as JavaScript).
      if (req.url.startsWith('/assets/')) return reply.status(404).send('Not found');
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
    app.get('/', (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'));
  }
  return app;
}
