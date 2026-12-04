import type { FastifyInstance } from 'fastify';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  changeRequestCreate, correctiveActionCreate, defectAssign, handoverAcceptance, handoverUpdate, inspectionComplete, inspectionResults, inspectionSchedule,
  inspectionTemplateCreate, issueCreate, issueUpdate, materialCreate, materialUpdate, milestoneUpdate, projectCreate, projectTaskCreate, projectTaskUpdate,
  versionField, workOrderAssign, workOrderCreate, workOrderProgress, workOrderReview,
} from '@aiec/shared';
import { withTx } from '../app';
import { getDb, schema as s } from '../db';
import { has } from '../lib/actor';
import { badRequest } from '../lib/errors';
import { getVisible } from '../lib/records';
import * as projects from '../services/projects';
import * as inst from '../services/installation';
import * as quality from '../services/quality';

const idParam = (req: any) => (req.params as { id: string }).id;
const ver = z.object(versionField);

export async function projectRoutes(app: FastifyInstance) {
  // ---- Projects ------------------------------------------------------------
  app.post('/api/projects', async (req) => withTx(req, (tx, a) => projects.createProject(tx, a, projectCreate.parse(req.body))));
  app.get('/api/projects/:id/overview', async (req) => withTx(req, async (tx, a) => {
    const project = await getVisible(tx, a, 'project', idParam(req));
    const [milestones, tasks, schedules] = await Promise.all([
      tx.select().from(s.projectMilestones).where(eq(s.projectMilestones.projectId, project.id)).orderBy(asc(s.projectMilestones.sequence)),
      a.kind === 'internal' ? tx.select().from(s.projectTasks).where(eq(s.projectTasks.projectId, project.id)) : Promise.resolve([]),
      a.kind === 'partner' ? Promise.resolve([]) : tx.select().from(s.paymentSchedules).where(eq(s.paymentSchedules.projectId, project.id)).orderBy(asc(s.paymentSchedules.sequence)),
    ]);
    const closure = a.kind === 'internal' ? await projects.closureChecklist(tx, a.orgId, project) : null;
    return { project, milestones, tasks, paymentSchedules: schedules, closure };
  }));
  app.patch('/api/milestones/:id', async (req) => withTx(req, (tx, a) => projects.updateMilestone(tx, a, idParam(req), milestoneUpdate.parse(req.body))));
  app.post('/api/projects/:id/tasks', async (req) => withTx(req, (tx, a) => projects.createProjectTask(tx, a, idParam(req), projectTaskCreate.parse(req.body))));
  app.patch('/api/project-tasks/:id', async (req) => withTx(req, (tx, a) => projects.updateProjectTask(tx, a, idParam(req), projectTaskUpdate.parse(req.body))));
  app.post('/api/projects/:id/resume', async (req) => {
    const b = z.object({ comment: z.string().trim().min(1).max(2000), ...versionField }).parse(req.body);
    return withTx(req, (tx, a) => projects.resumeProject(tx, a, idParam(req), b.comment, b.version));
  });
  app.post('/api/projects/:id/request-closure', async (req) => {
    const b = z.object({ note: z.string().trim().min(1).max(2000) }).parse(req.body);
    return withTx(req, (tx, a) => projects.requestClosure(tx, a, idParam(req), b.note));
  });
  app.post('/api/materials', async (req) => withTx(req, (tx, a) => projects.createMaterial(tx, a, materialCreate.parse(req.body))));
  app.patch('/api/materials/:id', async (req) => withTx(req, (tx, a) => projects.updateMaterial(tx, a, idParam(req), materialUpdate.parse(req.body))));
  app.post('/api/issues', async (req) => withTx(req, (tx, a) => projects.createIssue(tx, a, issueCreate.parse(req.body))));
  app.patch('/api/issues/:id', async (req) => withTx(req, (tx, a) => projects.updateIssue(tx, a, idParam(req), issueUpdate.parse(req.body))));
  app.post('/api/change-requests', async (req) => withTx(req, (tx, a) => projects.createChangeRequest(tx, a, changeRequestCreate.parse(req.body))));

  // ---- Work orders ---------------------------------------------------------
  app.post('/api/work-orders', async (req) => withTx(req, (tx, a) => inst.createWorkOrder(tx, a, workOrderCreate.parse(req.body))));
  app.get('/api/work-orders/:id/detail', async (req) => withTx(req, (tx, a) => inst.workOrderDetail(tx, a, idParam(req))));
  app.post('/api/work-orders/:id/assign', async (req) => {
    const b = workOrderAssign.parse(req.body);
    return withTx(req, (tx, a) => inst.assignWorkOrder(tx, a, idParam(req), b.technicianIds, b.teamName ?? null, b.version));
  });
  app.post('/api/work-orders/:id/accept', async (req) => { await withTx(req, (tx, a) => inst.acceptAssignment(tx, a, idParam(req))); return { ok: true }; });
  app.put('/api/work-orders/:id/progress', async (req) => withTx(req, (tx, a) => inst.updateProgress(tx, a, idParam(req), workOrderProgress.parse(req.body))));
  app.post('/api/work-orders/:id/evidence', async (req) => {
    const file = await req.file();
    if (!file) throw badRequest('Attach a photo');
    const buffer = await file.toBuffer();
    const f = (k: string) => ((file.fields as any)?.[k]?.value as string | undefined) || undefined;
    const evidenceKey = f('evidenceKey');
    if (!evidenceKey) throw badRequest('Select what this evidence shows');
    return withTx(req, (tx, a) => inst.addEvidence(tx, a, idParam(req), { buffer, filename: file.filename, mimetype: file.mimetype }, { evidenceKey, capturedAt: f('capturedAt'), latitude: f('latitude'), longitude: f('longitude') }));
  });
  app.post('/api/work-orders/:id/submit', async (req) => withTx(req, (tx, a) => inst.submitWorkOrder(tx, a, idParam(req), ver.parse(req.body ?? {}).version)));
  app.post('/api/work-orders/:id/review', async (req) => withTx(req, (tx, a) => inst.reviewWorkOrder(tx, a, idParam(req), workOrderReview.parse(req.body))));

  // ---- Quality -------------------------------------------------------------
  app.get('/api/inspection-templates', async (req) => {
    if (!has(req.actor, 'inspection.read_all') && !has(req.actor, 'inspection.schedule')) return { rows: [] };
    return { rows: await getDb().select().from(s.inspectionTemplates).where(eq(s.inspectionTemplates.orgId, req.actor.orgId)) };
  });
  app.post('/api/inspection-templates', async (req) => withTx(req, (tx, a) => quality.createTemplate(tx, a, inspectionTemplateCreate.parse(req.body))));
  app.post('/api/inspections', async (req) => withTx(req, (tx, a) => quality.scheduleInspection(tx, a, inspectionSchedule.parse(req.body))));
  app.get('/api/inspections/:id/detail', async (req) => withTx(req, (tx, a) => quality.inspectionDetail(tx, a, idParam(req))));
  app.put('/api/inspections/:id/results', async (req) => withTx(req, (tx, a) => quality.saveResults(tx, a, idParam(req), inspectionResults.parse(req.body))));
  app.post('/api/inspections/:id/complete', async (req) => {
    const b = inspectionComplete.parse(req.body);
    return withTx(req, (tx, a) => quality.completeInspection(tx, a, idParam(req), b.summary, b.version));
  });
  app.post('/api/inspections/:id/reinspect', async (req) => {
    const b = z.object({ inspectorId: z.uuid(), scheduledAt: z.iso.datetime({ offset: true }) }).parse(req.body);
    return withTx(req, (tx, a) => quality.scheduleReinspection(tx, a, idParam(req), b.inspectorId, b.scheduledAt));
  });
  app.post('/api/defects/:id/assign', async (req) => {
    const b = defectAssign.parse(req.body);
    return withTx(req, (tx, a) => quality.assignDefect(tx, a, idParam(req), b.ownerId, b.targetDate, b.version));
  });
  app.get('/api/defects/:id/actions', async (req) => withTx(req, async (tx, a) => {
    await getVisible(tx, a, 'defect', idParam(req), { raw: true });
    return { rows: await tx.select().from(s.correctiveActions).where(eq(s.correctiveActions.defectId, idParam(req))) };
  }));
  app.post('/api/defects/:id/actions', async (req) => withTx(req, (tx, a) => quality.addCorrectiveAction(tx, a, idParam(req), correctiveActionCreate.parse(req.body))));
  app.post('/api/corrective-actions/:id/complete', async (req) => {
    const b = z.object({ note: z.string().trim().min(1).max(2000), evidenceDocumentId: z.uuid().nullish() }).parse(req.body);
    await withTx(req, (tx, a) => quality.completeCorrectiveAction(tx, a, idParam(req), b.note, b.evidenceDocumentId));
    return { ok: true };
  });
  app.get('/api/projects/:id/handover', async (req) => withTx(req, (tx, a) => quality.getHandover(tx, a, idParam(req))));
  app.put('/api/projects/:id/handover', async (req) => withTx(req, (tx, a) => quality.updateHandover(tx, a, idParam(req), handoverUpdate.parse(req.body))));
  app.post('/api/projects/:id/handover/accept', async (req) => {
    const b = handoverAcceptance.parse(req.body);
    return withTx(req, (tx, a) => quality.recordAcceptance(tx, a, idParam(req), b.customerAcceptedBy, b.version));
  });
}
