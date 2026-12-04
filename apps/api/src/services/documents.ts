import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { badRequest, notFound } from '../lib/errors';
import { getVisible } from '../lib/records';
import { OBJECTS } from '../lib/registry';
import { putFile, validateUpload } from '../integrations/storage';

export interface UploadInput {
  recordType: string;
  recordId: string;
  category: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  visibility?: 'internal' | 'partner' | 'customer';
  expiresOn?: string | null;
  capturedAt?: Date | null;
  latitude?: string | null;
  longitude?: string | null;
  previousVersionId?: string | null;
  reviewRequired?: boolean;
}

/** Which document visibilities an actor kind may see. */
export function visibleLevels(actor: Actor): string[] {
  if (actor.kind === 'internal') return ['internal', 'partner', 'customer'];
  if (actor.kind === 'partner') return ['partner', 'customer'];
  return ['customer'];
}

export async function uploadDocument(tx: Executor, actor: Actor, input: UploadInput) {
  requirePerm(actor, 'document.upload');
  if (!OBJECTS[input.recordType]) throw badRequest(`Documents cannot be attached to ${input.recordType}`);
  await getVisible(tx, actor, input.recordType, input.recordId, { raw: true }); // 404 if not visible
  const problem = validateUpload(input.mimeType, input.buffer);
  if (problem) throw badRequest(problem);

  let versionNo = 1;
  if (input.previousVersionId) {
    const [prev] = await tx.select().from(s.documents).where(and(eq(s.documents.id, input.previousVersionId), eq(s.documents.orgId, actor.orgId)));
    if (!prev || prev.recordType !== input.recordType || prev.recordId !== input.recordId) throw badRequest('Previous version must belong to the same record');
    versionNo = prev.versionNo + 1;
    await tx.update(s.documents).set({ isLatest: false }).where(eq(s.documents.id, prev.id));
  }
  const stored = await putFile(input.buffer, input.filename);
  const defaultVisibility = actor.kind === 'customer' ? 'customer' : actor.kind === 'partner' ? 'partner' : 'internal';
  let visibility = input.visibility ?? defaultVisibility;
  if (!visibleLevels(actor).includes(visibility)) visibility = defaultVisibility; // cannot upload something you couldn't see
  const [doc] = await tx.insert(s.documents).values({
    orgId: actor.orgId, recordType: input.recordType, recordId: input.recordId, category: input.category,
    name: input.filename.slice(0, 200), mimeType: input.mimeType, sizeBytes: stored.size, storageKey: stored.storageKey, sha256: stored.sha256,
    versionNo, previousVersionId: input.previousVersionId ?? null, visibility, expiresOn: input.expiresOn ?? null,
    reviewStatus: input.reviewRequired ? 'pending' : 'not_required', capturedAt: input.capturedAt ?? new Date(),
    latitude: input.latitude ?? null, longitude: input.longitude ?? null, uploadedBy: actor.userId,
  }).returning();
  await audit(tx, actor, { action: 'document.upload', recordType: input.recordType, recordId: input.recordId, after: { documentId: doc.id, name: doc.name, category: doc.category, sha256: doc.sha256, versionNo } });
  return doc;
}

export async function listDocuments(tx: Executor, actor: Actor, recordType: string, recordId: string) {
  await getVisible(tx, actor, recordType, recordId, { raw: true });
  return tx.select().from(s.documents)
    .where(and(eq(s.documents.recordType, recordType), eq(s.documents.recordId, recordId), isNull(s.documents.deletedAt), inArray(s.documents.visibility, visibleLevels(actor))))
    .orderBy(desc(s.documents.uploadedAt));
}

export async function getDocumentChecked(tx: Executor, actor: Actor, documentId: string) {
  const [doc] = await tx.select().from(s.documents).where(and(eq(s.documents.id, documentId), eq(s.documents.orgId, actor.orgId), isNull(s.documents.deletedAt)));
  if (!doc || !visibleLevels(actor).includes(doc.visibility)) throw notFound('Document');
  await getVisible(tx, actor, doc.recordType, doc.recordId, { raw: true });
  return doc;
}

export async function reviewDocument(tx: Executor, actor: Actor, documentId: string, decision: 'approved' | 'rejected', comment: string | null) {
  const doc = await getDocumentChecked(tx, actor, documentId);
  if (actor.kind !== 'internal' || !(has(actor, 'partner.verify') || has(actor, 'survey.review') || has(actor, 'workorder.review') || has(actor, 'admin.settings'))) {
    requirePerm(actor, 'partner.verify');
  }
  await tx.update(s.documents).set({ reviewStatus: decision, reviewedBy: actor.userId, reviewedAt: new Date(), reviewComment: comment }).where(eq(s.documents.id, doc.id));
  await audit(tx, actor, { action: `document.${decision}`, recordType: doc.recordType, recordId: doc.recordId, after: { documentId: doc.id, decision }, reason: comment });
}
