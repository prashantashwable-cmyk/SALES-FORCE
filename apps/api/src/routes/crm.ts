import type { FastifyInstance } from 'fastify';
import {
  accountCreate, accountUpdate, contactCreate, contactUpdate, leadAssign, leadCreate, leadQualify, leadUpdate, opportunityUpdate, portalUserCreate,
  productCreate, productUpdate, quotationCreate, quotationDecision, quotationDraftUpdate, quotationRevise, siteCreate, siteUpdate,
  surveyReportSave, surveyRequest, surveySchedule, surveySubmit, versionField,
} from '@aiec/shared';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { withTx } from '../app';
import { getDb, schema as s } from '../db';
import { requirePerm } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest } from '../lib/errors';
import { getVisible } from '../lib/records';
import { updateVersioned } from '../lib/transition';
import { defined, diff } from '../lib/util';
import * as crm from '../services/crm';
import * as surveys from '../services/surveys';
import * as quotes from '../services/quotations';
import { createProduct, updateProduct } from '../services/catalog';
import { parseListQuery } from './core';

const idParam = (req: any) => (req.params as { id: string }).id;
const ver = z.object(versionField);
const reasonBody = z.object({ reason: z.string().trim().min(1).max(2000), ...versionField });
const commentBody = z.object({ comment: z.string().trim().max(2000).nullish(), ...versionField });

export async function crmRoutes(app: FastifyInstance) {
  // ---- Leads ---------------------------------------------------------------
  app.post('/api/leads', async (req) => withTx(req, (tx, a) => crm.createLead(tx, a, leadCreate.parse(req.body))));
  app.patch('/api/leads/:id', async (req) => withTx(req, (tx, a) => crm.updateLead(tx, a, idParam(req), leadUpdate.parse(req.body))));
  app.post('/api/leads/:id/assign', async (req) => {
    const b = leadAssign.parse(req.body);
    return withTx(req, (tx, a) => crm.assignLead(tx, a, idParam(req), b.ownerId, b.reason, b.version));
  });
  app.post('/api/leads/:id/qualify', async (req) => withTx(req, (tx, a) => crm.qualifyLead(tx, a, idParam(req), leadQualify.parse(req.body))));
  app.post('/api/leads/:id/duplicate-review', async (req) => {
    const b = z.object({ decision: z.enum(['not_duplicate', 'merged']), note: z.string().max(1000).optional() }).parse(req.body);
    await withTx(req, (tx, a) => crm.resolveDuplicate(tx, a, idParam(req), b.decision, b.note));
    return { ok: true };
  });
  app.post('/api/leads/import', async (req) => {
    let csv: string; let dryRun = true;
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file) throw badRequest('Attach a CSV file');
      csv = (await file.toBuffer()).toString('utf8');
      dryRun = (file.fields as any)?.dryRun?.value !== 'false';
    } else {
      const b = z.object({ csv: z.string().min(1).max(5_000_000), dryRun: z.boolean().default(true) }).parse(req.body);
      csv = b.csv; dryRun = b.dryRun;
    }
    return withTx(req, (tx, a) => crm.importLeads(tx, a, csv, dryRun));
  });
  app.get('/api/leads/export', async (req, reply) => {
    const csv = await withTx(req, (tx, a) => crm.exportLeadsCsv(tx, a, parseListQuery(req.query as any)));
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`);
    return csv;
  });

  // ---- Accounts, contacts, sites, portal users -----------------------------
  app.post('/api/accounts', async (req) => withTx(req, (tx, a) => crm.createAccount(tx, a, accountCreate.parse(req.body))));
  app.patch('/api/accounts/:id', async (req) => withTx(req, (tx, a) => crm.updateAccount(tx, a, idParam(req), accountUpdate.parse(req.body))));
  app.post('/api/contacts', async (req) => withTx(req, (tx, a) => crm.createContact(tx, a, contactCreate.parse(req.body))));
  app.patch('/api/contacts/:id', async (req) => {
    const b = contactUpdate.parse(req.body);
    return withTx(req, async (tx, a) => {
      requirePerm(a, 'account.update');
      const [c] = await tx.select().from(s.contacts).where(eqId(s.contacts.id, idParam(req)));
      if (!c) throw badRequest('Unknown contact');
      await getVisible(tx, a, 'account', c.accountId, { raw: true });
      const { version, ...rest } = b;
      const updated = await updateVersioned(tx, s.contacts, c.id, version, defined(rest as any), a);
      const d = diff(c, updated);
      if (d.changed.length) await audit(tx, a, { action: 'contact.update', recordType: 'account', recordId: c.accountId, before: d.before, after: d.after });
      return updated;
    });
  });
  app.post('/api/sites', async (req) => withTx(req, (tx, a) => crm.createSite(tx, a, siteCreate.parse(req.body))));
  app.patch('/api/sites/:id', async (req) => {
    const b = siteUpdate.parse(req.body);
    return withTx(req, async (tx, a) => {
      requirePerm(a, 'account.update');
      const [site] = await tx.select().from(s.sites).where(eqId(s.sites.id, idParam(req)));
      if (!site) throw badRequest('Unknown site');
      await getVisible(tx, a, 'account', site.accountId, { raw: true });
      const { version, ...rest } = b;
      const values: Record<string, unknown> = defined(rest as any);
      for (const k of ['latitude', 'longitude']) if (typeof values[k] === 'number') values[k] = String(values[k]);
      const updated = await updateVersioned(tx, s.sites, site.id, version, values, a);
      const d = diff(site, updated);
      if (d.changed.length) await audit(tx, a, { action: 'site.update', recordType: 'account', recordId: site.accountId, before: d.before, after: d.after });
      return updated;
    });
  });
  app.get('/api/accounts/:id/overview', async (req) => {
    const db = getDb();
    const account = await getVisible(db, req.actor, 'account', idParam(req));
    const [contacts, sites] = await Promise.all([
      db.select().from(s.contacts).where(eqId(s.contacts.accountId, account.id)),
      db.select().from(s.sites).where(eqId(s.sites.accountId, account.id)),
    ]);
    const internal = req.actor.kind === 'internal';
    return { account, contacts: contacts.map((c) => (internal ? c : { ...c, userId: undefined })), sites };
  });
  app.post('/api/portal-users', async (req) => {
    const b = portalUserCreate.parse(req.body);
    return withTx(req, (tx, a) => crm.createPortalUser(tx, a, b.contactId, b.email, b.phone));
  });

  // ---- Opportunities -------------------------------------------------------
  app.patch('/api/opportunities/:id', async (req) => withTx(req, (tx, a) => crm.updateOpportunity(tx, a, idParam(req), opportunityUpdate.parse(req.body))));

  // ---- Surveys -------------------------------------------------------------
  app.post('/api/surveys', async (req) => withTx(req, (tx, a) => surveys.requestSurvey(tx, a, surveyRequest.parse(req.body))));
  app.post('/api/surveys/:id/schedule', async (req) => {
    const b = surveySchedule.parse(req.body);
    return withTx(req, (tx, a) => surveys.scheduleSurvey(tx, a, idParam(req), b.surveyorId, b.scheduledAt, b.version));
  });
  app.put('/api/surveys/:id/report', async (req) => withTx(req, (tx, a) => surveys.saveSurveyReport(tx, a, idParam(req), surveyReportSave.parse(req.body))));
  app.get('/api/surveys/:id/full', async (req) => {
    const db = getDb();
    const survey = await getVisible(db, req.actor, 'survey', idParam(req));
    const [measurements, evidence] = await Promise.all([
      db.select().from(s.surveyMeasurements).where(eqId(s.surveyMeasurements.surveyId, survey.id)),
      db.select().from(s.surveyEvidence).where(eqId(s.surveyEvidence.surveyId, survey.id)),
    ]);
    return { survey, measurements, evidence };
  });
  app.post('/api/surveys/:id/evidence', async (req) => {
    const file = await req.file();
    if (!file) throw badRequest('Attach a photograph');
    const buffer = await file.toBuffer();
    const f = (k: string) => ((file.fields as any)?.[k]?.value as string | undefined) || undefined;
    return withTx(req, (tx, a) => surveys.addSurveyEvidence(tx, a, idParam(req), { buffer, filename: file.filename, mimetype: file.mimetype }, {
      category: f('category') ?? 'other', caption: f('caption'), capturedAt: f('capturedAt'), latitude: f('latitude'), longitude: f('longitude'),
    }));
  });
  app.post('/api/surveys/:id/submit', async (req) => {
    const b = surveySubmit.parse(req.body);
    return withTx(req, (tx, a) => surveys.submitSurvey(tx, a, idParam(req), b.attestation, b.version));
  });

  // ---- Catalogue -----------------------------------------------------------
  app.post('/api/products', async (req) => withTx(req, (tx, a) => createProduct(tx, a, productCreate.parse(req.body))));
  app.patch('/api/products/:id', async (req) => withTx(req, (tx, a) => updateProduct(tx, a, idParam(req), productUpdate.parse(req.body))));

  // ---- Quotations ----------------------------------------------------------
  app.post('/api/quotations', async (req) => withTx(req, (tx, a) => quotes.createQuotation(tx, a, quotationCreate.parse(req.body))));
  app.get('/api/quotations/:id/full', async (req) => withTx(req, (tx, a) => quotes.getFullQuotation(tx, a, idParam(req))));
  app.put('/api/quotations/:id/draft', async (req) => withTx(req, (tx, a) => quotes.updateDraft(tx, a, idParam(req), quotationDraftUpdate.parse(req.body))));
  app.post('/api/quotations/:id/submit', async (req) => withTx(req, (tx, a) => quotes.submitQuotation(tx, a, idParam(req), ver.parse(req.body ?? {}).version)));
  app.post('/api/quotations/:id/review', async (req) => {
    const b = commentBody.parse(req.body ?? {});
    return withTx(req, (tx, a) => quotes.reviewQuotation(tx, a, idParam(req), b.comment ?? null, b.version));
  });
  app.post('/api/quotations/:id/request-changes', async (req) => {
    const b = reasonBody.parse(req.body);
    return withTx(req, (tx, a) => quotes.requestQuotationChanges(tx, a, idParam(req), b.reason, b.version));
  });
  app.post('/api/quotations/:id/send', async (req) => withTx(req, (tx, a) => quotes.sendQuotation(tx, a, idParam(req), ver.parse(req.body ?? {}).version)));
  app.post('/api/quotations/:id/viewed', async (req) => { await withTx(req, (tx, a) => quotes.markViewed(tx, a, idParam(req))); return { ok: true }; });
  app.post('/api/quotations/:id/revise', async (req) => {
    const b = quotationRevise.parse(req.body);
    return withTx(req, (tx, a) => quotes.reviseQuotation(tx, a, idParam(req), b.changeSummary, b.version));
  });
  app.post('/api/quotations/:id/decision', async (req) => {
    const b = quotationDecision.parse(req.body);
    return withTx(req, (tx, a) => quotes.recordDecision(tx, a, idParam(req), b.decision, b.note, b.acceptedBy, b.version));
  });
  app.get('/api/quotations/:id/preview.pdf', async (req, reply) => {
    const pdf = await withTx(req, async (tx, a) => {
      const full = await quotes.getFullQuotation(tx, a, idParam(req));
      if (!full.current) throw badRequest('No version of this quotation is available to you yet');
      return quotes.buildPdf(tx, a, full.quotation, full.current as any);
    });
    reply.header('content-type', 'application/pdf').header('content-disposition', 'inline; filename="quotation-preview.pdf"');
    return reply.send(pdf);
  });
}

function eqId(col: any, v: string) { return eq(col, v); }
