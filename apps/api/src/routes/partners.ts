import type { FastifyInstance } from 'fastify';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  capabilityInput, partnerAgreementCreate, partnerCreate, partnerDocumentCreate, partnerDocumentReview, partnerUpdate, partnerUserCreate,
  proposalCompliance, proposalInvite, proposalSelect, proposalSubmit, serviceAreaInput, versionField,
} from '@aiec/shared';
import { withTx } from '../app';
import { getDb, schema as s } from '../db';
import { requirePerm } from '../lib/actor';
import { getVisible } from '../lib/records';
import * as partners from '../services/partners';
import * as proposals from '../services/proposals';

const idParam = (req: any) => (req.params as { id: string }).id;
const commentBody = z.object({ comment: z.string().trim().max(2000).nullish(), ...versionField });
const reasonBody = z.object({ reason: z.string().trim().min(1).max(2000), ...versionField });

export async function partnerRoutes(app: FastifyInstance) {
  // ---- Partner companies ---------------------------------------------------
  app.post('/api/partners', async (req) => withTx(req, (tx, a) => partners.createPartner(tx, a, partnerCreate.parse(req.body))));
  app.patch('/api/partners/:id', async (req) => withTx(req, (tx, a) => partners.updatePartner(tx, a, idParam(req), partnerUpdate.parse(req.body))));
  app.get('/api/partners/:id/profile', async (req) => withTx(req, (tx, a) => partners.partnerProfile(tx, a, idParam(req))));
  app.get('/api/partners/:id/users', async (req) => ({ rows: await withTx(req, (tx, a) => partners.listPartnerUsers(tx, a, idParam(req))) }));
  app.post('/api/partners/:id/users', async (req) => withTx(req, (tx, a) => partners.createPartnerUser(tx, a, idParam(req), partnerUserCreate.parse(req.body))));
  app.post('/api/partners/:id/documents', async (req) => withTx(req, (tx, a) => partners.addPartnerDocument(tx, a, idParam(req), partnerDocumentCreate.parse(req.body))));
  app.post('/api/partner-documents/:id/review', async (req) => {
    const b = partnerDocumentReview.parse(req.body);
    return withTx(req, (tx, a) => partners.reviewPartnerDocument(tx, a, idParam(req), b.decision, b.remarks, b.version));
  });
  app.put('/api/partners/:id/service-areas', async (req) => {
    const b = z.object({ areas: z.array(serviceAreaInput).max(200) }).parse(req.body);
    await withTx(req, (tx, a) => partners.setServiceAreas(tx, a, idParam(req), b.areas));
    return { ok: true };
  });
  app.put('/api/partners/:id/capabilities', async (req) => {
    const b = z.object({ capabilities: z.array(capabilityInput).max(50) }).parse(req.body);
    await withTx(req, (tx, a) => partners.setCapabilities(tx, a, idParam(req), b.capabilities));
    return { ok: true };
  });
  app.post('/api/partners/:id/approve', async (req) => {
    const b = z.object({ comment: z.string().trim().min(1).max(2000), ...versionField }).parse(req.body);
    return withTx(req, (tx, a) => partners.approvePartner(tx, a, idParam(req), b.comment, b.version));
  });
  app.post('/api/partners/:id/activate', async (req) => {
    const b = commentBody.parse(req.body ?? {});
    return withTx(req, (tx, a) => partners.activatePartner(tx, a, idParam(req), b.comment ?? null, b.version));
  });
  app.get('/api/partners/:id/eligibility', async (req) => {
    const q = req.query as { state?: string; city?: string; elevatorCategory?: string; maintenance?: string };
    return withTx(req, async (tx, a) => {
      await getVisible(tx, a, 'partner', idParam(req), { raw: true });
      const r = await partners.checkEligibility(tx, a.orgId, idParam(req), { state: q.state, city: q.city, elevatorCategory: q.elevatorCategory, requireMaintenance: q.maintenance === 'true' });
      return { eligible: r.eligible, reasons: r.reasons };
    });
  });
  app.get('/api/partners/:id/scorecard', async (req) => withTx(req, async (tx, a) => {
    requirePerm(a, 'partner.read_all');
    await getVisible(tx, a, 'partner', idParam(req), { raw: true });
    return partners.suggestTier(tx, a.orgId, idParam(req));
  }));
  app.post('/api/partners/:id/tier', async (req) => {
    const b = z.object({ tierId: z.uuid(), reason: z.string().trim().min(1).max(1000) }).parse(req.body);
    await withTx(req, (tx, a) => partners.assignTier(tx, a, idParam(req), b.tierId, b.reason));
    return { ok: true };
  });
  app.get('/api/partner-tiers', async (req) => {
    requirePerm(req.actor, 'partner.read_all');
    return { rows: await getDb().select().from(s.partnerTiers).where(eq(s.partnerTiers.orgId, req.actor.orgId)).orderBy(asc(s.partnerTiers.rank)) };
  });
  app.post('/api/partners/:id/agreements', async (req) => withTx(req, (tx, a) => partners.createAgreement(tx, a, idParam(req), partnerAgreementCreate.parse(req.body))));
  app.post('/api/partner-agreements/:id/status', async (req) => {
    const b = z.object({ status: z.enum(['active', 'terminated']), reason: z.string().max(1000).optional() }).parse(req.body);
    return withTx(req, (tx, a) => partners.setAgreementStatus(tx, a, idParam(req), b.status, b.reason));
  });

  /** Active partners with their eligibility for an opportunity (invitation screen). */
  app.get('/api/opportunities/:id/eligible-partners', async (req) => withTx(req, async (tx, a) => {
    requirePerm(a, 'proposal.invite');
    const opp = await getVisible<typeof s.opportunities.$inferSelect>(tx, a, 'opportunity', idParam(req), { raw: true });
    const site = opp.siteId ? (await tx.select().from(s.sites).where(eq(s.sites.id, opp.siteId)))[0] : null;
    const list = await tx.select({ id: s.partners.id, number: s.partners.number, companyName: s.partners.companyName, city: s.partners.city, state: s.partners.state, tierId: s.partners.tierId })
      .from(s.partners).where(and(eq(s.partners.orgId, a.orgId), eq(s.partners.status, 'active'), isNull(s.partners.deletedAt))).orderBy(asc(s.partners.companyName));
    const rows = [];
    for (const p of list) {
      const e = await partners.checkEligibility(tx, a.orgId, p.id, { state: site?.state, city: site?.city, elevatorCategory: opp.elevatorCategory });
      rows.push({ ...p, eligible: e.eligible, reasons: e.reasons });
    }
    return { site: site ? { city: site.city, state: site.state } : null, elevatorCategory: opp.elevatorCategory, rows };
  }));

  // ---- Proposals -----------------------------------------------------------
  app.post('/api/proposals/invite', async (req) => ({ rows: await withTx(req, (tx, a) => proposals.invitePartners(tx, a, proposalInvite.parse(req.body))) }));
  app.get('/api/proposals/:id/brief', async (req) => withTx(req, (tx, a) => proposals.proposalBrief(tx, a, idParam(req))));
  app.post('/api/proposals/:id/submit', async (req) => withTx(req, (tx, a) => proposals.submitProposal(tx, a, idParam(req), proposalSubmit.parse(req.body))));
  app.post('/api/proposals/:id/decline', async (req) => {
    const b = reasonBody.parse(req.body);
    return withTx(req, (tx, a) => proposals.respondInvitation(tx, a, idParam(req), 'decline', b.reason, b.version));
  });
  app.post('/api/proposals/:id/withdraw', async (req) => {
    const b = reasonBody.parse(req.body);
    return withTx(req, (tx, a) => proposals.respondInvitation(tx, a, idParam(req), 'withdraw', b.reason, b.version));
  });
  app.post('/api/proposals/:id/compliance', async (req) => withTx(req, (tx, a) => proposals.reviewCompliance(tx, a, idParam(req), proposalCompliance.parse(req.body))));
  app.post('/api/proposals/:id/share', async (req) => {
    const b = z.object({ share: z.boolean() }).parse(req.body);
    await withTx(req, (tx, a) => proposals.shareWithCustomer(tx, a, idParam(req), b.share));
    return { ok: true };
  });
  app.post('/api/proposals/:id/request-selection', async (req) => {
    const b = proposalSelect.parse(req.body);
    return withTx(req, (tx, a) => proposals.requestSelection(tx, a, idParam(req), b.justification, b.customerChoice, b.version));
  });
  app.get('/api/opportunities/:id/proposals/compare', async (req) => withTx(req, (tx, a) => proposals.compareProposals(tx, a, idParam(req))));
}
