/**
 * Sample (demonstration) data. Creates a separate organisation marked dataMode = 'sample' and
 * drives the real HTTP API so every record passes the same validation, permissions and workflow
 * rules as live data. The UI shows a permanent "Sample data" banner for this organisation.
 *
 * Safety: refuses to run when NODE_ENV=production, and refuses any database that already holds a
 * live organisation — sample data must live in its own database (e.g. aiec_sample), never next to
 * production records.
 *
 *   DATABASE_URL=postgres://…/aiec_sample npm run db:seed:sample
 */
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { closeDb, getDb, schema as s } from '../db';
import { runMigrations } from '../db/migrate';
import { hashPassword } from '../auth/crypto';
import { bootstrap } from './bootstrap';

const DOMAIN = 'sample.aiec.test';

class Client {
  cookie = '';
  constructor(private app: FastifyInstance, private label: string) {}
  async req(method: string, url: string, payload?: unknown, multipart?: { boundary: string; body: Buffer }) {
    const headers: Record<string, string> = { 'x-requested-with': 'aiec', ...(this.cookie ? { cookie: this.cookie } : {}) };
    if (multipart) headers['content-type'] = `multipart/form-data; boundary=${multipart.boundary}`;
    else if (payload !== undefined) headers['content-type'] = 'application/json';
    const r = await this.app.inject({ method: method as any, url, headers, payload: multipart ? multipart.body : (payload as any) });
    const sc = r.headers['set-cookie'];
    if (sc) this.cookie = String(Array.isArray(sc) ? sc[0] : sc).split(';')[0];
    const body = r.body ? JSON.parse(r.body) : null;
    if (r.statusCode >= 300) throw new Error(`[${this.label}] ${method} ${url} → ${r.statusCode} ${JSON.stringify(body)}`);
    return body;
  }
  get(url: string) { return this.req('GET', url); }
  post(url: string, body: unknown = {}) { return this.req('POST', url, body); }
  put(url: string, body: unknown) { return this.req('PUT', url, body); }
  upload(url: string, name: string, data: Buffer, fields: Record<string, string>) {
    const boundary = '----aiecsample' + randomBytes(6).toString('hex');
    const parts: Buffer[] = Object.entries(fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`), data, Buffer.from(`\r\n--${boundary}--\r\n`));
    return this.req('POST', url, undefined, { boundary, body: Buffer.concat(parts) });
  }
}

/** Tiny valid PNG; the suffix makes each file hash differently. */
const png = (seed: number) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4cf0000000049454e44ae426082', 'hex'), Buffer.from(`sample:${seed}`)]);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

export async function loadSample() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to load sample data with NODE_ENV=production.');
  await runMigrations();
  const db = getDb();
  const live = await db.select({ id: s.organizations.id, name: s.organizations.name }).from(s.organizations).where(eq(s.organizations.dataMode, 'live'));
  if (live.length) throw new Error(`Refusing: this database contains a live organisation (${live.map((o) => o.name).join(', ')}). Use a separate database for sample data.`);
  const existing = await db.select({ id: s.organizations.id }).from(s.organizations).where(eq(s.organizations.dataMode, 'sample'));
  if (existing.length) throw new Error('Sample data is already loaded in this database. Drop and recreate the database to reload it.');

  const password = process.env.SAMPLE_PASSWORD || `Sample-${randomBytes(6).toString('hex')}`;
  const { orgId } = await bootstrap({ orgName: 'AIEC Demo (SAMPLE DATA)', adminEmail: `admin@${DOMAIN}`, adminName: 'Demo Administrator', adminPassword: password, dataMode: 'sample' });

  // Internal staff for each role
  const hash = await hashPassword(password);
  const staff: [string, string, string][] = [
    ['executive', 'Demo Executive', 'executive'], ['sales_manager', 'Demo Sales Manager', 'salesmanager'], ['sales_rep', 'Demo Sales Rep', 'salesrep'],
    ['surveyor', 'Demo Surveyor', 'surveyor'], ['estimator', 'Demo Estimator', 'estimator'], ['project_manager', 'Demo Project Manager', 'pm'],
    ['qa_inspector', 'Demo QA Inspector', 'qa'], ['finance_manager', 'Demo Finance Manager', 'finance'], ['service_manager', 'Demo Service Manager', 'service'],
    // Second holders of the roles that approve each other's requests (nobody approves their own).
    ['sales_manager', 'Demo Regional Sales Manager', 'salesmanager2'], ['finance_manager', 'Demo Accounts Manager', 'finance2'],
  ];
  const ids: Record<string, string> = {};
  for (const [role, name, local] of staff) {
    const [u] = await db.insert(s.users).values({ orgId, email: `${local}@${DOMAIN}`, name, userType: 'internal', status: 'active', passwordHash: hash }).returning();
    const [r] = await db.select().from(s.roles).where(sql`${s.roles.orgId} = ${orgId} and ${s.roles.key} = ${role}`);
    await db.insert(s.userRoleAssignments).values({ userId: u.id, roleId: r.id });
    ids[local] = u.id;
  }

  const app = await buildApp({ logger: false });
  const as = async (local: string) => { const c = new Client(app, local); await c.post('/api/auth/login', { email: `${local}@${DOMAIN}`, password }); return c; };
  const admin = await as('admin');
  const rep = await as('salesrep');
  const mgr = await as('salesmanager');
  const sv = await as('surveyor');
  const est = await as('estimator');

  // Catalogue
  const lift = await est.post('/api/products', { sku: 'DEMO-PAX-8', name: 'Passenger lift, 8 stops, 680 kg (demo)', category: 'elevator', elevatorCategory: 'passenger', unit: 'nos', unitPrice: 1500000_00, unitCost: 1100000_00, taxRateBps: 1800 });
  await est.post('/api/products', { sku: 'DEMO-HOME-4', name: 'Home lift, 4 stops (demo)', category: 'elevator', elevatorCategory: 'home', unit: 'nos', unitPrice: 900000_00, unitCost: 650000_00, taxRateBps: 1800 });
  await est.post('/api/products', { sku: 'DEMO-INST', name: 'Installation & commissioning (demo)', category: 'installation', unit: 'lot', unitPrice: 150000_00, unitCost: 100000_00, taxRateBps: 1800 });

  // Leads in various stages (all fictional; .test domains and 9000xxxxxx numbers)
  const leadData = [
    { customerName: 'Sample Heights CHS', mobile: '9000000101', customerType: 'housing_society', siteAddress: 'Plot 1, Demo Road', city: 'Pune', state: 'Maharashtra', pincode: '411001', source: 'website', elevatorCategory: 'passenger', floors: 8, liftsRequired: 1, estimatedBudget: 1800000_00 },
    { customerName: 'Demo Hospital Trust', mobile: '9000000102', customerType: 'hospital', city: 'Nashik', state: 'Maharashtra', source: 'referral', elevatorCategory: 'hospital', floors: 5, liftsRequired: 2 },
    { customerName: 'Example Villa', mobile: '9000000103', customerType: 'individual', city: 'Mumbai', state: 'Maharashtra', source: 'phone', elevatorCategory: 'home', floors: 3, liftsRequired: 1 },
    { customerName: 'Test Mall Pvt Ltd', mobile: '9000000104', customerType: 'commercial', city: 'Nagpur', state: 'Maharashtra', source: 'walk_in', elevatorCategory: 'passenger', floors: 4, liftsRequired: 3 },
  ];
  const leads = [];
  for (const l of leadData) leads.push(await rep.post('/api/leads', l));
  await rep.post(`/api/records/lead/${leads[1].id}/transition`, { action: 'mark_contacted', comment: 'Demo: first call made' });

  // Lead 1 → opportunity → survey → quotation sent
  await rep.post(`/api/records/lead/${leads[0].id}/transition`, { action: 'mark_contacted', comment: 'Demo: spoke to secretary' });
  const q = await rep.post(`/api/leads/${leads[0].id}/qualify`, { contactDesignation: 'Secretary' });
  const oppId = q.opportunity.id;
  const survey = await rep.post('/api/surveys', { opportunityId: oppId });
  await mgr.post(`/api/surveys/${survey.id}/schedule`, { surveyorId: ids.surveyor, scheduledAt: inDays(1) });
  await sv.post(`/api/records/survey/${survey.id}/transition`, { action: 'start' });
  await sv.put(`/api/surveys/${survey.id}/report`, { report: { shaftWidthMm: 1800, shaftDepthMm: 1700, pitDepthMm: 1500, powerSupply: '3-phase available' }, readinessStatus: 'ready', measurements: [{ key: 'shaft_width', label: 'Shaft width', value: 1800, unit: 'mm' }], observations: 'Demo survey' });
  await sv.upload(`/api/surveys/${survey.id}/evidence`, 'shaft.png', png(1), { category: 'shaft' });
  await sv.post(`/api/surveys/${survey.id}/submit`, { attestation: 'Demo measurements' });
  await mgr.post(`/api/records/survey/${survey.id}/transition`, { action: 'begin_review' });
  await mgr.post(`/api/records/survey/${survey.id}/transition`, { action: 'approve', comment: 'Demo approval' });
  const quote = await est.post('/api/quotations', {
    opportunityId: oppId, title: 'Passenger lift – Sample Heights (demo)', surveyId: survey.id,
    specs: { elevatorCategory: 'passenger', floors: 8, stops: 8, capacityKg: 680, passengers: 10, speedMps: 1, liftCount: 1 },
    items: [{ productId: lift.id, description: 'Passenger elevator, 8 stops, 680 kg', category: 'elevator', qty: 1, unit: 'nos', unitPrice: 1500000_00, taxRateBps: 1800 }],
  });
  const quoteId = quote.quotation?.id ?? quote.id;
  await est.post(`/api/quotations/${quoteId}/submit`, {});
  await mgr.post(`/api/quotations/${quoteId}/review`, { comment: 'Demo review' });
  await rep.post(`/api/quotations/${quoteId}/send`, {});

  // A verified, active licensed partner with an admin and a technician
  const p = await admin.post('/api/partners', {
    companyName: 'Demo Lift Engineers (sample)', registeredAddress: 'Unit 1, Demo Industrial Estate', city: 'Pune', state: 'Maharashtra', pincode: '411026',
    contactPerson: 'Demo Partner Admin', phone: '9000000201', email: `partner-admin@${DOMAIN}`, elevatorCategories: ['passenger', 'home'], experienceYears: 10,
  });
  await admin.post(`/api/records/partner/${p.id}/transition`, { action: 'start_review' });
  const docIds: string[] = [];
  for (const [i, docType] of ['gst_registration', 'trade_licence', 'lift_contractor_licence', 'insurance'].entries()) {
    const f = await admin.upload(`/api/records/partner/${p.id}/documents`, `${docType}.png`, png(100 + i), { category: 'licence' });
    docIds.push((await admin.post(`/api/partners/${p.id}/documents`, { docType, referenceNumber: `DEMO-${i}`, issuedOn: '2026-01-01', expiresOn: '2028-12-31', documentId: f.id })).id);
  }
  await admin.post(`/api/records/partner/${p.id}/transition`, { action: 'send_for_verification' });
  for (const d of docIds) await admin.post(`/api/partner-documents/${d}/review`, { decision: 'verified', remarks: 'Demo document (sample data — not a real licence)' });
  await admin.put(`/api/partners/${p.id}/service-areas`, { areas: [{ state: 'Maharashtra', city: 'Pune' }, { state: 'Maharashtra', city: 'Mumbai' }] });
  await admin.put(`/api/partners/${p.id}/capabilities`, { capabilities: [{ elevatorCategory: 'passenger', maxFloors: 30, canInstall: true, canMaintain: true }, { elevatorCategory: 'home', maxFloors: 6, canInstall: true, canMaintain: true }] });
  await admin.post(`/api/partners/${p.id}/approve`, { comment: 'Demo approval (sample data)' });
  await admin.post(`/api/partners/${p.id}/activate`, {});
  for (const [name, local, partnerRole] of [['Demo Partner Admin', 'partner-admin', 'admin'], ['Demo Technician', 'technician', 'technician']]) {
    const u = await admin.post(`/api/partners/${p.id}/users`, { name, email: `${local}@${DOMAIN}`, partnerRole });
    await db.update(s.users).set({ passwordHash: hash }).where(eq(s.users.id, u.id));
  }
  // Customer portal access for the Sample Heights contact (signs in with the sample password in demo)
  const portal = await admin.post('/api/portal-users', { contactId: q.contact.id, email: `customer@${DOMAIN}` });
  await db.update(s.users).set({ passwordHash: hash }).where(eq(s.users.id, portal.userId));
  // An applicant partner still in review
  await admin.post('/api/partners', { companyName: 'Applicant Lifts (sample)', registeredAddress: 'Demo address', city: 'Nashik', state: 'Maharashtra', contactPerson: 'Applicant Contact', phone: '9000000202', email: `applicant@${DOMAIN}` });

  await app.close();
  console.log('\nSample data loaded into organisation "AIEC Demo (SAMPLE DATA)".');
  console.log(`Sign in with any of these at the login page (password: ${process.env.SAMPLE_PASSWORD ? '$SAMPLE_PASSWORD' : password}):`);
  for (const local of ['admin', ...staff.map((x) => x[2]), 'partner-admin', 'technician', 'customer']) console.log(`  ${local}@${DOMAIN}`);
}

let resetting = false;

/**
 * Wipe and reload the sample data (demo instances). Refuses in production and whenever the
 * database holds a live organisation, so it can only ever remove demonstration records.
 * TRUNCATE is used because the append-only row triggers block DELETE by design; it needs
 * table ownership, which the application role has on its own database.
 */
export async function resetSampleData(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset sample data with NODE_ENV=production.');
  if (resetting) throw new Error('A sample-data reset is already running.');
  resetting = true;
  try {
    const db = getDb();
    const live = await db.select({ id: s.organizations.id }).from(s.organizations).where(eq(s.organizations.dataMode, 'live'));
    if (live.length) throw new Error('Refusing: this database contains a live organisation.');
    const r = await db.execute(sql`select tablename from pg_tables where schemaname = current_schema()`);
    const names = (r.rows as { tablename: string }[]).map((t) => `"${t.tablename.replace(/"/g, '""')}"`);
    if (names.length) await db.execute(sql.raw(`TRUNCATE ${names.join(', ')} RESTART IDENTITY CASCADE`));
    await loadSample();
  } finally {
    resetting = false;
  }
}

/** Hours since the sample organisation was created, or null when none exists. */
export async function sampleAgeHours(): Promise<number | null> {
  const [o] = await getDb().select({ createdAt: s.organizations.createdAt }).from(s.organizations).where(eq(s.organizations.dataMode, 'sample')).limit(1);
  return o ? (Date.now() - new Date(o.createdAt).getTime()) / 3_600_000 : null;
}
