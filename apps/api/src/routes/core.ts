import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { activityCreate, approvalDecide, availableTransitions, noteCreate, taskCreate, taskUpdate, transitionInput, ROLES } from '@aiec/shared';
import { withTx } from '../app';
import { getDb, schema as s } from '../db';
import { has, hasAny, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { canEdit, getHooks } from '../lib/hooks';
import { baseConditions, getVisible, globalSearch, listRecords, resolveRefs, type ListQuery } from '../lib/records';
import { getObject, OBJECTS, REF_FIELDS } from '../lib/registry';
import { RELATED } from '../lib/related';
import { applyTransition, updateVersioned } from '../lib/transition';
import { getSetting } from '../lib/settings';
import { approvalHistory, decideApproval } from '../services/approvals';
import { getDocumentChecked, listDocuments, uploadDocument, reviewDocument } from '../services/documents';
import { createTask } from '../workflow/engine';
import { openFile, signDownload, verifyDownload } from '../integrations/storage';

export function parseListQuery(q: Record<string, any>): ListQuery {
  const filters: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) {
    const m = /^f\.(\w+)$/.exec(k);
    if (m && typeof v === 'string' && v !== '') filters[m[1]] = v;
  }
  return {
    search: typeof q.search === 'string' ? q.search : undefined,
    page: q.page ? Number(q.page) : undefined,
    pageSize: q.pageSize ? Number(q.pageSize) : undefined,
    sort: typeof q.sort === 'string' ? q.sort : undefined,
    dir: q.dir === 'desc' ? 'desc' : q.dir === 'asc' ? 'asc' : undefined,
    filters,
  };
}

const NO_GENERIC_LIST = new Set(['audit_log']);

export async function coreRoutes(app: FastifyInstance) {
  // ---- Generic records ------------------------------------------------------
  app.get('/api/records/:object', async (req) => {
    const { object } = req.params as { object: string };
    const def = getObject(object);
    if (NO_GENERIC_LIST.has(object) && !has(req.actor, 'admin.audit')) throw forbidden();
    if (!baseConditions(def, req.actor)) throw forbidden('You do not have access to these records');
    return listRecords(getDb(), req.actor, object, parseListQuery(req.query as any));
  });

  app.get('/api/records/:object/:id', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    const def = getObject(object);
    const record = await getVisible(db, req.actor, object, id);
    const refs = await resolveRefs(db, req.actor, [record]);
    const status = def.statusField ? record[def.statusField] : null;
    const transitions = def.machine && status && canEdit(object, req.actor, record)
      ? availableTransitions(def.machine, status, req.actor.perms).map((t) => ({ action: t.action, label: t.label, requires: t.requires ?? [], intent: t.intent ?? 'default', to: t.to }))
      : [];
    // Only offer related lists the viewer can actually read (no tabs that answer "no access").
    const related = (RELATED[object] ?? []).filter((r) => OBJECTS[r.object] && baseConditions(OBJECTS[r.object], req.actor)).map((r) => ({ key: r.key, label: r.label, object: r.object, fk: r.fk, objectLabel: OBJECTS[r.object]?.plural }));
    return { object, label: def.label, title: def.title(record), record, refs, transitions, related, editable: canEdit(object, req.actor, record) };
  });

  app.get('/api/records/:object/:id/related/:key', async (req) => {
    const { object, id, key } = req.params as { object: string; id: string; key: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    const rel = (RELATED[object] ?? []).find((r) => r.key === key);
    if (!rel) throw notFound('Related list');
    const q = parseListQuery(req.query as any);
    return listRecords(db, req.actor, rel.object, { ...q, filters: { ...(q.filters ?? {}), [rel.fk]: id } });
  });

  app.post('/api/records/:object/:id/transition', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const body = transitionInput.parse(req.body);
    return withTx(req, async (tx, actor) => {
      const row = await getVisible(tx, actor, object, id, { raw: true });
      if (!canEdit(object, actor, row)) throw forbidden();
      const hooks = getHooks(object, body.action);
      if (hooks.guard) await hooks.guard(tx, actor, row, body);
      const extra = hooks.extra ? hooks.extra(row, body) : undefined;
      const updated = await applyTransition(tx, actor, object, row, body.action, { reason: body.reason, comment: body.comment, expectedVersion: body.version, extra });
      if (hooks.after) await hooks.after(tx, actor, row, body, updated);
      return updated;
    });
  });

  // ---- Timeline, notes, activities -------------------------------------------
  app.get('/api/records/:object/:id/timeline', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    const rows = await db.select().from(s.activities).where(and(eq(s.activities.recordType, object), eq(s.activities.recordId, id), eq(s.activities.orgId, req.actor.orgId)))
      .orderBy(desc(s.activities.occurredAt)).limit(200);
    // Partners/customers do not see internal system/approval chatter.
    const visible = req.actor.kind === 'internal' ? rows : rows.filter((r) => ['status_change', 'site_visit', 'meeting', 'call'].includes(r.type));
    return { rows: visible, refs: await resolveRefs(db, req.actor, visible) };
  });

  app.post('/api/records/:object/:id/activities', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const body = activityCreate.parse(req.body);
    if (!has(req.actor, 'activity.create')) throw forbidden();
    return withTx(req, async (tx, actor) => {
      const row = await getVisible(tx, actor, object, id, { raw: true });
      await logActivity(tx, actor, { recordType: object, recordId: id, type: body.type, subject: body.subject, body: body.body, outcome: body.outcome, occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined });
      if (object === 'lead') {
        const patch: Record<string, unknown> = { lastActivityAt: new Date() };
        if (!row.firstContactedAt && ['call', 'meeting', 'whatsapp', 'email', 'site_visit'].includes(body.type)) patch.firstContactedAt = new Date();
        if (body.nextFollowUpAt) patch.nextFollowUpAt = new Date(body.nextFollowUpAt);
        if (body.nextAction) patch.nextAction = body.nextAction;
        await tx.update(s.leads).set(patch).where(eq(s.leads.id, id));
      }
      await tx.insert(s.communicationLogs).values({
        orgId: actor.orgId, recordType: object, recordId: id, channel: body.type === 'whatsapp' ? 'whatsapp' : body.type === 'email' ? 'email' : body.type === 'call' ? 'phone' : 'in_person',
        direction: 'outbound', subject: body.subject, body: body.body ?? null, status: 'logged', sentBy: actor.userId,
      });
      return { ok: true };
    });
  });

  app.get('/api/records/:object/:id/notes', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    const levels = req.actor.kind === 'internal' ? ['internal', 'partner', 'customer'] : req.actor.kind === 'partner' ? ['partner', 'customer'] : ['customer'];
    const rows = await db.select().from(s.notes).where(and(eq(s.notes.recordType, object), eq(s.notes.recordId, id), isNull(s.notes.deletedAt), inArray(s.notes.visibility, levels))).orderBy(desc(s.notes.createdAt));
    return { rows, refs: await resolveRefs(db, req.actor, rows) };
  });

  app.post('/api/records/:object/:id/notes', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const body = noteCreate.parse(req.body);
    return withTx(req, async (tx, actor) => {
      await getVisible(tx, actor, object, id, { raw: true });
      const visibility = actor.kind === 'internal' ? body.visibility : actor.kind === 'partner' ? 'partner' : 'customer';
      const [n] = await tx.insert(s.notes).values({ orgId: actor.orgId, recordType: object, recordId: id, body: body.body, visibility, createdBy: actor.userId, updatedBy: actor.userId }).returning();
      return n;
    });
  });

  app.get('/api/records/:object/:id/tasks', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    if (req.actor.kind !== 'internal') return { rows: [], refs: {} };
    const rows = await db.select().from(s.tasks).where(and(eq(s.tasks.recordType, object), eq(s.tasks.recordId, id))).orderBy(desc(s.tasks.createdAt));
    return { rows, refs: await resolveRefs(db, req.actor, rows) };
  });

  app.get('/api/records/:object/:id/approvals', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    if (req.actor.kind !== 'internal') return { rows: [] };
    const rows = await approvalHistory(db, object, id);
    const flat = rows.flatMap((r) => r.decisions);
    return { rows, refs: await resolveRefs(db, req.actor, [...rows, ...flat]) };
  });

  app.get('/api/records/:object/:id/audit', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    await getVisible(db, req.actor, object, id, { raw: true });
    if (req.actor.kind !== 'internal') throw forbidden();
    const rows = await db.select().from(s.auditLogs).where(and(eq(s.auditLogs.recordType, object), eq(s.auditLogs.recordId, id))).orderBy(desc(s.auditLogs.createdAt)).limit(300);
    return { rows, refs: await resolveRefs(db, req.actor, rows) };
  });

  // ---- Documents ---------------------------------------------------------------
  app.get('/api/records/:object/:id/documents', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const db = getDb();
    const rows = await listDocuments(db, req.actor, object, id);
    return { rows, refs: await resolveRefs(db, req.actor, rows) };
  });

  app.post('/api/records/:object/:id/documents', async (req) => {
    const { object, id } = req.params as { object: string; id: string };
    const parts = req.parts();
    const fields: Record<string, string> = {};
    let file: { buffer: Buffer; filename: string; mimetype: string } | null = null;
    for await (const part of parts) {
      if (part.type === 'file') {
        if (file) throw badRequest('Upload one file per request');
        file = { buffer: await part.toBuffer(), filename: part.filename, mimetype: part.mimetype };
      } else fields[part.fieldname] = String(part.value);
    }
    if (!file) throw badRequest('No file received');
    return withTx(req, (tx, actor) => uploadDocument(tx, actor, {
      recordType: object, recordId: id, category: fields.category || 'other', filename: file!.filename, mimeType: file!.mimetype, buffer: file!.buffer,
      visibility: (fields.visibility as any) || undefined, expiresOn: fields.expiresOn || null, capturedAt: fields.capturedAt ? new Date(fields.capturedAt) : null,
      latitude: fields.latitude || null, longitude: fields.longitude || null, previousVersionId: fields.previousVersionId || null, reviewRequired: fields.reviewRequired === 'true',
    }));
  });

  app.get('/api/documents/:id/link', async (req) => {
    const { id } = req.params as { id: string };
    const doc = await getDocumentChecked(getDb(), req.actor, id);
    return { ...signDownload(doc.id, req.actor.userId), name: doc.name, mimeType: doc.mimeType };
  });

  app.get('/api/documents/:id/download', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { exp?: string; sig?: string };
    if (!verifyDownload(id, req.actor.userId, Number(q.exp), String(q.sig ?? ''))) throw forbidden('This download link is invalid or has expired');
    const doc = await getDocumentChecked(getDb(), req.actor, id);
    reply.header('content-type', doc.mimeType);
    reply.header('content-disposition', `inline; filename="${encodeURIComponent(doc.name)}"`);
    reply.header('cache-control', 'private, no-store');
    reply.header('x-content-type-options', 'nosniff');
    return reply.send(openFile(doc.storageKey));
  });

  app.post('/api/documents/:id/review', async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as { decision: 'approved' | 'rejected'; comment?: string };
    if (!['approved', 'rejected'].includes(body?.decision)) throw badRequest('Invalid decision');
    return withTx(req, async (tx, actor) => { await reviewDocument(tx, actor, id, body.decision, body.comment ?? null); return { ok: true }; });
  });

  // ---- Search ------------------------------------------------------------------
  app.get('/api/search', async (req) => {
    const { q } = req.query as { q?: string };
    if (!q || q.trim().length < 2) return { results: [] };
    return { results: await globalSearch(getDb(), req.actor, q.trim()) };
  });

  // ---- Tasks -------------------------------------------------------------------
  app.get('/api/tasks/mine', async (req) => {
    const db = getDb();
    const a = req.actor;
    const { status = 'open' } = req.query as { status?: string };
    const statuses = status === 'all' ? ['open', 'in_progress', 'done', 'cancelled'] : status === 'done' ? ['done', 'cancelled'] : ['open', 'in_progress'];
    const rows = await db.select().from(s.tasks).where(and(
      eq(s.tasks.orgId, a.orgId), inArray(s.tasks.status, statuses),
      sql`(${s.tasks.assigneeId} = ${a.userId} or (${s.tasks.assigneeId} is null and ${s.tasks.assigneeRole} in (${sql.join((a.roles.length ? a.roles : ['__none__']).map((r) => sql`${r}`), sql`, `)})))`,
    )).orderBy(sql`${s.tasks.dueAt} asc nulls last`, desc(s.tasks.createdAt)).limit(300);
    return { rows, refs: await resolveRefs(db, a, rows) };
  });

  app.post('/api/tasks', async (req) => {
    const body = taskCreate.parse(req.body);
    if (req.actor.kind !== 'internal') throw forbidden();
    return withTx(req, async (tx, actor) => {
      if (body.recordType && body.recordId) await getVisible(tx, actor, body.recordType, body.recordId, { raw: true });
      const id = await createTask(tx, actor, { ...body, dueAt: body.dueAt ? new Date(body.dueAt) : null });
      return { id };
    });
  });

  app.patch('/api/tasks/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = taskUpdate.parse(req.body);
    return withTx(req, async (tx, actor) => {
      const task = await getVisible(tx, actor, 'task', id, { raw: true });
      if (task.recordType === 'approval_request' && body.status === 'done') throw ruleViolation('Approval tasks complete automatically when the approval is decided');
      const patch: Record<string, unknown> = {};
      if (body.status) {
        patch.status = body.status;
        if (body.status === 'done' || body.status === 'cancelled') { patch.completedAt = new Date(); patch.completedBy = actor.userId; }
      }
      if (body.assigneeId !== undefined) patch.assigneeId = body.assigneeId;
      if (body.dueAt !== undefined) patch.dueAt = body.dueAt ? new Date(body.dueAt) : null;
      if (task.assigneeId == null && body.status === 'in_progress') patch.assigneeId = actor.userId; // claim from role queue
      const updated = await updateVersioned(tx, s.tasks, id, body.version, patch, actor);
      await audit(tx, actor, { action: 'task.update', recordType: 'task', recordId: id, before: { status: task.status, assigneeId: task.assigneeId }, after: patch });
      return updated;
    });
  });

  // ---- Approvals ------------------------------------------------------------------
  app.get('/api/approvals/pending', async (req) => {
    const db = getDb();
    const a = req.actor;
    if (a.kind !== 'internal') return { rows: [], refs: {} };
    const rows = await db.select().from(s.approvalRequests).where(and(
      eq(s.approvalRequests.orgId, a.orgId), eq(s.approvalRequests.status, 'pending'),
      // Segregation of duties: your own requests are not in your queue (you cannot decide them).
      sql`${s.approvalRequests.requestedBy} is distinct from ${a.userId}`,
      a.roles.includes('super_admin') ? undefined : sql`(${s.approvalRequests.levels} -> ${s.approvalRequests.currentLevel} ->> 'role') in (${sql.join((a.roles.length ? a.roles : ['__none__']).map((r) => sql`${r}`), sql`, `)})`,
    )).orderBy(asc(s.approvalRequests.requestedAt));
    return { rows, refs: await resolveRefs(db, a, rows) };
  });

  app.post('/api/approvals/:id/decide', async (req) => {
    const { id } = req.params as { id: string };
    const body = approvalDecide.parse(req.body);
    return withTx(req, (tx, actor) => decideApproval(tx, actor, id, body.decision, body.comment ?? null, body.version));
  });

  app.get('/api/approvals/:id', async (req) => {
    const { id } = req.params as { id: string };
    const db = getDb();
    const r = await getVisible(db, req.actor, 'approval_request', id);
    const decisions = await db.select().from(s.approvalDecisions).where(eq(s.approvalDecisions.approvalRequestId, id)).orderBy(asc(s.approvalDecisions.decidedAt));
    return { record: r, decisions, refs: await resolveRefs(db, req.actor, [r, ...decisions]) };
  });

  // ---- Notifications -----------------------------------------------------------------
  app.get('/api/notifications', async (req) => {
    const db = getDb();
    const rows = await db.select().from(s.notifications).where(eq(s.notifications.userId, req.actor.userId)).orderBy(desc(s.notifications.createdAt)).limit(100);
    const [{ unread }] = await db.select({ unread: sql<number>`count(*)::int` }).from(s.notifications).where(and(eq(s.notifications.userId, req.actor.userId), isNull(s.notifications.readAt)));
    return { rows, unread };
  });

  app.post('/api/notifications/read', async (req) => {
    const { ids } = (req.body ?? {}) as { ids?: string[] };
    const db = getDb();
    await db.update(s.notifications).set({ readAt: new Date() }).where(and(eq(s.notifications.userId, req.actor.userId), isNull(s.notifications.readAt), ids?.length ? inArray(s.notifications.id, ids) : undefined));
    return { ok: true };
  });

  // ---- Metadata & directory ------------------------------------------------------------
  app.get('/api/meta', async (req) => {
    const db = getDb();
    const a = req.actor;
    const picks = await db.select().from(s.picklistValues).where(and(eq(s.picklistValues.orgId, a.orgId), eq(s.picklistValues.active, true))).orderBy(asc(s.picklistValues.list), asc(s.picklistValues.sort), asc(s.picklistValues.label));
    const picklists: Record<string, { value: string; label: string }[]> = {};
    for (const p of picks) (picklists[p.list] ??= []).push({ value: p.value, label: p.label });
    const settings = a.kind === 'internal'
      ? { tax: await getSetting(db, a.orgId, 'tax'), quotation: await getSetting(db, a.orgId, 'quotation'), project: await getSetting(db, a.orgId, 'project'), quotation_approvals: hasAny(a, 'quotation.view_cost', 'admin.settings') ? await getSetting(db, a.orgId, 'quotation_approvals') : undefined }
      : {};
    const objects = Object.values(OBJECTS).map((o) => ({ key: o.key, label: o.label, plural: o.plural, statusField: o.statusField ?? null, machine: o.machine ?? null, dateField: o.dateField ?? null }));
    return { picklists, settings, objects, refFields: REF_FIELDS, roles: Object.entries(ROLES).map(([key, r]) => ({ key, label: r.label, kind: r.kind })) };
  });

  app.get('/api/directory/users', async (req) => {
    const { role, search, partnerId } = req.query as { role?: string; search?: string; partnerId?: string };
    const db = getDb();
    const a = req.actor;
    if (a.kind === 'customer') return { rows: [] };
    const conds = [eq(s.users.orgId, a.orgId), eq(s.users.status, 'active'), isNull(s.users.deletedAt)];
    if (a.kind === 'partner') {
      if (!a.partnerIds.length) return { rows: [] };
      conds.push(sql`${s.users.id} in (select user_id from partner_user_assignments where active and partner_id in (${sql.join(a.partnerIds.map((x) => sql`${x}`), sql`, `)}))`);
    }
    else if (partnerId && /^[0-9a-f-]{36}$/i.test(partnerId) && (has(a, 'workorder.manage') || has(a, 'service.assign') || has(a, 'partner.read_all'))) {
      // Internal managers assigning a partner's staff (e.g. technicians to a work order) see that partner's active users only.
      conds.push(sql`${s.users.id} in (select user_id from partner_user_assignments where active and partner_id = ${partnerId})`);
    }
    else conds.push(eq(s.users.userType, 'internal'));
    if (role) conds.push(sql`${s.users.id} in (select ura.user_id from user_role_assignments ura join roles r on r.id = ura.role_id where r.key = ${role})`);
    if (search) conds.push(sql`${s.users.name} ilike ${'%' + search.replace(/[%_\\]/g, (ch) => `\\${ch}`) + '%'}`);
    const rows = await db.select({ id: s.users.id, name: s.users.name, title: s.users.title, email: s.users.email }).from(s.users).where(and(...conds)).orderBy(asc(s.users.name)).limit(200);
    return { rows };
  });
}

export function actorOf(req: FastifyRequest): Actor {
  return req.actor;
}
