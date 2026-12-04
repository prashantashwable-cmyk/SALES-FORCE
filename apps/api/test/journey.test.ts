/**
 * End-to-end business journey through the HTTP API, with each step performed by the role
 * that owns it: lead → survey → quotation → customer acceptance → partner onboarding →
 * proposal → selection → project → installation → inspection → handover → payment →
 * commission → closure → asset → service → refund → statement → settlement.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { closeDb } from '../src/db';
import { ADMIN_EMAIL, Client, createInternalUser, expectOk, login, loginOtp, makeApp, png, resetDatabase } from './helpers';

let app: FastifyInstance;
const c: Record<string, Client> = {};
const id: Record<string, any> = {};
const today = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

beforeAll(async () => {
  const { orgId } = await resetDatabase();
  app = await makeApp();
  const sm = await createInternalUser(orgId, ['sales_manager'], 'Sana Manager', 'sm@test.aiec');
  await createInternalUser(orgId, ['sales_manager'], 'Second Manager', 'sm2@test.aiec');
  await createInternalUser(orgId, ['sales_rep'], 'Ravi Rep', 'sr@test.aiec', sm.id);
  await createInternalUser(orgId, ['surveyor'], 'Suresh Surveyor', 'sv@test.aiec');
  await createInternalUser(orgId, ['estimator'], 'Esha Estimator', 'es@test.aiec');
  await createInternalUser(orgId, ['project_manager'], 'Prakash PM', 'pm@test.aiec');
  await createInternalUser(orgId, ['qa_inspector'], 'Qadir QA', 'qa@test.aiec');
  await createInternalUser(orgId, ['finance_manager'], 'Farah Finance', 'fm@test.aiec');
  await createInternalUser(orgId, ['finance_manager'], 'Firoz Finance', 'fm2@test.aiec');
  await createInternalUser(orgId, ['executive'], 'Esther Executive', 'ex@test.aiec');
  await createInternalUser(orgId, ['service_manager'], 'Sam Service', 'svc@test.aiec');
  for (const [k, e] of Object.entries({ sa: ADMIN_EMAIL, sm: 'sm@test.aiec', sm2: 'sm2@test.aiec', sr: 'sr@test.aiec', sv: 'sv@test.aiec', es: 'es@test.aiec', pm: 'pm@test.aiec', qa: 'qa@test.aiec', fm: 'fm@test.aiec', fm2: 'fm2@test.aiec', ex: 'ex@test.aiec', svc: 'svc@test.aiec' })) {
    c[k] = await login(app, e);
  }
  const me = await c.sv.get('/api/auth/me');
  id.surveyorId = me.body.user.id;
  id.pmId = (await c.pm.get('/api/auth/me')).body.user.id;
  id.qaId = (await c.qa.get('/api/auth/me')).body.user.id;
});

afterAll(async () => {
  await app?.close();
  await closeDb();
});

/** Approve every pending level of an approval request with the given clients, in order. */
async function approveChain(approvalRecordType: string, recordId: string, approvers: Client[]) {
  for (const who of approvers) {
    const list = expectOk(await c.sa.get(`/api/records/${approvalRecordType}/${recordId}/approvals`), 'list approvals');
    const pending = list.rows.find((r: any) => r.status === 'pending');
    expect(pending, 'pending approval').toBeTruthy();
    expectOk(await who.post(`/api/approvals/${pending.id}/decide`, { decision: 'approved', comment: 'Reviewed and approved' }), 'decide approval');
  }
}

describe('Journey 1: lead to quotation acceptance', () => {
  it('sales rep captures a lead and gets a first-contact task', async () => {
    const lead = expectOk(await c.sr.post('/api/leads', {
      customerName: 'Shree Residency CHS', mobile: '9822001100', email: 'secretary@shree.test', customerType: 'housing_society',
      siteAddress: 'Survey 12, Baner Road', city: 'Pune', state: 'Maharashtra', pincode: '411045', source: 'website',
      elevatorCategory: 'passenger', floors: 8, liftsRequired: 1, estimatedBudget: 1800000_00,
    }), 'create lead');
    id.lead = lead;
    expect(lead.number).toMatch(/^LEAD-\d{4}-\d{5}$/);
    expect(lead.status).toBe('new');
    const tasks = expectOk(await c.sr.get('/api/tasks/mine'), 'tasks');
    expect(tasks.rows.some((t: any) => t.recordId === lead.id)).toBe(true);
  });

  it('flags a possible duplicate enquiry', async () => {
    const dup = expectOk(await c.sr.post('/api/leads', { customerName: 'Shree Residency', mobile: '+91 98220 01100', customerType: 'housing_society', source: 'phone' }), 'dup lead');
    expect(dup.possibleDuplicateOf).toBe(id.lead.id);
    expectOk(await c.sm.post(`/api/leads/${dup.id}/duplicate-review`, { decision: 'merged', note: 'Same society' }), 'merge dup');
    const after = expectOk(await c.sm.get(`/api/records/lead/${dup.id}`), 'get dup');
    expect(after.record.status).toBe('lost');
  });

  it('contacts and qualifies the lead into account, contact, site and opportunity', async () => {
    const tr = await c.sr.post(`/api/records/lead/${id.lead.id}/transition`, { action: 'mark_contacted', comment: 'Called secretary' });
    expectOk(tr, 'mark contacted');
    const q = expectOk(await c.sr.post(`/api/leads/${id.lead.id}/qualify`, { contactDesignation: 'Secretary' }), 'qualify');
    id.opportunityId = q.opportunity.id;
    id.accountId = q.account.id;
    id.contactId = q.contact.id;
    id.siteId = q.site.id;
    expect(q.lead.status).toBe('qualified');
  });

  it('runs a site survey: request, schedule, record, submit, independent review', async () => {
    const sv = expectOk(await c.sr.post('/api/surveys', { opportunityId: id.opportunityId }), 'request survey');
    id.surveyId = sv.id;
    expectOk(await c.sm.post(`/api/surveys/${sv.id}/schedule`, { surveyorId: id.surveyorId, scheduledAt: plusDays(1) }), 'schedule');
    expectOk(await c.sv.post(`/api/records/survey/${sv.id}/transition`, { action: 'start' }), 'start survey');
    expectOk(await c.sv.put(`/api/surveys/${sv.id}/report`, {
      report: { shaftWidthMm: 1800, shaftDepthMm: 1700, pitDepthMm: 1500, powerSupply: '3-phase available' }, readinessStatus: 'ready_with_conditions',
      measurements: [{ key: 'shaft_width', label: 'Shaft width', value: 1800, unit: 'mm' }], observations: 'Pit needs waterproofing',
    }), 'save report');
    const noPhoto = await c.sv.post(`/api/surveys/${sv.id}/submit`, { attestation: 'Measurements taken on site' });
    expect(noPhoto.status).toBe(422);
    expectOk(await c.sv.upload(`/api/surveys/${sv.id}/evidence`, { name: 'shaft.png', type: 'image/png', data: png(1) }, { category: 'shaft', latitude: '18.5590', longitude: '73.7868' }), 'evidence');
    expectOk(await c.sv.post(`/api/surveys/${sv.id}/submit`, { attestation: 'Measurements taken on site' }), 'submit');
    const self = await c.sv.post(`/api/records/survey/${sv.id}/transition`, { action: 'begin_review' });
    expect(self.status).toBe(403);
    expectOk(await c.sm.post(`/api/records/survey/${sv.id}/transition`, { action: 'begin_review' }), 'begin review');
    expectOk(await c.sm.post(`/api/records/survey/${sv.id}/transition`, { action: 'approve', comment: 'Feasible with pit waterproofing' }), 'approve survey');
  });

  it('builds, reviews, sends a quotation; the customer accepts it in the portal', async () => {
    const prod = expectOk(await c.es.post('/api/products', { sku: 'PAX-8S', name: 'Passenger lift 8 stops 680kg', category: 'elevator', elevatorCategory: 'passenger', unit: 'nos', unitPrice: 1500000_00, unitCost: 1100000_00, taxRateBps: 1800 }), 'product');
    const q = expectOk(await c.es.post('/api/quotations', {
      opportunityId: id.opportunityId, title: 'Passenger lift – Shree Residency', surveyId: id.surveyId,
      specs: { elevatorCategory: 'passenger', floors: 8, stops: 8, capacityKg: 680, passengers: 10, speedMps: 1, liftCount: 1 },
      items: [
        { productId: prod.id, description: 'Passenger elevator, 8 stops, 680 kg, MRL', category: 'elevator', qty: 1, unit: 'nos', unitPrice: 1500000_00, taxRateBps: 1800 },
        { description: 'Installation, testing and commissioning', category: 'installation', qty: 1, unit: 'lot', unitPrice: 150000_00, unitCost: 100000_00, taxRateBps: 1800 },
      ],
      headerDiscount: 30000_00,
    }), 'create quotation');
    id.quotationId = q.quotation?.id ?? q.id;
    const full = expectOk(await c.es.get(`/api/quotations/${id.quotationId}/full`), 'full');
    expect(full.current.grandTotal).toBeGreaterThan(0);
    expect(full.current.items[0].unitCost).toBe(1100000_00);
    const repView = expectOk(await c.sr.get(`/api/quotations/${id.quotationId}/full`), 'rep view');
    expect(repView.current.items[0].unitCost).toBeUndefined();
    expectOk(await c.es.post(`/api/quotations/${id.quotationId}/submit`, {}), 'submit');
    expectOk(await c.sm.post(`/api/quotations/${id.quotationId}/review`, { comment: 'Pricing within limits' }), 'review');
    const sent = expectOk(await c.sr.post(`/api/quotations/${id.quotationId}/send`, {}), 'send');
    expect(sent.status).toBe('sent');

    const portal = expectOk(await c.sr.post('/api/portal-users', { contactId: id.contactId, email: 'secretary@shree.test' }), 'portal user');
    expect(portal).toBeTruthy();
    c.cust = await loginOtp(app, 'secretary@shree.test');
    const custView = expectOk(await c.cust.get(`/api/quotations/${id.quotationId}/full`), 'customer view');
    expect(custView.current.costTotal).toBeUndefined();
    expect(custView.current.marginBps).toBeUndefined();
    const pdf = await c.cust.get(`/api/quotations/${id.quotationId}/preview.pdf`);
    expect(pdf.status).toBe(200);
    expectOk(await c.cust.post(`/api/quotations/${id.quotationId}/viewed`, {}), 'viewed');
    const acc = expectOk(await c.cust.post(`/api/quotations/${id.quotationId}/decision`, { decision: 'accepted', acceptedBy: 'Hon. Secretary' }), 'accept');
    expect(acc.status).toBe('accepted');
    const lead = expectOk(await c.sr.get(`/api/records/lead/${id.lead.id}`), 'lead');
    expect(lead.record.status).toBe('won');
  });
});
