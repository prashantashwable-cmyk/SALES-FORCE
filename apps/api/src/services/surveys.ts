import { and, count, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { surveyReportSave, surveyRequest } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, forbidden, ruleViolation } from '../lib/errors';
import { onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { applyTransition, updateVersioned } from '../lib/transition';
import { closeTasksFor, emit } from '../workflow/engine';
import { uploadDocument } from './documents';
import { advanceLead, setOpportunityStage } from './crm';

type Survey = typeof s.surveys.$inferSelect;

export async function requestSurvey(tx: Executor, actor: Actor, input: z.infer<typeof surveyRequest>) {
  requirePerm(actor, 'survey.request');
  const opp = await getVisible<typeof s.opportunities.$inferSelect>(tx, actor, 'opportunity', input.opportunityId, { raw: true });
  if (['closed_won', 'closed_lost'].includes(opp.stage)) throw ruleViolation('Surveys cannot be requested for a closed opportunity');
  const siteId = input.siteId ?? opp.siteId;
  if (!siteId) throw badRequest('Select the site to be surveyed');
  const [site] = await tx.select().from(s.sites).where(eq(s.sites.id, siteId));
  if (!site || site.accountId !== opp.accountId) throw badRequest('Site does not belong to this customer');
  const number = await nextNumber(tx, actor.orgId, 'survey');
  const [survey] = await tx.insert(s.surveys).values({
    orgId: actor.orgId, number, leadId: opp.leadId, opportunityId: opp.id, accountId: opp.accountId, siteId, requestedBy: actor.userId,
    status: 'scheduled', observations: input.notes ?? null, latitude: site.latitude, longitude: site.longitude, createdBy: actor.userId, updatedBy: actor.userId,
  }).returning();
  await advanceLead(tx, actor, opp.leadId, 'survey_requested');
  await setOpportunityStage(tx, opp.id, 'survey');
  await audit(tx, actor, { action: 'survey.request', recordType: 'survey', recordId: survey.id, after: { number, opportunity: opp.number } });
  await emit(tx, actor, 'survey.requested', { recordType: 'survey', recordId: survey.id, payload: { number, opportunityNumber: opp.number, ownerId: opp.ownerId } });
  return survey;
}

export async function scheduleSurvey(tx: Executor, actor: Actor, id: string, surveyorId: string, scheduledAt: string, version?: number) {
  requirePerm(actor, 'survey.schedule');
  const survey = await getVisible<Survey>(tx, actor, 'survey', id, { raw: true });
  if (survey.status !== 'scheduled') throw ruleViolation('Only surveys awaiting a visit can be (re)scheduled');
  const [ok] = await tx.select({ id: s.users.id }).from(s.users)
    .innerJoin(s.userRoleAssignments, eq(s.userRoleAssignments.userId, s.users.id))
    .innerJoin(s.rolePermissions, eq(s.rolePermissions.roleId, s.userRoleAssignments.roleId))
    .where(and(eq(s.users.id, surveyorId), eq(s.users.status, 'active'), eq(s.users.orgId, actor.orgId), eq(s.rolePermissions.permissionKey, 'survey.perform'))).limit(1);
  if (!ok) throw badRequest('Selected user is not an active surveyor');
  const updated = await updateVersioned<Survey>(tx, s.surveys, id, version, { surveyorId, scheduledAt: new Date(scheduledAt) }, actor);
  await closeTasksFor(tx, actor, 'survey', id, `survey_requested:${id}`);
  await audit(tx, actor, { action: 'survey.schedule', recordType: 'survey', recordId: id, before: { surveyorId: survey.surveyorId, scheduledAt: survey.scheduledAt }, after: { surveyorId, scheduledAt } });
  await emit(tx, actor, 'survey.scheduled', { recordType: 'survey', recordId: id, payload: { number: survey.number, surveyorId, scheduledAt: new Date(scheduledAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) } });
  return updated;
}

function assertSurveyor(actor: Actor, survey: Survey) {
  if (!has(actor, 'survey.perform') || survey.surveyorId !== actor.userId) throw forbidden('Only the assigned surveyor can record this survey');
}

onTransition('survey', 'start', {
  guard: async (_tx, actor, row) => { assertSurveyor(actor, row); if (!row.scheduledAt) throw ruleViolation('Survey has not been scheduled'); },
  extra: () => ({ startedAt: new Date() }),
});

export async function saveSurveyReport(tx: Executor, actor: Actor, id: string, input: z.infer<typeof surveyReportSave>) {
  const survey = await getVisible<Survey>(tx, actor, 'survey', id, { raw: true });
  assertSurveyor(actor, survey);
  if (survey.status !== 'in_progress') throw ruleViolation('Start the survey before recording the report');
  const updated = await updateVersioned<Survey>(tx, s.surveys, id, input.version, {
    report: input.report as any, readinessStatus: input.readinessStatus ?? survey.readinessStatus, observations: input.observations ?? survey.observations,
    latitude: input.latitude != null ? String(input.latitude) : survey.latitude, longitude: input.longitude != null ? String(input.longitude) : survey.longitude,
  }, actor);
  for (const m of input.measurements) {
    await tx.insert(s.surveyMeasurements).values({ surveyId: id, key: m.key, label: m.label, value: m.value != null ? String(m.value) : null, unit: m.unit ?? null, notes: m.notes ?? null })
      .onConflictDoUpdate({ target: [s.surveyMeasurements.surveyId, s.surveyMeasurements.key], set: { label: m.label, value: m.value != null ? String(m.value) : null, unit: m.unit ?? null, notes: m.notes ?? null } });
  }
  return updated;
}

export async function addSurveyEvidence(tx: Executor, actor: Actor, id: string, file: { buffer: Buffer; filename: string; mimetype: string }, meta: { category: string; caption?: string; capturedAt?: string; latitude?: string; longitude?: string }) {
  const survey = await getVisible<Survey>(tx, actor, 'survey', id, { raw: true });
  assertSurveyor(actor, survey);
  if (!['in_progress'].includes(survey.status)) throw ruleViolation('Evidence can only be added while the survey is in progress');
  if (!file.mimetype.startsWith('image/') && file.mimetype !== 'application/pdf') throw badRequest('Survey evidence must be a photograph or PDF');
  const doc = await uploadDocument(tx, actor, {
    recordType: 'survey', recordId: id, category: 'survey_photo', filename: file.filename, mimeType: file.mimetype, buffer: file.buffer, visibility: 'internal',
    capturedAt: meta.capturedAt ? new Date(meta.capturedAt) : new Date(), latitude: meta.latitude ?? null, longitude: meta.longitude ?? null,
  });
  const [ev] = await tx.insert(s.surveyEvidence).values({
    surveyId: id, documentId: doc.id, category: meta.category, caption: meta.caption ?? null, capturedAt: doc.capturedAt,
    latitude: meta.latitude ?? null, longitude: meta.longitude ?? null, userId: actor.userId,
  }).returning();
  return { evidence: ev, document: doc };
}

export async function submitSurvey(tx: Executor, actor: Actor, id: string, attestation: string, version?: number) {
  const survey = await getVisible<Survey>(tx, actor, 'survey', id, { raw: true });
  assertSurveyor(actor, survey);
  const problems: string[] = [];
  if (!survey.readinessStatus) problems.push('Site-readiness assessment is required');
  if (!survey.report || Object.keys(survey.report as object).length === 0) problems.push('Survey report fields are empty');
  const [{ photos }] = await tx.select({ photos: count() }).from(s.surveyEvidence).where(eq(s.surveyEvidence.surveyId, id));
  if (Number(photos) < 1) problems.push('At least one site photograph is required');
  if (problems.length) throw ruleViolation('The survey cannot be submitted yet', problems);
  const updated = await applyTransition(tx, actor, 'survey', { ...survey, version: version ?? survey.version }, 'submit', {
    system: true, extra: { submittedAt: new Date(), submissionAttestation: `${attestation} — ${actor.name} (${actor.email}) at ${new Date().toISOString()}` },
  });
  await closeTasksFor(tx, actor, 'survey', id, `survey_scheduled:${id}`);
  await emit(tx, actor, 'survey.submitted', { recordType: 'survey', recordId: id, payload: { number: survey.number, surveyorId: survey.surveyorId } });
  return updated;
}

const reviewerGuard = async (_tx: Executor, actor: Actor, row: Survey) => {
  if (row.surveyorId === actor.userId) throw forbidden('A surveyor cannot review their own survey');
};
onTransition('survey', 'begin_review', { guard: reviewerGuard });
onTransition('survey', 'approve', {
  guard: reviewerGuard,
  extra: (_row, body) => ({ reviewedAt: new Date(), reviewComment: body.comment ?? body.reason }),
  after: async (tx, actor, row) => {
    await tx.update(s.surveys).set({ reviewedBy: actor.userId }).where(eq(s.surveys.id, row.id));
    await advanceLead(tx, actor, row.leadId, 'survey_completed');
    await closeTasksFor(tx, actor, 'survey', row.id);
  },
});
onTransition('survey', 'reject', {
  guard: reviewerGuard,
  extra: (_row, body) => ({ reviewedAt: new Date(), reviewComment: body.reason }),
  after: async (tx, actor, row) => { await tx.update(s.surveys).set({ reviewedBy: actor.userId }).where(eq(s.surveys.id, row.id)); await closeTasksFor(tx, actor, 'survey', row.id); },
});
onTransition('survey', 'request_resurvey', { extra: (_row, body) => ({ reviewComment: body.reason }) });
onTransition('survey', 'reschedule', { extra: () => ({ startedAt: null, submittedAt: null, scheduledAt: null }) });
