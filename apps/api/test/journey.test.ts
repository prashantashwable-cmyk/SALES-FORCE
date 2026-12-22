/**
 * End-to-end business journey through the HTTP API, with each step performed by the role
 * that owns it: lead → survey → quotation → customer acceptance → partner onboarding →
 * proposal → selection → project → installation → inspection → handover → payment →
 * commission → closure → asset → service → refund → statement → settlement.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { closeDb, getDb } from '../src/db';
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

describe('Journey 2: licensed partner onboarding, proposal and selection', () => {
  it('onboards a partner only after every required document is verified', async () => {
    const p = expectOk(await c.sa.post('/api/partners', {
      companyName: 'Deccan Lift Engineers Pvt Ltd', registeredAddress: 'Plot 4, Bhosari MIDC', city: 'Pune', state: 'Maharashtra', pincode: '411026',
      gstin: '27AABCD1234E1Z5', pan: 'AABCD1234E', contactPerson: 'Mahesh Kulkarni', phone: '9890011122', email: 'admin@deccanlift.test',
      elevatorCategories: ['passenger'], experienceYears: 12, bankAccountName: 'Deccan Lift Engineers', bankAccountNumber: '001122334455', bankIfsc: 'HDFC0001234',
    }), 'create partner');
    id.partnerId = p.id;
    const early = await c.sa.post(`/api/partners/${p.id}/approve`, { comment: 'too soon' });
    expect(early.status).toBe(422);
    expectOk(await c.sa.post(`/api/records/partner/${p.id}/transition`, { action: 'start_review' }), 'start review');
    const blocked = await c.sa.post(`/api/records/partner/${p.id}/transition`, { action: 'send_for_verification' });
    expect(blocked.status).toBe(422);

    const docIds: string[] = [];
    for (const [i, docType] of ['gst_registration', 'trade_licence', 'lift_contractor_licence', 'insurance'].entries()) {
      const file = expectOk(await c.sa.upload(`/api/records/partner/${p.id}/documents`, { name: `${docType}.png`, type: 'image/png', data: png(100 + i) }, { category: 'licence' }), 'upload');
      const pd = expectOk(await c.sa.post(`/api/partners/${p.id}/documents`, { docType, referenceNumber: `REF-${i}`, issuedOn: '2025-04-01', expiresOn: '2028-03-31', documentId: file.id }), 'partner doc');
      docIds.push(pd.id);
    }
    expectOk(await c.sa.post(`/api/records/partner/${p.id}/transition`, { action: 'send_for_verification' }), 'send for verification');
    const noRemarks = await c.sa.post(`/api/partner-documents/${docIds[0]}/review`, { decision: 'rejected' });
    expect(noRemarks.status).toBe(422);
    for (const d of docIds) expectOk(await c.sa.post(`/api/partner-documents/${d}/review`, { decision: 'verified' }), 'verify doc');
    const noAreas = await c.sa.post(`/api/partners/${p.id}/approve`, { comment: 'Docs verified' });
    expect(noAreas.status).toBe(422);
    expectOk(await c.sa.put(`/api/partners/${p.id}/service-areas`, { areas: [{ state: 'Maharashtra', city: 'Pune' }] }), 'areas');
    expectOk(await c.sa.put(`/api/partners/${p.id}/capabilities`, { capabilities: [{ elevatorCategory: 'passenger', maxFloors: 30, canInstall: true, canMaintain: true }] }), 'capabilities');
    expectOk(await c.sa.post(`/api/partners/${p.id}/approve`, { comment: 'Documents, area and capability verified' }), 'approve');
    const act = expectOk(await c.sa.post(`/api/partners/${p.id}/activate`, {}), 'activate');
    expect(act.status).toBe('active');

    const admin = expectOk(await c.sa.post(`/api/partners/${p.id}/users`, { name: 'Mahesh Kulkarni', email: 'admin@deccanlift.test', partnerRole: 'admin' }), 'partner admin');
    const tech = expectOk(await c.sa.post(`/api/partners/${p.id}/users`, { name: 'Tukaram Technician', email: 'tech@deccanlift.test', partnerRole: 'technician' }), 'technician');
    id.techId = tech.id;
    id.partnerAdminId = admin.id;
    c.padmin = await loginOtp(app, 'admin@deccanlift.test');
    c.tech = await loginOtp(app, 'tech@deccanlift.test');

    // a second partner that never gets verified must not be invitable
    const p2 = expectOk(await c.sa.post('/api/partners', { companyName: 'Unverified Lifts', registeredAddress: 'Somewhere', contactPerson: 'X', phone: '9000000001', email: 'x@unverified.test' }), 'partner 2');
    id.partner2Id = p2.id;
  });

  it('invites only eligible partners and keeps the customer identity from them until selection', async () => {
    const elig = expectOk(await c.sm.get(`/api/opportunities/${id.opportunityId}/eligible-partners`), 'eligible');
    expect(elig.rows.map((r: any) => r.id)).toEqual([id.partnerId]);
    const bad = await c.sm.post('/api/proposals/invite', { opportunityId: id.opportunityId, partnerIds: [id.partner2Id] });
    expect(bad.status).toBe(422);
    const inv = expectOk(await c.sm.post('/api/proposals/invite', { opportunityId: id.opportunityId, partnerIds: [id.partnerId], quotationId: id.quotationId, note: 'Please quote for supply and installation' }), 'invite');
    id.proposalId = inv.rows[0].id;
    const brief = expectOk(await c.padmin.get(`/api/proposals/${id.proposalId}/brief`), 'brief');
    expect(JSON.stringify(brief)).not.toContain('9822001100');
    expect(JSON.stringify(brief)).not.toContain('Shree Residency');
    // Reference labels must not leak customer identity either (e.g. "OPP-… · <customer>").
    const rec = expectOk(await c.padmin.get(`/api/records/partner_proposal/${id.proposalId}`), 'proposal as partner');
    expect(JSON.stringify(rec)).not.toContain('Shree Residency');
    const lst = expectOk(await c.padmin.get('/api/records/partner_proposal'), 'proposals as partner');
    expect(JSON.stringify(lst)).not.toContain('Shree Residency');
    const leadPeek = await c.padmin.get(`/api/records/lead/${id.lead.id}`);
    expect([403, 404]).toContain(leadPeek.status);
  });

  it('partner submits a proposal; AIEC checks compliance and gets two-level selection approval', async () => {
    const badSplit = await c.padmin.post(`/api/proposals/${id.proposalId}/submit`, {
      amount: 1300000_00, scopeOfWork: 'Supply and install', deliveryWeeks: 8, installationWeeks: 4, warrantyMonths: 12, validUntil: '2027-03-31',
      paymentMilestones: [{ name: 'Advance', percentageBps: 3000, dueDays: 0 }, { name: 'Completion', percentageBps: 6000, dueDays: 60 }],
    });
    expect(badSplit.status).toBe(422);
    expectOk(await c.padmin.post(`/api/proposals/${id.proposalId}/submit`, {
      amount: 1300000_00, scopeOfWork: 'Supply, installation, testing and commissioning of one 8-stop passenger elevator', exclusions: 'Civil works',
      deliveryWeeks: 8, installationWeeks: 4, warrantyMonths: 12, validUntil: '2027-03-31',
      paymentMilestones: [{ name: 'Advance', percentageBps: 3000, dueDays: 0 }, { name: 'Material delivery', percentageBps: 5000, dueDays: 45 }, { name: 'Handover', percentageBps: 2000, dueDays: 90 }],
    }), 'submit proposal');
    const tooEarly = await c.sm.post(`/api/proposals/${id.proposalId}/request-selection`, { justification: 'Only compliant bid' });
    expect(tooEarly.status).toBe(422);
    expectOk(await c.sm.post(`/api/proposals/${id.proposalId}/compliance`, { scopeComplete: true, documentsValid: true, technicalCompliant: true, notes: 'Meets spec' }), 'compliance');
    const cmp = expectOk(await c.sm.get(`/api/opportunities/${id.opportunityId}/proposals/compare`), 'compare');
    expect(cmp.proposals.length).toBe(1);
    expect(cmp.proposals[0].aiecMargin).toBeDefined();
    expectOk(await c.sm.post(`/api/proposals/${id.proposalId}/request-selection`, { justification: 'Compliant, verified licences, strongest local track record' }), 'request selection');
    // the requester cannot approve their own request
    const list = expectOk(await c.sa.get(`/api/records/partner_proposal/${id.proposalId}/approvals`), 'approvals');
    const pending = list.rows.find((r: any) => r.status === 'pending');
    const selfApprove = await c.sm.post(`/api/approvals/${pending.id}/decide`, { decision: 'approved', comment: 'self' });
    expect(selfApprove.status).toBe(403);
    // …and it is not in their queue or dashboard count, while the other sales manager sees it
    const mine = expectOk(await c.sm.get('/api/approvals/pending'), 'sm queue');
    expect(mine.rows.map((r: any) => r.id)).not.toContain(pending.id);
    const theirs = expectOk(await c.sm2.get('/api/approvals/pending'), 'sm2 queue');
    expect(theirs.rows.map((r: any) => r.id)).toContain(pending.id);
    expect(expectOk(await c.sm.get('/api/dashboard'), 'sm dash').myWork.approvalsWaiting).toBe(0);
    await approveChain('partner_proposal', id.proposalId, [c.sm2, c.ex]);
    const prop = expectOk(await c.sm.get(`/api/records/partner_proposal/${id.proposalId}`), 'proposal');
    expect(prop.record.status).toBe('selected');
    const brief = expectOk(await c.padmin.get(`/api/proposals/${id.proposalId}/brief`), 'brief after');
    expect(JSON.stringify(brief)).toContain('Shree Residency');
  });
});

describe('Journey 3: project, installation, quality and handover', () => {
  const tr = (who: Client, object: string, recId: string, action: string, body: Record<string, unknown> = {}) =>
    who.post(`/api/records/${object}/${recId}/transition`, { action, ...body });

  it('creates the project from the accepted quotation and selected partner', async () => {
    const r = expectOk(await c.sm.post('/api/projects', { quotationId: id.quotationId, partnerProposalId: id.proposalId, projectManagerId: id.pmId, startTarget: today }), 'create project');
    id.projectId = r.id ?? r.project?.id;
    const ov = expectOk(await c.pm.get(`/api/projects/${id.projectId}/overview`), 'overview');
    expect(ov.milestones.length).toBeGreaterThan(0);
    const scheduleTotal = ov.paymentSchedules.reduce((a: number, s: any) => a + s.amountDue, 0);
    expect(scheduleTotal).toBe(ov.project.contractValue);
    expect(ov.project.partnerContractValue).toBe(1300000_00);
    // the partner sees the project but not AIEC’s customer payment schedule
    const pv = expectOk(await c.padmin.get(`/api/projects/${id.projectId}/overview`), 'partner overview');
    expect(pv.paymentSchedules).toEqual([]);
    expect(pv.project.contractValue).toBeUndefined();
  });

  it('progresses through planning, procurement and material receipt', async () => {
    for (const a of ['confirm', 'start_planning', 'site_readiness', 'procurement']) expectOk(await tr(c.pm, 'project', id.projectId, a), a);
    const mat = expectOk(await c.pm.post('/api/materials', { projectId: id.projectId, item: 'Traction machine 680kg MRL', qty: 1, supplier: 'OEM', expectedDate: today }), 'material');
    const notReceived = await tr(c.pm, 'project', id.projectId, 'ready_for_installation');
    expect(notReceived.status).toBe(422);
    expectOk(await c.padmin.patch(`/api/materials/${mat.id}`, { status: 'received', receivedQty: 1, receivedDate: today }), 'receive material');
    expectOk(await tr(c.pm, 'project', id.projectId, 'ready_for_installation'), 'ready');
  });

  it('runs an installation work order with safety checks and photo evidence', async () => {
    const wo = expectOk(await c.pm.post('/api/work-orders', { projectId: id.projectId, category: 'installation', title: 'Install car, rails and machine', completionCriteria: 'Car runs all floors on inspection speed', technicianIds: [id.techId], dueDate: today }), 'work order');
    id.workOrderId = wo.id;
    expectOk(await tr(c.pm, 'project', id.projectId, 'start_installation'), 'start installation');
    // The technician's own assignment is reported as active (the UI offers Accept only then)
    const det0 = expectOk(await c.tech.get(`/api/work-orders/${wo.id}/detail`), 'wo detail');
    expect(det0.assignments.find((a: any) => a.userId === id.techId)?.active).toBe(true);
    expectOk(await c.tech.post(`/api/work-orders/${wo.id}/accept`, {}), 'accept');
    // Re-assigning the same technician keeps one row and their acceptance (unique index)
    const woNow = expectOk(await c.pm.get(`/api/records/work_order/${wo.id}`), 'wo').record;
    expectOk(await c.pm.post(`/api/work-orders/${wo.id}/assign`, { technicianIds: [id.techId], version: woNow.version }), 're-assign same technician');
    const det1 = expectOk(await c.tech.get(`/api/work-orders/${wo.id}/detail`), 'wo detail 2');
    expect(det1.assignments.filter((a: any) => a.userId === id.techId)).toHaveLength(1);
    expect(det1.assignments[0].acceptedAt).toBeTruthy();
    const noSafety = await tr(c.tech, 'work_order', wo.id, 'start');
    expect(noSafety.status).toBe(422);
    expectOk(await c.tech.put(`/api/work-orders/${wo.id}/progress`, { checklistState: { ppe: { done: true }, barricade: { done: true }, loto: { done: true } }, progressPct: 10 }), 'safety');
    expectOk(await tr(c.tech, 'work_order', wo.id, 'start'), 'start');
    const noEvidence = await c.tech.post(`/api/work-orders/${wo.id}/submit`, {});
    expect(noEvidence.status).toBe(422);
    expectOk(await c.tech.upload(`/api/work-orders/${wo.id}/evidence`, { name: 'before.png', type: 'image/png', data: png(201) }, { evidenceKey: 'before', latitude: '18.559', longitude: '73.787' }), 'before');
    expectOk(await c.tech.upload(`/api/work-orders/${wo.id}/evidence`, { name: 'after.png', type: 'image/png', data: png(202) }, { evidenceKey: 'after' }), 'after');
    expectOk(await c.tech.post(`/api/work-orders/${wo.id}/submit`, {}), 'submit');
    const det = expectOk(await c.pm.get(`/api/work-orders/${wo.id}/detail`), 'detail');
    const decisions = Object.fromEntries(det.evidence.map((e: any) => [e.id, 'accepted']));
    expectOk(await c.pm.post(`/api/work-orders/${wo.id}/review`, { decision: 'approve', comment: 'Evidence matches scope', evidenceDecisions: decisions }), 'approve');

    // the same photo cannot be re-used as evidence on another work order
    const wo2 = expectOk(await c.pm.post('/api/work-orders', { projectId: id.projectId, category: 'installation', title: 'Landing doors', completionCriteria: 'Doors aligned', technicianIds: [id.techId] }), 'wo2');
    await c.tech.post(`/api/work-orders/${wo2.id}/accept`, {});
    await c.tech.put(`/api/work-orders/${wo2.id}/progress`, { checklistState: { ppe: { done: true }, barricade: { done: true }, loto: { done: true } } });
    await tr(c.tech, 'work_order', wo2.id, 'start');
    const reuse = await c.tech.upload(`/api/work-orders/${wo2.id}/evidence`, { name: 'again.png', type: 'image/png', data: png(201) }, { evidenceKey: 'before' });
    expect(reuse.status).toBe(422);
    await c.tech.upload(`/api/work-orders/${wo2.id}/evidence`, { name: 'b.png', type: 'image/png', data: png(203) }, { evidenceKey: 'before' });
    await c.tech.upload(`/api/work-orders/${wo2.id}/evidence`, { name: 'a.png', type: 'image/png', data: png(204) }, { evidenceKey: 'after' });
    expectOk(await c.tech.post(`/api/work-orders/${wo2.id}/submit`, {}), 'submit wo2');
    const det2 = expectOk(await c.pm.get(`/api/work-orders/${wo2.id}/detail`), 'detail2');
    expectOk(await c.pm.post(`/api/work-orders/${wo2.id}/review`, { decision: 'approve', comment: 'OK', evidenceDecisions: Object.fromEntries(det2.evidence.map((e: any) => [e.id, 'accepted'])) }), 'approve wo2');
  });

  it('fails a final inspection, corrects the defect, and passes on reinspection', async () => {
    expectOk(await tr(c.pm, 'project', id.projectId, 'request_qa'), 'request qa');
    const tpl = expectOk(await c.pm.get('/api/inspection-templates'), 'templates').rows.find((t: any) => t.inspectionType === 'final');
    const ins = expectOk(await c.pm.post('/api/inspections', { projectId: id.projectId, templateId: tpl.id, inspectorId: id.qaId, scheduledAt: plusDays(0) }), 'schedule');
    const notInspector = await tr(c.pm, 'inspection', ins.id, 'start');
    expect(notInspector.status).toBe(403);
    expectOk(await tr(c.qa, 'inspection', ins.id, 'start'), 'start inspection');
    const items = expectOk(await c.qa.get(`/api/inspections/${ins.id}/detail`), 'detail').items;
    const results = items.map((it: any, i: number) => (i === 0 ? { key: it.key, result: 'fail', comment: 'Door gap exceeds limit', severity: 'major' } : { key: it.key, result: 'pass' }));
    const noComment = await c.qa.put(`/api/inspections/${ins.id}/results`, { items: [{ key: items[0].key, result: 'fail' }] });
    expect(noComment.status).toBe(422);
    expectOk(await c.qa.put(`/api/inspections/${ins.id}/results`, { items: results }), 'results');
    const done = expectOk(await c.qa.post(`/api/inspections/${ins.id}/complete`, { summary: 'One major defect' }), 'complete');
    expect(done.inspection.status).toBe('failed');
    expect(done.defects).toBe(1);
    const defects = expectOk(await c.pm.get(`/api/inspections/${ins.id}/detail`), 'detail').defects;
    expect(defects.length).toBe(1);
    const blocked = await tr(c.pm, 'project', id.projectId, 'qa_cleared');
    expect(blocked.status).toBe(422);

    const d = defects[0];
    expectOk(await c.pm.post(`/api/defects/${d.id}/assign`, { ownerId: id.techId, targetDate: today }), 'assign defect');
    expectOk(await tr(c.tech, 'defect', d.id, 'start_correction'), 'start correction');
    const ca = expectOk(await c.tech.post(`/api/defects/${d.id}/actions`, { action: 'Re-align landing door and adjust gap', targetDate: today }), 'corrective action');
    expectOk(await c.tech.post(`/api/corrective-actions/${ca.id}/complete`, { note: 'Gap measured at 4mm on all floors' }), 'complete action');
    expectOk(await tr(c.tech, 'defect', d.id, 'submit_for_reinspection', { comment: 'Door re-aligned, gap 4mm' }), 'submit correction');
    const re = expectOk(await c.pm.post(`/api/inspections/${ins.id}/reinspect`, { inspectorId: id.qaId, scheduledAt: plusDays(0) }), 'reinspect');
    expectOk(await tr(c.qa, 'defect', d.id, 'verify', { comment: 'Verified on site' }), 'verify defect');
    expectOk(await tr(c.qa, 'inspection', re.id, 'start'), 'start re');
    const reItems = expectOk(await c.qa.get(`/api/inspections/${re.id}/detail`), 're detail').items;
    expectOk(await c.qa.put(`/api/inspections/${re.id}/results`, { items: reItems.map((it: any) => ({ key: it.key, result: 'pass' })) }), 're results');
    const passed = expectOk(await c.qa.post(`/api/inspections/${re.id}/complete`, { summary: 'All items pass' }), 're complete');
    expect(passed.inspection.status).toBe('passed');
    expectOk(await tr(c.pm, 'project', id.projectId, 'qa_cleared'), 'qa cleared');
  });

  it('records customer handover acceptance in the portal and completes the project', async () => {
    // The customer's project page offers only related lists they can read
    const custRec = expectOk(await c.cust.get(`/api/records/project/${id.projectId}`), 'customer project');
    const relObjects = custRec.related.map((r: any) => r.object);
    expect(relObjects).toContain('payment_schedule');
    for (const hidden of ['work_order', 'inspection', 'commission_ledger']) expect(relObjects).not.toContain(hidden);
    const pmRel = expectOk(await c.pm.get(`/api/records/project/${id.projectId}`), 'pm project').related.map((r: any) => r.object);
    expect(pmRel).toContain('work_order');
    expect((await c.cust.get('/api/records/no_such_object')).status).toBe(404);
    const ho = expectOk(await c.pm.get(`/api/projects/${id.projectId}/handover`), 'handover').handover;
    const early = await c.cust.post(`/api/projects/${id.projectId}/handover/accept`, { customerAcceptedBy: 'Hon. Secretary' });
    expect(early.status).toBe(422);
    expectOk(await c.pm.put(`/api/projects/${id.projectId}/handover`, { checklist: ho.checklist.map((x: any) => ({ ...x, done: true })), notes: 'Keys, manuals and rescue training handed over' }), 'handover checklist');
    const notComplete = await tr(c.pm, 'project', id.projectId, 'complete');
    expect(notComplete.status).toBe(422);
    expectOk(await c.cust.post(`/api/projects/${id.projectId}/handover/accept`, { customerAcceptedBy: 'Hon. Secretary' }), 'customer accepts');
    const done = expectOk(await tr(c.pm, 'project', id.projectId, 'complete'), 'complete');
    expect(done.status).toBe('completed');
  });
});

describe('Journey 4: payments, commission and project closure', () => {
  it('activates a commission rule only through executive approval', async () => {
    const rule = expectOk(await c.fm.post('/api/commission-rules', { name: 'Standard 5% of collections', type: 'percentage', basis: 'collected_amount', rateBps: 500, basisExcludesTax: true, taxRateBps: 1800, effectiveFrom: '2026-01-01' }), 'rule');
    id.ruleId = rule.id;
    expect(rule.status).toBe('draft');
    expectOk(await c.fm.post(`/api/commission-rules/${rule.id}/submit`, {}), 'submit rule');
    const fmTry = await c.fm2.post(`/api/approvals/${(await c.sa.get(`/api/records/commission_rule/${rule.id}/approvals`)).body.rows[0].id}/decide`, { decision: 'approved', comment: 'not my level' });
    expect(fmTry.status).toBe(403);
    await approveChain('commission_rule', rule.id, [c.ex]);
    const after = expectOk(await c.fm.get(`/api/records/commission_rule/${rule.id}`), 'rule after');
    expect(after.record.status).toBe('active');
  });

  it('records a payment, requires independent verification, accrues commission', async () => {
    const ov = expectOk(await c.fm.get(`/api/projects/${id.projectId}/overview`), 'overview');
    const first = ov.paymentSchedules[0];
    id.firstScheduleAmount = first.amountDue;
    const pay = expectOk(await c.fm.post('/api/payments', { projectId: id.projectId, paymentScheduleId: first.id, amount: first.amountDue, paymentDate: today, method: 'bank_transfer', transactionRef: 'UTR2026120400001' }), 'record');
    id.paymentId = pay.id;
    expect(pay.status).toBe('pending_verification');
    const dup = await c.fm.post('/api/payments', { projectId: id.projectId, amount: 100_00, paymentDate: today, method: 'bank_transfer', transactionRef: 'utr2026120400001' });
    expect(dup.status).toBe(409);
    const self = await c.fm.post(`/api/payments/${pay.id}/verify`, { decision: 'verify' });
    expect(self.status).toBe(403);
    const before = expectOk(await c.fm.get(`/api/projects/${id.projectId}/commission`), 'commission before');
    expect(before.entries.length).toBe(0);
    expectOk(await c.fm2.post(`/api/payments/${pay.id}/verify`, { decision: 'verify', note: 'Matched bank statement' }), 'verify');
    const com = expectOk(await c.fm.get(`/api/projects/${id.projectId}/commission`), 'commission');
    expect(com.entries.length).toBe(1);
    expect(com.entries[0].entryType).toBe('accrual');
    // 5% of the tax-exclusive share of what was collected
    const p = ov.project;
    const expected = Math.round(Math.round(first.amountDue * p.contractNet / p.contractValue) * 500 / 10000);
    expect(Math.abs(com.entries[0].amount - expected)).toBeLessThanOrEqual(1);
    const partnerView = expectOk(await c.padmin.get(`/api/projects/${id.projectId}/commission`), 'partner commission');
    expect(partnerView.entries[0].calcSnapshot).toBeUndefined();

    // over-collection is refused at verification
    const big = expectOk(await c.fm.post('/api/payments', { projectId: id.projectId, amount: p.contractValue, paymentDate: today, method: 'cheque', transactionRef: 'CHQ-998877' }), 'big');
    const over = await c.fm2.post(`/api/payments/${big.id}/verify`, { decision: 'verify' });
    expect(over.status).toBe(422);
    const noReason = await c.fm2.post(`/api/payments/${big.id}/verify`, { decision: 'reject' });
    expect(noReason.status).toBe(422);
    expectOk(await c.fm2.post(`/api/payments/${big.id}/verify`, { decision: 'reject', note: 'Cheque amount does not match any invoice' }), 'reject');
    const fin = expectOk(await c.fm.get(`/api/projects/${id.projectId}/finance`), 'finance');
    expect(JSON.stringify(fin)).toContain(String(first.amountDue));
  });

  it('closes the project only after defects, documents and two approvals', async () => {
    const early = await c.pm.post(`/api/projects/${id.projectId}/request-closure`, { note: 'Ready to close' });
    expect(early.status).toBe(422);
    const defects = (await c.qa.get(`/api/records/defect?f.projectId=${id.projectId}`)).body.rows ?? [];
    for (const d of defects.filter((x: any) => x.status === 'verified')) expectOk(await c.qa.post(`/api/records/defect/${d.id}/transition`, { action: 'close' }), 'close defect');
    expectOk(await c.pm.upload(`/api/records/project/${id.projectId}/documents`, { name: 'handover.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 handover pack') }, { category: 'handover_document' }), 'handover doc');
    expectOk(await c.pm.post(`/api/projects/${id.projectId}/request-closure`, { note: 'All works complete; balance follows payment schedule' }), 'request closure');
    await approveChain('project', id.projectId, [c.fm2, c.ex]);
    const p = expectOk(await c.pm.get(`/api/records/project/${id.projectId}`), 'project');
    expect(p.record.status).toBe('closed');
  });
});

describe('Journey 5: maintenance and service', () => {
  it('registers the installed elevator with an automatic warranty and visit plan', async () => {
    const asset = expectOk(await c.svc.post('/api/assets', { projectId: id.projectId, elevatorIdentifier: 'AIEC-PUN-000001', makeModel: 'MRL 680kg', capacityKg: 680, stops: 8, maintenancePartnerId: id.partnerId, warrantyMonths: null }), 'asset (blank warranty = default)');
    id.assetId = asset.id;
    const dup = await c.svc.post('/api/assets', { projectId: id.projectId, elevatorIdentifier: 'AIEC-PUN-000001' });
    expect([409, 422]).toContain(dup.status);
    const h = expectOk(await c.svc.get(`/api/assets/${asset.id}/history`), 'history');
    expect(h.contracts.some((x: any) => x.type === 'warranty' && x.status === 'active')).toBe(true);
    expect(h.visits.length).toBeGreaterThan(0);
    expect(h.coverage?.type).toBe('warranty');
  });

  it('customer raises a breakdown; partner technician resolves; customer rates and closes', async () => {
    const sc = expectOk(await c.cust.post('/api/service-cases', { assetId: id.assetId, category: 'breakdown', description: 'Lift stopped between 3rd and 4th floor', priority: 'high' }), 'case');
    id.caseId = sc.id;
    expect(sc.coverage).toContain('warranty');
    expect(sc.targetResponseAt).toBeTruthy();
    expectOk(await c.svc.post(`/api/service-cases/${sc.id}/assign`, { partnerId: id.partnerId, technicianId: id.techId }), 'assign');
    expectOk(await c.tech.post(`/api/records/service_case/${sc.id}/transition`, { action: 'accept' }), 'accept');
    expectOk(await c.tech.post(`/api/records/service_case/${sc.id}/transition`, { action: 'start' }), 'start');
    expectOk(await c.tech.post(`/api/service-cases/${sc.id}/resolve`, { resolution: 'Door lock contact replaced; tested 20 trips' }), 'resolve');
    const noRating = await c.cust.post(`/api/service-cases/${sc.id}/close`, {});
    expect(noRating.status).toBe(422);
    const closed = expectOk(await c.cust.post(`/api/service-cases/${sc.id}/close`, { rating: 5, feedback: 'Quick response' }), 'close');
    expect(closed.status).toBe('closed');
  });
});

describe('Journey 6: refund, commission statement and settlement', () => {
  it('refund needs two approvals and reverses commission', async () => {
    const r = expectOk(await c.fm.post('/api/refunds', { paymentId: id.paymentId, amount: 10000_00, reason: 'Customer overpaid advance by ₹10,000' }), 'refund');
    const tooMuch = await c.fm.post('/api/refunds', { paymentId: id.paymentId, amount: id.firstScheduleAmount, reason: 'x' });
    expect(tooMuch.status).toBe(422);
    const notYet = await c.fm2.post(`/api/refunds/${r.id}/process`, { processedRef: 'NEFT-1' });
    expect(notYet.status).toBe(422);
    await approveChain('refund', r.id, [c.fm2, c.ex]);
    expectOk(await c.fm2.post(`/api/refunds/${r.id}/process`, { processedRef: 'NEFT-REF-0001' }), 'process');
    const com = expectOk(await c.fm.get(`/api/projects/${id.projectId}/commission`), 'commission');
    expect(com.entries.map((e: any) => e.entryType)).toContain('reversal');
  });

  it('statement → approval → payable → settlement paid → independent reconciliation', async () => {
    const st = expectOk(await c.fm.post('/api/commission-statements', { partnerId: id.partnerId, periodStart: '2026-01-01', periodEnd: today }), 'statement');
    expect(st.totalAmount).toBeGreaterThan(0);
    const again = await c.fm.post('/api/commission-statements', { partnerId: id.partnerId, periodStart: '2026-01-01', periodEnd: today });
    expect(again.status).toBe(422);
    expectOk(await c.fm.post(`/api/commission-statements/${st.id}/submit`, {}), 'submit');
    const premature = await c.fm.post('/api/payouts', { partnerId: id.partnerId, statementId: st.id, direction: 'from_partner', grossAmount: st.totalPayable });
    expect(premature.status).toBe(422);
    await approveChain('commission_statement', st.id, [c.fm2]);
    const detail = expectOk(await c.fm.get(`/api/commission-statements/${st.id}/detail`), 'detail');
    expect(detail.statement.status).toBe('payable');
    const po = expectOk(await c.fm.post('/api/payouts', { partnerId: id.partnerId, statementId: st.id, direction: 'from_partner', grossAmount: st.totalPayable }), 'payout');
    expectOk(await c.fm.post(`/api/payouts/${po.id}/paid`, { paymentRef: 'NEFT-IN-4455', paidAt: today }), 'paid');
    const selfRec = await c.fm.post(`/api/payouts/${po.id}/reconcile`, { statementRef: 'HDFC-STMT-12', bankDate: today, bankAmount: st.totalPayable });
    expect(selfRec.status).toBe(403);
    const rec = expectOk(await c.fm2.post(`/api/payouts/${po.id}/reconcile`, { statementRef: 'HDFC-STMT-12', bankDate: today, bankAmount: st.totalPayable }), 'reconcile');
    expect(rec.reconciliation.status).toBe('matched');
    const final = expectOk(await c.fm.get(`/api/commission-statements/${st.id}/detail`), 'final');
    expect(final.statement.status).toBe('paid');
    expect(final.entries.every((e: any) => e.status === 'settled')).toBe(true);
  });
});

describe('Security, isolation and failure handling', () => {
  async function activePartner(name: string, email: string, gstin: string) {
    const p = expectOk(await c.sa.post('/api/partners', { companyName: name, registeredAddress: 'Pune', city: 'Pune', state: 'Maharashtra', contactPerson: 'Owner', phone: '9811111111', email, gstin }), 'partner');
    await c.sa.post(`/api/records/partner/${p.id}/transition`, { action: 'start_review' });
    for (const [i, docType] of ['gst_registration', 'trade_licence', 'lift_contractor_licence', 'insurance'].entries()) {
      const f = expectOk(await c.sa.upload(`/api/records/partner/${p.id}/documents`, { name: `${docType}.png`, type: 'image/png', data: png(900 + i + email.length * 10) }, { category: 'licence' }), 'upload');
      const d = expectOk(await c.sa.post(`/api/partners/${p.id}/documents`, { docType, expiresOn: '2029-01-01', documentId: f.id }), 'doc');
      if (i === 0) await c.sa.post(`/api/records/partner/${p.id}/transition`, { action: 'send_for_verification' });
      expectOk(await c.sa.post(`/api/partner-documents/${d.id}/review`, { decision: 'verified' }), 'verify');
    }
    await c.sa.put(`/api/partners/${p.id}/service-areas`, { areas: [{ state: 'Maharashtra' }] });
    await c.sa.put(`/api/partners/${p.id}/capabilities`, { capabilities: [{ elevatorCategory: 'passenger' }] });
    expectOk(await c.sa.post(`/api/partners/${p.id}/approve`, { comment: 'ok' }), 'approve');
    expectOk(await c.sa.post(`/api/partners/${p.id}/activate`, {}), 'activate');
    expectOk(await c.sa.post(`/api/partners/${p.id}/users`, { name: `${name} admin`, email, partnerRole: 'admin' }), 'admin');
    return { id: p.id, client: await loginOtp(app, email) };
  }

  it('rejects unauthenticated requests and cross-site writes', async () => {
    const anon = new Client(app);
    expect((await anon.get('/api/records/lead')).status).toBe(401);
    const noCsrf = await app.inject({ method: 'POST', url: '/api/leads', headers: { cookie: c.sr.cookie, 'content-type': 'application/json' }, payload: { customerName: 'X', mobile: '9000000000', customerType: 'individual', source: 'website' } });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('locks an account after repeated failed sign-ins', async () => {
    const anon = new Client(app);
    for (let i = 0; i < 5; i++) await anon.post('/api/auth/login', { email: 'svc@test.aiec', password: 'wrong-password' });
    const r = await anon.post('/api/auth/login', { email: 'svc@test.aiec', password: 'TestPassw0rd!' });
    expect(r.status).toBe(423);
  });

  it('isolates partners from each other and from AIEC sales data', async () => {
    const other = await activePartner('Other Lifts LLP', 'admin@otherlifts.test', '27AAACO1234F1Z2');
    expect((await other.client.get(`/api/records/partner_proposal/${id.proposalId}`)).status).toBe(404);
    expect((await other.client.get(`/api/projects/${id.projectId}/overview`)).status).toBe(404);
    expect((await other.client.get(`/api/records/partner/${id.partnerId}`)).status).toBe(404);
    expect((await other.client.get(`/api/records/service_case/${id.caseId}`)).status).toBe(404);
    const leads = await other.client.get('/api/records/lead');
    expect([403, 404]).toContain(leads.status);
    const st = await other.client.get('/api/records/commission_statement');
    expect(st.status === 200 ? st.body.rows.length : 0).toBe(0);
    // a partner admin cannot edit restricted fields such as bank details of another partner, or verify their own documents
    expect((await other.client.patch(`/api/partners/${id.partnerId}`, { companyName: 'Hijacked' })).status).toBe(404);
    const ownDocs = await other.client.get(`/api/records/partner/${other.id}/documents`);
    const docRow = ownDocs.body.rows?.[0];
    if (docRow) expect((await other.client.post(`/api/documents/${docRow.id}/review`, { decision: 'verified' })).status).toBe(403);
  });

  it('isolates customers from each other', async () => {
    const lead = expectOk(await c.sr.post('/api/leads', { customerName: 'Green Park Villas', mobile: '9700011122', email: 'owner@greenpark.test', customerType: 'individual', siteAddress: 'Kothrud', city: 'Pune', state: 'Maharashtra', source: 'referral' }), 'lead2');
    await c.sr.post(`/api/records/lead/${lead.id}/transition`, { action: 'mark_contacted' });
    const q = expectOk(await c.sr.post(`/api/leads/${lead.id}/qualify`, {}), 'qualify2');
    id.opp2 = q.opportunity.id;
    expectOk(await c.sr.post('/api/portal-users', { contactId: q.contact.id, email: 'owner@greenpark.test' }), 'portal2');
    const cust2 = await loginOtp(app, 'owner@greenpark.test');
    expect((await cust2.get(`/api/quotations/${id.quotationId}/full`)).status).toBe(404);
    expect((await cust2.get(`/api/projects/${id.projectId}/overview`)).status).toBe(404);
    expect((await cust2.get(`/api/assets/${id.assetId}/history`)).status).toBe(404);
    expect((await cust2.post('/api/service-cases', { assetId: id.assetId, category: 'breakdown', description: 'not mine' })).status).toBe(404);
    expect((await cust2.get('/api/records/lead')).status).toBe(403);
  });

  it('keeps sales reps to their own records and hides cost data', async () => {
    const theirs = expectOk(await c.sm.post('/api/leads', { customerName: 'Manager Lead', mobile: '9600000001', customerType: 'individual', source: 'phone' }), 'sm lead');
    expect((await c.sr.get(`/api/records/lead/${theirs.id}`)).status).toBe(404);
    const list = expectOk(await c.sr.get('/api/records/lead'), 'rep list');
    expect(list.rows.every((r: any) => r.ownerId === list.rows[0].ownerId)).toBe(true);
    const q = expectOk(await c.sr.get(`/api/quotations/${id.quotationId}/full`), 'rep quote');
    expect(q.current.costTotal).toBeUndefined();
  });

  it('blocks technicians who are not assigned to the work', async () => {
    const lone = expectOk(await c.sa.post(`/api/partners/${id.partnerId}/users`, { name: 'Unassigned Tech', email: 'lone@deccanlift.test', partnerRole: 'technician' }), 'tech2');
    expect(lone.id).toBeTruthy();
    const t2 = await loginOtp(app, 'lone@deccanlift.test');
    const r = await t2.put(`/api/work-orders/${id.workOrderId}/progress`, { progressPct: 50 });
    expect(r.status).toBe(404); // the work order is outside an unassigned technician’s scope
    const ev = await t2.upload(`/api/work-orders/${id.workOrderId}/evidence`, { name: 'x.png', type: 'image/png', data: png(5555) }, { evidenceKey: 'before' });
    expect(ev.status).toBe(404);
  });

  it('detects concurrent edits with optimistic versioning', async () => {
    const acc = expectOk(await c.sm.get(`/api/records/account/${id.accountId}`), 'account').record;
    expectOk(await c.sm.patch(`/api/accounts/${id.accountId}`, { notes: 'first edit', version: acc.version }), 'edit 1');
    const stale = await c.sm.patch(`/api/accounts/${id.accountId}`, { notes: 'second edit', version: acc.version });
    expect(stale.status).toBe(409);
  });

  it('makes audit, approval and financial history immutable at the database level', async () => {
    const db = getDb();
    await expect(db.execute(sql`update audit_logs set action = 'tampered'`)).rejects.toThrow();
    await expect(db.execute(sql`delete from approval_decisions`)).rejects.toThrow();
    await expect(db.execute(sql`delete from payments where id = ${id.paymentId}`)).rejects.toThrow();
    await expect(db.execute(sql`update payments set amount = 1 where id = ${id.paymentId}`)).rejects.toThrow();
    await expect(db.execute(sql`delete from commission_ledger`)).rejects.toThrow();
    await expect(db.execute(sql`update commission_ledger set amount = 0`)).rejects.toThrow();
    await expect(db.execute(sql`update commission_rules set rate_bps = 9999 where id = ${id.ruleId}`)).rejects.toThrow();
  });

  it('verifies webhook signatures and never auto-confirms gateway payments', async () => {
    const body = JSON.stringify({ projectNumber: 'PRJ-NOPE', amount: 100, transactionRef: 'GW-1', paidAt: today });
    const unsigned = await app.inject({ method: 'POST', url: '/api/webhooks/payments', headers: { 'content-type': 'application/json' }, payload: body });
    expect([401, 503]).toContain(unsigned.statusCode);
  });

  it('never exposes partner bank details to roles without access', async () => {
    const asSales = expectOk(await c.sm.get(`/api/records/partner/${id.partnerId}`), 'partner as sales').record;
    expect(asSales.bankAccountNumber === undefined || /\*/.test(String(asSales.bankAccountNumber))).toBe(true);
    const asFinance = expectOk(await c.fm.get(`/api/records/partner/${id.partnerId}`), 'partner as finance').record;
    expect(asFinance.bankAccountNumber).toBe('001122334455');
  });
});

describe('Dashboards and reports from live data', () => {
  it('builds role dashboards whose figures match the underlying records', async () => {
    const ex = expectOk(await c.ex.get('/api/dashboard'), 'exec dashboard');
    expect(ex.sections.map((x: any) => x.key)).toEqual(expect.arrayContaining(['sales', 'projects', 'finance', 'service', 'partners']));
    const fin = ex.sections.find((x: any) => x.key === 'finance');
    const collected = fin.kpis.find((k: any) => k.key === 'collected_month').value;
    expect(collected).toBe(id.firstScheduleAmount - 10000_00);
    const unbilled = fin.kpis.find((k: any) => k.key === 'commission_unbilled').value;
    expect(unbilled).toBe(0); // everything was billed on the statement
    for (const sct of ex.sections) for (const k of sct.kpis) expect(k.value === null || Number.isFinite(k.value)).toBe(true);

    const rep = expectOk(await c.sr.get('/api/dashboard'), 'rep dashboard');
    expect(rep.sections.map((x: any) => x.key)).toEqual(['sales']);
    expect(rep.sections[0].title).toBe('My sales');
    expect(rep.myWork).toBeTruthy();

    const partner = expectOk(await c.padmin.get('/api/dashboard'), 'partner dashboard');
    expect(partner.sections.map((x: any) => x.key)).toEqual(['partner_portal']);
    expect(partner.myWork).toBeNull();
    const cust = expectOk(await c.cust.get('/api/dashboard'), 'customer dashboard');
    expect(cust.sections.map((x: any) => x.key)).toEqual(['customer_portal']);
  });

  it('runs every report the executive can see, and exports safe CSV', async () => {
    const list = expectOk(await c.ex.get('/api/reports'), 'reports').rows;
    expect(list.length).toBeGreaterThanOrEqual(15);
    for (const r of list) {
      const out = await c.ex.get(`/api/reports/${r.key}?from=2026-01-01&to=${today}&days=365`);
      expect(out.status, `${r.key}: ${JSON.stringify(out.body).slice(0, 300)}`).toBe(200);
      expect(Array.isArray(out.body.rows)).toBe(true);
    }
    const coll = expectOk(await c.fm.get(`/api/reports/collections_register?from=2026-01-01&to=${today}`), 'collections');
    expect(coll.rows.reduce((a: number, r: any) => a + Number(r.amount), 0)).toBe(id.firstScheduleAmount - 10000_00);
    const csv = await c.fm.get(`/api/reports/collections_register/export.csv?from=2026-01-01&to=${today}`);
    expect(csv.status).toBe(200);
    expect(String(csv.body).startsWith('﻿Payment,Payment date')).toBe(true);
    expect((await c.sr.get('/api/reports')).body.rows).toEqual([]);
    expect((await c.sr.get('/api/reports/collections_register')).status).toBe(403);
    expect((await c.padmin.get('/api/reports/partner_performance')).status).toBe(403);
    const bad = await c.ex.get('/api/reports/collections_register?from=2026-05-01&to=2026-01-01');
    expect(bad.status).toBe(400);
  });
});

describe('Administration', () => {
  it('manages users with role checks and keeps at least one super admin', async () => {
    expect((await c.sm.get('/api/admin/users')).status).toBe(403);
    const u = expectOk(await c.sa.post('/api/admin/users', { name: 'New Rep', email: 'newrep@test.aiec', roleKeys: ['sales_rep'] }), 'create user');
    expect((await c.sa.post('/api/admin/users', { name: 'Dup', email: 'NEWREP@test.aiec', roleKeys: ['sales_rep'] })).status).toBe(409);
    expect((await c.sa.post('/api/admin/users', { name: 'Bad', email: 'bad@test.aiec', roleKeys: ['partner_admin'] })).status).toBe(400);
    const rows = expectOk(await c.sa.get('/api/admin/users?search=new rep'), 'list').rows;
    expect(rows[0].roles.map((r: any) => r.key)).toEqual(['sales_rep']);
    expectOk(await c.sa.patch(`/api/admin/users/${u.id}`, { status: 'disabled' }), 'disable');
    const me = expectOk(await c.sa.get('/api/auth/me'), 'me').user;
    expect((await c.sa.patch(`/api/admin/users/${me.id}`, { status: 'disabled' })).status).toBe(422);
  });

  it('validates business settings and records their history', async () => {
    const bad = await c.sa.put('/api/admin/settings/quotation', { value: { validityDays: 30, defaultPaymentSchedule: [{ name: 'All', percentageBps: 9000, dueDays: 0 }], defaultTerms: { delivery: '', exclusions: '', warranty: '', commercial: '' } }, reason: 'test' });
    expect(bad.status).toBe(400);
    expect((await c.sm.put('/api/admin/settings/sla', { value: {}, reason: 'x' })).status).toBe(403);
    const list = expectOk(await c.sa.get('/api/admin/settings'), 'settings').rows;
    const sla = list.find((x: any) => x.key === 'sla');
    expectOk(await c.sa.put('/api/admin/settings/sla', { value: { ...sla.value, leadFirstContactHours: 2 }, reason: 'Faster first contact target' }), 'update sla');
    const hist = expectOk(await c.sa.get('/api/admin/settings/sla/history'), 'history').rows;
    expect(hist[0].reason).toBe('Faster first contact target');
    expect(hist[0].after.leadFirstContactHours).toBe(2);
  });

  it('edits the permission matrix with guard rails and an audit trail', async () => {
    const m = expectOk(await c.sa.get('/api/admin/roles'), 'matrix');
    const partnerRole = m.roles.find((r: any) => r.key === 'partner_admin');
    expect((await c.sa.put(`/api/admin/roles/${partnerRole.id}/permissions`, { permissions: [...partnerRole.permissions, 'finance.read'], reason: 'test' })).status).toBe(422);
    const superRole = m.roles.find((r: any) => r.key === 'super_admin');
    expect((await c.sa.put(`/api/admin/roles/${superRole.id}/permissions`, { permissions: [], reason: 'test' })).status).toBe(422);
    const rep = m.roles.find((r: any) => r.key === 'sales_rep');
    expectOk(await c.sa.put(`/api/admin/roles/${rep.id}/permissions`, { permissions: rep.permissions.filter((p: string) => p !== 'quotation.send'), reason: 'Quotations are sent by managers only' }), 'update rep');
    const audit = expectOk(await c.sa.get(`/api/admin/audit?recordType=role&recordId=${rep.id}`), 'audit').rows;
    expect(audit[0].after.removed).toEqual(['quotation.send']);
    expectOk(await c.sa.put(`/api/admin/roles/${rep.id}/permissions`, { permissions: rep.permissions, reason: 'Restore' }), 'restore');
  });

  it('reports integration and system status from real configuration', async () => {
    const ints = expectOk(await c.sa.get('/api/admin/integrations'), 'integrations').rows;
    expect(ints.find((i: any) => i.key === 'email').status).toBe('not_configured');
    const sys = expectOk(await c.sa.get('/api/admin/system'), 'system');
    expect(sys.database.up).toBe(true);
    expect(sys.environment.dataMode).toBe('sample');
    expect((await c.fm.get('/api/admin/system')).status).toBe(403);
  });
});

describe('Offline field sync', () => {
  it('applies offline changes once, and turns stale edits into conflicts the user resolves', async () => {
    const sv = expectOk(await c.sr.post('/api/surveys', { opportunityId: id.opp2 }), 'survey');
    expectOk(await c.sm.post(`/api/surveys/${sv.id}/schedule`, { surveyorId: id.surveyorId, scheduledAt: plusDays(1) }), 'schedule');
    expectOk(await c.sv.post(`/api/records/survey/${sv.id}/transition`, { action: 'start' }), 'start');
    const pull = expectOk(await c.sv.get('/api/sync/pull'), 'pull');
    const cached = pull.surveys.find((x: any) => x.survey.id === sv.id).survey;
    const op = { clientOpId: 'dev1-op-1', recordType: 'survey', recordId: sv.id, baseVersion: cached.version, payload: { report: { shaftWidthMm: 1500 }, readinessStatus: 'ready' }, createdAt: new Date().toISOString() };
    const r1 = expectOk(await c.sv.post('/api/sync/push', { operations: [op] }), 'push');
    expect(r1.results[0].result).toBe('applied');
    const again = expectOk(await c.sv.post('/api/sync/push', { operations: [op] }), 'replay');
    expect(again.results[0].duplicate).toBe(true);
    // a second offline edit made from the old cached copy conflicts instead of overwriting
    const stale = { ...op, clientOpId: 'dev1-op-2', payload: { report: { shaftWidthMm: 1490 }, observations: 'measured again' } };
    const r2 = expectOk(await c.sv.post('/api/sync/push', { operations: [stale, { ...op, clientOpId: 'dev1-op-3', baseVersion: r1.results[0].serverVersion, payload: { report: 'not-an-object' } }] }), 'push stale');
    expect(r2.results[0].result).toBe('conflict');
    expect(r2.results[0].serverSnapshot.report.shaftWidthMm).toBe(1500);
    expect(r2.results[1].result).toBe('rejected');
    const conflicts = expectOk(await c.sv.get('/api/sync/conflicts'), 'conflicts').rows;
    expect(conflicts.length).toBe(1);
    expect((await c.sv.post(`/api/sync/conflicts/${conflicts[0].id}/resolve`, { resolution: 'apply_mine', version: cached.version })).status).toBe(409);
    const res = expectOk(await c.sv.post(`/api/sync/conflicts/${conflicts[0].id}/resolve`, { resolution: 'apply_mine', version: r1.results[0].serverVersion }), 'resolve');
    expect(res.record.report.shaftWidthMm).toBe(1490);
    expect((await c.sv.get('/api/sync/conflicts')).body.rows.length).toBe(0);
    expect((await c.cust.post('/api/sync/push', { operations: [] })).status).toBe(403);
  });
});
