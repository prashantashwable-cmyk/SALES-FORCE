import { and, asc, eq, inArray, lte, gte, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { assetRegister, contractCreate, serviceCaseCreate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, forbidden, notFound, ruleViolation } from '../lib/errors';
import { onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addDaysIso, addHours, isoDate } from '../lib/util';
import { closeTasksFor, emit, notify } from '../workflow/engine';
import { checkEligibility } from './partners';

type Asset = typeof s.assets.$inferSelect;
type Contract = typeof s.maintenanceContracts.$inferSelect;
type Case = typeof s.serviceCases.$inferSelect;
type Visit = typeof s.serviceVisits.$inferSelect;

function addMonthsIso(iso: string, months: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

async function assertMaintenancePartner(tx: Executor, orgId: string, partnerId: string, assetId?: string) {
  let q: { state?: string | null; city?: string | null; elevatorCategory?: string | null } = {};
  if (assetId) {
    const [a] = await tx.select().from(s.assets).where(eq(s.assets.id, assetId));
    const [site] = a?.siteId ? await tx.select().from(s.sites).where(eq(s.sites.id, a.siteId)) : [];
    q = { state: site?.state, city: site?.city, elevatorCategory: a?.elevatorCategory };
  }
  const e = await checkEligibility(tx, orgId, partnerId, { ...q, requireMaintenance: true });
  if (!e.eligible) throw ruleViolation('The partner is not eligible for maintenance of this elevator', e.reasons);
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export async function registerAsset(tx: Executor, actor: Actor, input: z.infer<typeof assetRegister>) {
  requirePerm(actor, 'asset.manage');
  const p = await getVisible<typeof s.projects.$inferSelect>(tx, actor, 'project', input.projectId, { raw: true });
  if (!['completed', 'closed'].includes(p.status)) throw ruleViolation('Assets are registered after the project is completed and handed over');
  const [ho] = await tx.select().from(s.handoverRecords).where(eq(s.handoverRecords.projectId, p.id));
  if (!ho?.customerAccepted) throw ruleViolation('Customer handover acceptance is required first');
  const [dup] = await tx.select({ n: s.assets.number }).from(s.assets).where(and(eq(s.assets.orgId, actor.orgId), sql`lower(${s.assets.elevatorIdentifier}) = ${input.elevatorIdentifier.toLowerCase()}`));
  if (dup) throw ruleViolation(`Elevator identifier already registered as ${dup.n}`);
  const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, p.opportunityId));
  const cfg = await getSetting(tx, actor.orgId, 'maintenance');
  const handoverOn = (ho.customerAcceptedAt ?? new Date()).toISOString().slice(0, 10);
  const warrantyMonths = input.warrantyMonths ?? cfg.warrantyMonths;
  const warrantyUntil = addDaysIso(addMonthsIso(handoverOn, warrantyMonths), -1);
  const maintenancePartnerId = input.maintenancePartnerId ?? p.partnerId;
  if (maintenancePartnerId) await assertMaintenancePartner(tx, actor.orgId, maintenancePartnerId);
  const number = await nextNumber(tx, actor.orgId, 'asset');
  const [asset] = await tx.insert(s.assets).values({
    orgId: actor.orgId, number, accountId: p.accountId, siteId: p.siteId, projectId: p.id, elevatorIdentifier: input.elevatorIdentifier, makeModel: input.makeModel ?? null,
    elevatorCategory: opp?.elevatorCategory ?? null, capacityKg: input.capacityKg ?? null, stops: input.stops ?? null, installationPartnerId: p.partnerId,
    maintenancePartnerId, installedOn: p.actualCompletion ?? handoverOn, handoverOn, warrantyUntil, status: 'active', createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'asset.register', recordType: 'asset', recordId: asset.id, after: { number, projectId: p.id, warrantyUntil } });
  if (warrantyMonths > 0) {
    const c = await createContract(tx, actor, { assetId: asset.id, partnerId: maintenancePartnerId, type: 'warranty', startDate: handoverOn, endDate: warrantyUntil, coverage: 'Manufacturer/installation warranty as per the accepted quotation terms', visitsPerYear: cfg.defaultVisitsPerYear, contractValue: 0, renewalNoticeDays: 60, responseSlaHours: 24, resolutionSlaHours: 72 }, true);
    await activateContract(tx, actor, c);
  }
  return asset;
}

// ---------------------------------------------------------------------------
// Contracts (warranty / AMC) and preventive visits
// ---------------------------------------------------------------------------

export async function createContract(tx: Executor, actor: Actor, input: z.infer<typeof contractCreate> & { renewedFromId?: string | null }, internalCall = false) {
  if (!internalCall) requirePerm(actor, 'contract.manage');
  const asset = await getVisible<Asset>(tx, actor, 'asset', input.assetId, { raw: true });
  if (input.endDate <= input.startDate) throw badRequest('End date must be after the start date');
  if (input.partnerId) await assertMaintenancePartner(tx, actor.orgId, input.partnerId, asset.id);
  const overlap = await tx.select({ n: s.maintenanceContracts.number }).from(s.maintenanceContracts).where(and(
    eq(s.maintenanceContracts.assetId, asset.id), inArray(s.maintenanceContracts.status, ['active', 'expiring']),
    lte(s.maintenanceContracts.startDate, input.endDate), gte(s.maintenanceContracts.endDate, input.startDate),
  ));
  if (overlap.length && !input.renewedFromId) throw ruleViolation(`Overlaps active contract ${overlap[0].n}`);
  const number = await nextNumber(tx, actor.orgId, 'contract');
  const { renewedFromId, ...rest } = input;
  const [c] = await tx.insert(s.maintenanceContracts).values({ orgId: actor.orgId, number, accountId: asset.accountId, ...rest, partnerId: input.partnerId ?? asset.maintenancePartnerId, status: 'draft', renewedFromId: renewedFromId ?? null, createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'contract.create', recordType: 'maintenance_contract', recordId: c.id, after: { number, type: c.type, startDate: c.startDate, endDate: c.endDate, contractValue: c.contractValue } });
  return c;
}

/** Spread the contract's preventive visits evenly across its term. */
async function schedulePreventiveVisits(tx: Executor, c: Contract) {
  if (!c.visitsPerYear) return 0;
  const start = Date.parse(`${c.startDate}T00:00:00Z`);
  const end = Date.parse(`${c.endDate}T00:00:00Z`);
  const days = Math.max(1, Math.round((end - start) / 86_400_000));
  const n = Math.max(1, Math.round((c.visitsPerYear * days) / 365));
  const [asset] = await tx.select().from(s.assets).where(eq(s.assets.id, c.assetId));
  const rows = Array.from({ length: n }, (_, i) => ({
    orgId: c.orgId, contractId: c.id, assetId: c.assetId, partnerId: c.partnerId ?? asset.maintenancePartnerId, visitType: 'preventive',
    scheduledDate: addDaysIso(c.startDate, Math.round(((i + 0.5) * days) / n)), status: 'scheduled',
  }));
  await tx.insert(s.serviceVisits).values(rows as any);
  return n;
}

async function activateContract(tx: Executor, actor: Actor, c: Contract) {
  const updated = await applyTransition(tx, actor, 'maintenance_contract', c, 'activate', { authorized: true });
  await afterActivate(tx, actor, updated as Contract);
  return updated;
}

async function afterActivate(tx: Executor, actor: Actor, c: Contract) {
  const visits = await schedulePreventiveVisits(tx, c);
  if (c.partnerId) await tx.update(s.assets).set({ maintenancePartnerId: c.partnerId, updatedAt: new Date() }).where(eq(s.assets.id, c.assetId));
  if (c.renewedFromId) {
    const [old] = await tx.select().from(s.maintenanceContracts).where(eq(s.maintenanceContracts.id, c.renewedFromId));
    if (old && ['active', 'expiring', 'expired'].includes(old.status)) {
      await applyTransition(tx, actor, 'maintenance_contract', old, 'renewed', { system: true, authorized: true, comment: `Renewed by ${c.number}` });
      await tx.update(s.maintenanceContracts).set({ renewalStatus: 'renewed' }).where(eq(s.maintenanceContracts.id, old.id));
      await tx.update(s.maintenanceRenewals).set({ status: 'renewed', newContractId: c.id }).where(and(eq(s.maintenanceRenewals.contractId, old.id), eq(s.maintenanceRenewals.status, 'proposed')));
      // Visits beyond the old contract's replacement are cancelled.
      await tx.execute(sql`update service_visits set status = 'cancelled' where contract_id = ${old.id} and status = 'scheduled' and scheduled_date >= ${c.startDate}`);
    }
  }
  await audit(tx, actor, { action: 'contract.visits_scheduled', recordType: 'maintenance_contract', recordId: c.id, after: { visits } });
}

onTransition('maintenance_contract', 'activate', {
  guard: async (tx, actor, row) => { if (row.partnerId) await assertMaintenancePartner(tx, actor.orgId, row.partnerId, row.assetId); },
  after: async (tx, actor, _row, _b, updated) => afterActivate(tx, actor, updated),
});
onTransition('maintenance_contract', 'cancel', {
  extra: (_r, b) => ({ cancelReason: b.reason }),
  after: async (tx, _actor, row) => { await tx.execute(sql`update service_visits set status = 'cancelled' where contract_id = ${row.id} and status = 'scheduled'`); },
});

export async function proposeRenewal(tx: Executor, actor: Actor, contractId: string, input: { startDate?: string; endDate?: string; contractValue: number; type?: Contract['type']; notes?: string | null }) {
  requirePerm(actor, 'contract.manage');
  const c = await getVisible<Contract>(tx, actor, 'maintenance_contract', contractId, { raw: true });
  if (!['active', 'expiring', 'expired'].includes(c.status)) throw ruleViolation('Only active, expiring or expired contracts can be renewed');
  const startDate = input.startDate ?? addDaysIso(c.endDate, 1);
  const endDate = input.endDate ?? addDaysIso(addMonthsIso(startDate, 12), -1);
  const next = await createContract(tx, actor, {
    assetId: c.assetId, partnerId: c.partnerId, type: (input.type ?? (c.type === 'warranty' ? 'amc_comprehensive' : c.type)) as any, startDate, endDate,
    coverage: c.coverage, visitsPerYear: c.visitsPerYear, contractValue: input.contractValue, renewalNoticeDays: c.renewalNoticeDays,
    responseSlaHours: c.responseSlaHours, resolutionSlaHours: c.resolutionSlaHours, renewedFromId: c.id,
  });
  await tx.insert(s.maintenanceRenewals).values({ orgId: actor.orgId, contractId: c.id, noticeSentAt: new Date(), proposedValue: input.contractValue, status: 'proposed', newContractId: next.id, notes: input.notes ?? null });
  await tx.update(s.maintenanceContracts).set({ renewalStatus: 'proposed' }).where(eq(s.maintenanceContracts.id, c.id));
  return next;
}

// ---------------------------------------------------------------------------
// Service cases
// ---------------------------------------------------------------------------

async function coveringContract(tx: Executor, assetId: string) {
  const today = isoDate();
  const [c] = await tx.select().from(s.maintenanceContracts).where(and(eq(s.maintenanceContracts.assetId, assetId), inArray(s.maintenanceContracts.status, ['active', 'expiring']), lte(s.maintenanceContracts.startDate, today), gte(s.maintenanceContracts.endDate, today)));
  return c ?? null;
}

export async function createServiceCase(tx: Executor, actor: Actor, input: z.infer<typeof serviceCaseCreate>) {
  if (actor.kind === 'customer') requirePerm(actor, 'portal.customer'); else requirePerm(actor, 'service.create');
  const asset = await getVisible<Asset>(tx, actor, 'asset', input.assetId, { raw: true });
  const contract = await coveringContract(tx, asset.id);
  const sla = await getSetting(tx, actor.orgId, 'sla');
  const responseH = contract?.responseSlaHours ?? sla.serviceResponseHours[input.priority] ?? 24;
  const resolutionH = contract?.resolutionSlaHours ?? sla.serviceResolutionHours[input.priority] ?? 72;
  // Priority-specific SLA is tighter than contract defaults for critical/high cases.
  const resp = Math.min(responseH, sla.serviceResponseHours[input.priority] ?? responseH);
  const reso = Math.min(resolutionH, sla.serviceResolutionHours[input.priority] ?? resolutionH);
  const now = new Date();
  const number = await nextNumber(tx, actor.orgId, 'service_case');
  const [c] = await tx.insert(s.serviceCases).values({
    orgId: actor.orgId, number, assetId: asset.id, accountId: asset.accountId, siteId: asset.siteId, contractId: contract?.id ?? null, category: input.category,
    description: input.description, priority: input.priority, reportedAt: now, reportedBy: actor.userId, targetResponseAt: addHours(now, resp), targetResolutionAt: addHours(now, reso),
    status: 'new', slaBreached: false, reopenCount: 0, createdBy: actor.userId, updatedBy: actor.userId,
  } as any).returning();
  await audit(tx, actor, { action: 'service.create', recordType: 'service_case', recordId: c.id, after: { number, priority: c.priority, contract: contract?.number ?? 'none (chargeable)' } });
  await emit(tx, actor, 'service.created', { recordType: 'service_case', recordId: c.id, payload: { number, priority: c.priority, accountId: c.accountId } });
  return { ...c, coverage: contract ? `${contract.type.replace(/_/g, ' ')} ${contract.number}` : 'Not under contract – service may be chargeable' };
}

export async function assignServiceCase(tx: Executor, actor: Actor, id: string, partnerId: string, technicianId: string | null | undefined, version?: number) {
  requirePerm(actor, 'service.assign');
  const c = await getVisible<Case>(tx, actor, 'service_case', id, { raw: true });
  await assertMaintenancePartner(tx, actor.orgId, partnerId, c.assetId);
  if (technicianId) {
    const [pa] = await tx.select().from(s.partnerUserAssignments).where(and(eq(s.partnerUserAssignments.userId, technicianId), eq(s.partnerUserAssignments.partnerId, partnerId), eq(s.partnerUserAssignments.active, true)));
    if (!pa) throw badRequest('Technician must belong to the selected partner');
  }
  const extra = { assignedPartnerId: partnerId, assignedTechnicianId: technicianId ?? null };
  const updated = ['new', 'reopened'].includes(c.status)
    ? await applyTransition(tx, actor, 'service_case', { ...c, version: version ?? c.version }, 'assign', { system: true, extra })
    : await updateVersioned(tx, s.serviceCases, id, version, extra, actor);
  await closeTasksFor(tx, actor, 'service_case', id);
  await emit(tx, actor, 'service.assigned', { recordType: 'service_case', recordId: id, payload: { number: c.number, partnerId, assignedTechnicianId: technicianId ?? null } });
  return updated;
}

/** Partner admins may dispatch a technician to a case already assigned to their company. */
export async function dispatchTechnician(tx: Executor, actor: Actor, id: string, technicianId: string) {
  const c = await getVisible<Case>(tx, actor, 'service_case', id, { raw: true });
  if (!(actor.kind === 'partner' && actor.partnerRole === 'admin' && c.assignedPartnerId && actor.partnerIds.includes(c.assignedPartnerId))) throw forbidden();
  const [pa] = await tx.select().from(s.partnerUserAssignments).where(and(eq(s.partnerUserAssignments.userId, technicianId), eq(s.partnerUserAssignments.partnerId, c.assignedPartnerId!), eq(s.partnerUserAssignments.active, true)));
  if (!pa) throw badRequest('Technician must belong to your company');
  const updated = await updateVersioned(tx, s.serviceCases, id, undefined, { assignedTechnicianId: technicianId }, actor);
  await audit(tx, actor, { action: 'service.dispatch', recordType: 'service_case', recordId: id, after: { technicianId } });
  await notify(tx, actor, { userIds: [technicianId], type: 'service', title: `Service case ${c.number} assigned to you`, recordType: 'service_case', recordId: id, channels: ['in_app', 'sms'] });
  return updated;
}

function assertServiceWorker(actor: Actor, c: Case) {
  if (actor.kind === 'internal' && has(actor, 'service.assign')) return;
  if (actor.kind === 'partner' && c.assignedPartnerId && actor.partnerIds.includes(c.assignedPartnerId) && (actor.partnerRole === 'admin' || c.assignedTechnicianId === actor.userId) && has(actor, 'service.execute')) return;
  throw forbidden('Only the assigned service partner can work on this case');
}

onTransition('service_case', 'accept', { guard: async (_tx, a, row) => assertServiceWorker(a, row), extra: (row) => ({ firstResponseAt: row.firstResponseAt ?? new Date() }) });
onTransition('service_case', 'start', { guard: async (_tx, a, row) => assertServiceWorker(a, row), extra: (row) => ({ firstResponseAt: row.firstResponseAt ?? new Date() }) });
onTransition('service_case', 'wait_parts', { guard: async (_tx, a, row) => assertServiceWorker(a, row) });
onTransition('service_case', 'parts_received', { guard: async (_tx, a, row) => assertServiceWorker(a, row) });
onTransition('service_case', 'request_confirmation', {
  guard: async (_tx, a, row) => assertServiceWorker(a, row),
  after: async (tx, actor, row) => {
    const contacts = await tx.select({ u: s.contacts.userId }).from(s.contacts).where(eq(s.contacts.accountId, row.accountId));
    await notify(tx, actor, { userIds: contacts.map((c) => c.u).filter(Boolean) as string[], type: 'service', title: `Please confirm service case ${row.number} is resolved`, recordType: 'service_case', recordId: row.id });
  },
});
onTransition('service_case', 'reopen', {
  guard: async (_tx, a, row) => { if (a.kind === 'customer' && !a.accountIds.includes(row.accountId)) throw forbidden(); },
  extra: (row) => ({ reopenCount: row.reopenCount + 1, resolvedAt: null, closedAt: null }),
  after: async (tx, actor, row, body) => {
    await notify(tx, actor, { role: 'service_manager', partnerId: row.assignedPartnerId, type: 'service', title: `Service case ${row.number} reopened`, body: body.reason ?? undefined, recordType: 'service_case', recordId: row.id, severity: 'warning' });
  },
});

export async function resolveServiceCase(tx: Executor, actor: Actor, id: string, resolution: string, version?: number) {
  const c = await getVisible<Case>(tx, actor, 'service_case', id, { raw: true });
  assertServiceWorker(actor, c);
  return applyTransition(tx, actor, 'service_case', { ...c, version: version ?? c.version }, 'resolve', { system: true, authorized: true, comment: resolution, extra: { resolution, resolvedAt: new Date() } });
}

/** Customer confirms (with rating) — or AIEC closes after a resolution the customer did not respond to. */
export async function closeServiceCase(tx: Executor, actor: Actor, id: string, input: { rating?: number; feedback?: string | null; note?: string | null; version?: number }) {
  const c = await getVisible<Case>(tx, actor, 'service_case', id, { raw: true });
  if (actor.kind === 'customer') {
    requirePerm(actor, 'portal.customer');
    if (!input.rating) throw ruleViolation('Please rate the service');
  } else {
    requirePerm(actor, 'service.assign');
    if (!input.note?.trim()) throw ruleViolation('Record why the case is being closed without customer confirmation');
  }
  return applyTransition(tx, actor, 'service_case', { ...c, version: input.version ?? c.version }, 'confirm_close', {
    system: true, authorized: true, comment: input.note ?? input.feedback ?? 'Confirmed by customer',
    extra: { closedAt: new Date(), customerRating: input.rating ?? c.customerRating, customerFeedback: input.feedback ?? c.customerFeedback },
  });
}

// ---------------------------------------------------------------------------
// Visits
// ---------------------------------------------------------------------------

export async function assignVisit(tx: Executor, actor: Actor, visitId: string, technicianId: string, scheduledDate?: string) {
  const v = await getVisible<Visit>(tx, actor, 'service_visit', visitId, { raw: true });
  const partnerOk = actor.kind === 'partner' && actor.partnerRole === 'admin' && v.partnerId && actor.partnerIds.includes(v.partnerId);
  if (!partnerOk && !(actor.kind === 'internal' && has(actor, 'service.assign'))) throw forbidden();
  const [pa] = await tx.select().from(s.partnerUserAssignments).where(and(eq(s.partnerUserAssignments.userId, technicianId), eq(s.partnerUserAssignments.partnerId, v.partnerId ?? ''), eq(s.partnerUserAssignments.active, true)));
  if (!pa) throw badRequest('Technician must belong to the maintenance partner');
  if (!['scheduled', 'missed'].includes(v.status)) throw ruleViolation('Visit is already closed');
  await tx.update(s.serviceVisits).set({ technicianId, scheduledDate: scheduledDate ?? v.scheduledDate, status: 'scheduled' }).where(eq(s.serviceVisits.id, visitId));
  await audit(tx, actor, { action: 'visit.assign', recordType: 'service_visit', recordId: visitId, before: { technicianId: v.technicianId, scheduledDate: v.scheduledDate }, after: { technicianId, scheduledDate: scheduledDate ?? v.scheduledDate } });
  await notify(tx, actor, { userIds: [technicianId], type: 'visit', title: `Preventive visit on ${scheduledDate ?? v.scheduledDate}`, recordType: 'service_visit', recordId: visitId });
}

export async function completeVisit(tx: Executor, actor: Actor, visitId: string, report: string, checklist?: Record<string, boolean>) {
  const v = await getVisible<Visit>(tx, actor, 'service_visit', visitId, { raw: true });
  if (!(has(actor, 'service.execute') && (v.technicianId === actor.userId || (actor.kind === 'partner' && actor.partnerRole === 'admin' && v.partnerId && actor.partnerIds.includes(v.partnerId))))) throw forbidden('Only the assigned technician can complete this visit');
  if (!['scheduled', 'missed'].includes(v.status)) throw ruleViolation('Visit is already closed');
  if (v.scheduledDate > addDaysIso(isoDate(), 7)) throw ruleViolation('This visit is not due yet');
  await tx.update(s.serviceVisits).set({ status: 'completed', completedAt: new Date(), report, checklist: (checklist ?? null) as any }).where(eq(s.serviceVisits.id, visitId));
  await audit(tx, actor, { action: 'visit.complete', recordType: 'service_visit', recordId: visitId, before: { status: v.status }, after: { status: 'completed' } });
  await closeTasksFor(tx, actor, 'service_visit', visitId);
}

export async function assetHistory(tx: Executor, actor: Actor, assetId: string) {
  const asset = await getVisible<Asset>(tx, actor, 'asset', assetId);
  const [contracts, cases, visits] = await Promise.all([
    tx.select().from(s.maintenanceContracts).where(eq(s.maintenanceContracts.assetId, assetId)).orderBy(asc(s.maintenanceContracts.startDate)),
    tx.select().from(s.serviceCases).where(eq(s.serviceCases.assetId, assetId)).orderBy(asc(s.serviceCases.reportedAt)),
    tx.select().from(s.serviceVisits).where(eq(s.serviceVisits.assetId, assetId)).orderBy(asc(s.serviceVisits.scheduledDate)),
  ]);
  const current = await coveringContract(tx, assetId);
  return { asset, contracts: actor.kind === 'partner' ? contracts.map((c) => ({ ...c, contractValue: undefined })) : contracts, cases, visits, coverage: current ? { number: current.number, type: current.type, endDate: current.endDate } : null };
}

export { notFound };
