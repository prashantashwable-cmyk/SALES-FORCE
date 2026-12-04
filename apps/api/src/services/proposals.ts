import { and, asc, eq, inArray, ne, notInArray } from 'drizzle-orm';
import type { z } from 'zod';
import type { proposalCompliance, proposalInvite, proposalSubmit } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { has, requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { logActivity } from '../lib/activity';
import { badRequest, forbidden, ruleViolation } from '../lib/errors';
import { onTransition } from '../lib/hooks';
import { nextNumber } from '../lib/numbering';
import { getVisible } from '../lib/records';
import { getSetting } from '../lib/settings';
import { applyTransition, updateVersioned } from '../lib/transition';
import { addDays } from '../lib/util';
import { closeTasksFor, emit, notify } from '../workflow/engine';
import { registerApprovalHandler, requestApproval } from './approvals';
import { checkEligibility, partnerScorecard } from './partners';
import { setOpportunityStage } from './crm';

type Proposal = typeof s.partnerProposals.$inferSelect;
type Opportunity = typeof s.opportunities.$inferSelect;

const OPEN = ['invited', 'submitted', 'shortlisted', 'selection_pending'];

/** Where the work is and what it needs: the basis for partner eligibility. */
async function workRequirements(tx: Executor, opp: Opportunity) {
  const site = opp.siteId ? (await tx.select().from(s.sites).where(eq(s.sites.id, opp.siteId)))[0] : null;
  return { state: site?.state ?? null, city: site?.city ?? null, elevatorCategory: opp.elevatorCategory ?? null };
}

function assertOwnPartnerAdmin(actor: Actor, p: Proposal) {
  if (!(actor.kind === 'partner' && actor.partnerRole === 'admin' && actor.partnerIds.includes(p.partnerId) && has(actor, 'partner_portal.proposals'))) {
    throw forbidden('Only the invited partner company’s administrator can respond');
  }
}

export async function invitePartners(tx: Executor, actor: Actor, input: z.infer<typeof proposalInvite>) {
  requirePerm(actor, 'proposal.invite');
  const opp = await getVisible<Opportunity>(tx, actor, 'opportunity', input.opportunityId, { raw: true });
  if (opp.selectedPartnerId) throw ruleViolation('A partner has already been selected for this opportunity');
  if (opp.stage === 'closed_lost') throw ruleViolation('This opportunity is closed');
  if (input.quotationId) {
    const [q] = await tx.select().from(s.quotations).where(eq(s.quotations.id, input.quotationId));
    if (!q || q.opportunityId !== opp.id) throw badRequest('Quotation does not belong to this opportunity');
  }
  const req = await workRequirements(tx, opp);
  const { proposalResponseDays } = await getSetting(tx, actor.orgId, 'sla');
  const due = input.responseDueAt ? new Date(input.responseDueAt) : addDays(new Date(), proposalResponseDays);
  if (due.getTime() <= Date.now()) throw ruleViolation('The response deadline must be in the future');

  const problems: { partnerId: string; reasons: string[] }[] = [];
  for (const partnerId of input.partnerIds) {
    const e = await checkEligibility(tx, actor.orgId, partnerId, req);
    if (!e.eligible) problems.push({ partnerId, reasons: e.reasons });
  }
  if (problems.length) throw ruleViolation('Some partners are not eligible for this work', problems);

  const existing = await tx.select().from(s.partnerProposals).where(and(eq(s.partnerProposals.opportunityId, opp.id), inArray(s.partnerProposals.partnerId, input.partnerIds)));
  if (existing.length) throw ruleViolation('Some partners already have an invitation for this opportunity', existing.map((e) => ({ partnerId: e.partnerId, number: e.number, status: e.status })));

  const created: Proposal[] = [];
  for (const partnerId of input.partnerIds) {
    const number = await nextNumber(tx, actor.orgId, 'proposal');
    const [p] = await tx.insert(s.partnerProposals).values({
      orgId: actor.orgId, number, opportunityId: opp.id, quotationId: input.quotationId ?? opp.acceptedQuotationId ?? null, partnerId, status: 'invited',
      invitedBy: actor.userId, invitedAt: new Date(), responseDueAt: due, invitationNote: input.note ?? null, createdBy: actor.userId, updatedBy: actor.userId,
    } as any).returning();
    created.push(p);
    await audit(tx, actor, { action: 'proposal.invite', recordType: 'partner_proposal', recordId: p.id, after: { number, partnerId, opportunity: opp.number, responseDueAt: due } });
    await emit(tx, actor, 'proposal.invited', { recordType: 'partner_proposal', recordId: p.id, payload: { number, partnerId, responseDueAt: due.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) } });
  }
  if (!['partner_selection', 'closed_won'].includes(opp.stage)) await setOpportunityStage(tx, opp.id, 'partner_selection');
  await logActivity(tx, actor, { recordType: 'opportunity', recordId: opp.id, type: 'system', subject: `${created.length} partner(s) invited to propose`, body: created.map((c) => c.number).join(', ') });
  return created;
}

/**
 * The brief a partner sees for an invitation: locality, building and technical scope — no
 * customer identity, contact details or AIEC pricing until the partner is selected.
 */
export async function proposalBrief(tx: Executor, actor: Actor, id: string) {
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id);
  const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, p.opportunityId));
  const site = opp?.siteId ? (await tx.select().from(s.sites).where(eq(s.sites.id, opp.siteId)))[0] : null;
  let specs: unknown = null;
  let scope: { description: string; qty: string; unit: string | null; category: string | null }[] = [];
  if (p.quotationId) {
    const [q] = await tx.select().from(s.quotations).where(eq(s.quotations.id, p.quotationId));
    if (q) {
      const [v] = await tx.select().from(s.quotationVersions).where(and(eq(s.quotationVersions.quotationId, q.id), eq(s.quotationVersions.versionNo, q.currentVersionNo)));
      if (v) {
        specs = v.specs;
        scope = (await tx.select().from(s.quotationItems).where(eq(s.quotationItems.versionId, v.id)).orderBy(asc(s.quotationItems.sort)))
          .map((i) => ({ description: i.description, qty: i.qty, unit: i.unit, category: i.category }));
      }
    }
  }
  const selected = p.status === 'selected';
  const internal = actor.kind === 'internal';
  return {
    proposal: p,
    opportunity: { number: opp?.number, elevatorCategory: opp?.elevatorCategory, liftsRequired: opp?.liftsRequired, name: internal || selected ? opp?.name : undefined },
    site: site ? {
      city: site.city, state: site.state, pincode: site.pincode, buildingType: site.buildingType, floors: site.floors,
      address: internal || selected ? site.address : undefined, name: internal || selected ? site.name : undefined,
    } : null,
    specs, scope,
  };
}

export async function submitProposal(tx: Executor, actor: Actor, id: string, input: z.infer<typeof proposalSubmit>) {
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id, { raw: true });
  assertOwnPartnerAdmin(actor, p);
  if (p.responseDueAt && p.responseDueAt.getTime() < Date.now()) throw ruleViolation('The response deadline has passed');
  const total = input.paymentMilestones.reduce((a, m) => a + m.percentageBps, 0);
  if (total !== 10000) throw ruleViolation(`Payment milestones must total 100% (currently ${(total / 100).toFixed(2)}%)`);
  const [partner] = await tx.select().from(s.partners).where(eq(s.partners.id, p.partnerId));
  if (partner?.status !== 'active') throw ruleViolation('Your partner account must be active to submit proposals');
  const { version, ...rest } = input;
  return applyTransition(tx, actor, 'partner_proposal', { ...p, version: version ?? p.version }, 'submit', {
    system: true, authorized: true,
    extra: { ...rest, specs: rest.specs as any, paymentMilestones: rest.paymentMilestones as any, submittedAt: new Date(), submittedBy: actor.userId },
  });
}

export async function respondInvitation(tx: Executor, actor: Actor, id: string, action: 'decline' | 'withdraw', reason: string, version?: number) {
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id, { raw: true });
  assertOwnPartnerAdmin(actor, p);
  const updated = await applyTransition(tx, actor, 'partner_proposal', { ...p, version: version ?? p.version }, action, { system: true, authorized: true, reason });
  await notify(tx, actor, { userIds: [p.invitedBy].filter(Boolean) as string[], type: 'proposal_update', title: `Proposal ${p.number} ${action === 'decline' ? 'declined' : 'withdrawn'} by partner`, body: reason, recordType: 'partner_proposal', recordId: p.id });
  return updated;
}

export async function reviewCompliance(tx: Executor, actor: Actor, id: string, input: z.infer<typeof proposalCompliance>) {
  requirePerm(actor, 'proposal.select');
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id, { raw: true });
  if (!['submitted', 'shortlisted'].includes(p.status)) throw ruleViolation('Only submitted or shortlisted proposals can be reviewed');
  const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, p.opportunityId));
  const elig = await checkEligibility(tx, actor.orgId, p.partnerId, await workRequirements(tx, opp));
  const review = { ...input, version: undefined, systemEligibility: { eligible: elig.eligible, reasons: elig.reasons }, reviewedBy: actor.userId, reviewedByName: actor.name, reviewedAt: new Date().toISOString() };
  const updated = await updateVersioned(tx, s.partnerProposals, id, input.version, { complianceReview: review }, actor);
  await audit(tx, actor, { action: 'proposal.compliance_review', recordType: 'partner_proposal', recordId: id, after: review });
  return updated;
}

/** Side-by-side comparison of proposals for an opportunity. */
export async function compareProposals(tx: Executor, actor: Actor, opportunityId: string) {
  requirePerm(actor, 'proposal.read_all');
  const opp = await getVisible<Opportunity>(tx, actor, 'opportunity', opportunityId, { raw: true });
  const rows = await tx.select({ p: s.partnerProposals, partnerName: s.partners.companyName, tierId: s.partners.tierId })
    .from(s.partnerProposals).innerJoin(s.partners, eq(s.partners.id, s.partnerProposals.partnerId))
    .where(eq(s.partnerProposals.opportunityId, opp.id)).orderBy(asc(s.partnerProposals.amount));
  const tiers = await tx.select().from(s.partnerTiers).where(eq(s.partnerTiers.orgId, actor.orgId));
  const tierName = new Map(tiers.map((t) => [t.id, t.name]));
  let contractNet: number | null = null;
  if (opp.acceptedQuotationId && has(actor, 'quotation.view_cost')) {
    const [q] = await tx.select().from(s.quotations).where(eq(s.quotations.id, opp.acceptedQuotationId));
    const [v] = q ? await tx.select().from(s.quotationVersions).where(and(eq(s.quotationVersions.quotationId, q.id), eq(s.quotationVersions.versionNo, q.currentVersionNo))) : [];
    contractNet = v ? v.grandTotal - v.taxTotal : null;
  }
  const req = await workRequirements(tx, opp);
  const out = [];
  for (const r of rows) {
    const elig = await checkEligibility(tx, actor.orgId, r.p.partnerId, req);
    out.push({
      ...r.p, partnerName: r.partnerName, tier: r.tierId ? tierName.get(r.tierId) ?? null : null,
      eligibleNow: elig.eligible, eligibilityReasons: elig.reasons,
      scorecard: ['submitted', 'shortlisted', 'selection_pending', 'selected'].includes(r.p.status) ? await partnerScorecard(tx, actor.orgId, r.p.partnerId) : null,
      aiecMargin: contractNet != null && r.p.amount != null ? contractNet - r.p.amount : undefined,
      aiecMarginBps: contractNet && r.p.amount != null ? Math.round(((contractNet - r.p.amount) / contractNet) * 10000) : undefined,
    });
  }
  return { opportunity: { id: opp.id, number: opp.number, stage: opp.stage, selectedPartnerId: opp.selectedPartnerId }, contractNet, proposals: out };
}

export async function shareWithCustomer(tx: Executor, actor: Actor, id: string, share: boolean) {
  requirePerm(actor, 'proposal.select');
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id, { raw: true });
  if (!['submitted', 'shortlisted', 'selection_pending', 'selected'].includes(p.status)) throw ruleViolation('Only submitted proposals can be shared');
  await updateVersioned(tx, s.partnerProposals, id, undefined, { sharedWithCustomer: share }, actor);
  await audit(tx, actor, { action: share ? 'proposal.shared_with_customer' : 'proposal.unshared', recordType: 'partner_proposal', recordId: id });
}

/** Propose a partner for selection; the decision itself is made through the approval chain. */
export async function requestSelection(tx: Executor, actor: Actor, id: string, justification: string, customerChoice: boolean, version?: number) {
  requirePerm(actor, 'proposal.select');
  const p = await getVisible<Proposal>(tx, actor, 'partner_proposal', id, { raw: true });
  const review = p.complianceReview as any;
  const problems: string[] = [];
  if (!review) problems.push('Complete the compliance review first');
  else if (!(review.scopeComplete && review.documentsValid && review.technicalCompliant)) problems.push('The compliance review has open items');
  const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, p.opportunityId));
  if (!opp.acceptedQuotationId) problems.push('The customer has not accepted a quotation for this opportunity yet');
  const elig = await checkEligibility(tx, actor.orgId, p.partnerId, await workRequirements(tx, opp));
  if (!elig.eligible) problems.push(...elig.reasons);
  const pending = await tx.select().from(s.partnerProposals).where(and(eq(s.partnerProposals.opportunityId, p.opportunityId), inArray(s.partnerProposals.status, ['selection_pending', 'selected']), ne(s.partnerProposals.id, id)));
  if (pending.length) problems.push(`Proposal ${pending[0].number} is already ${pending[0].status.replace('_', ' ')}`);
  if (problems.length) throw ruleViolation('This proposal cannot be put forward for selection', problems);

  const updated = await applyTransition(tx, actor, 'partner_proposal', { ...p, version: version ?? p.version }, 'request_selection', {
    system: true, comment: justification, extra: { decisionNote: justification, customerChoice },
  });
  const routing = await getSetting(tx, actor.orgId, 'approval_routing');
  const [partner] = await tx.select().from(s.partners).where(eq(s.partners.id, p.partnerId));
  await requestApproval(tx, actor, {
    type: 'partner_selection', recordType: 'partner_proposal', recordId: id, amount: p.amount,
    title: `Select ${partner.companyName} for ${opp.number}`, summary: `${p.number}: ${justification}${customerChoice ? ' (customer’s choice)' : ''}`,
    levels: routing.partner_selection, reasons: { justification, customerChoice, compliance: review },
  });
  return updated;
}

registerApprovalHandler('partner_selection', {
  async onApproved(tx, actor, req, comment) {
    const [p] = await tx.select().from(s.partnerProposals).where(eq(s.partnerProposals.id, req.recordId));
    await applyTransition(tx, actor, 'partner_proposal', p, 'selection_approved', { system: true, authorized: true, comment: comment ?? `Approved via ${req.number}` });
    const others = await tx.select().from(s.partnerProposals).where(and(eq(s.partnerProposals.opportunityId, p.opportunityId), ne(s.partnerProposals.id, p.id), inArray(s.partnerProposals.status, OPEN)));
    for (const o of others) {
      await tx.update(s.partnerProposals).set({ status: o.status === 'invited' ? 'expired' : 'unsuccessful', decisionNote: 'Another proposal was selected', updatedAt: new Date(), version: o.version + 1 }).where(eq(s.partnerProposals.id, o.id));
      await audit(tx, actor, { action: 'proposal.closed', recordType: 'partner_proposal', recordId: o.id, before: { status: o.status }, after: { status: o.status === 'invited' ? 'expired' : 'unsuccessful' }, reason: `Partner selected via ${req.number}` });
      await notify(tx, actor, { partnerId: o.partnerId, type: 'proposal_update', title: `Proposal ${o.number} was not selected`, body: 'Thank you for your proposal. Another partner was selected for this project.', recordType: 'partner_proposal', recordId: o.id });
    }
    const [opp] = await tx.select().from(s.opportunities).where(eq(s.opportunities.id, p.opportunityId));
    await tx.update(s.opportunities).set({ selectedPartnerId: p.partnerId, updatedAt: new Date() }).where(eq(s.opportunities.id, opp.id));
    await setOpportunityStage(tx, opp.id, 'closed_won');
    await emit(tx, actor, 'partner.selected', { recordType: 'partner_proposal', recordId: p.id, payload: { number: p.number, partnerId: p.partnerId, opportunityNumber: opp.number, opportunityId: opp.id } });
  },
  async onRejected(tx, actor, req, comment) {
    const [p] = await tx.select().from(s.partnerProposals).where(eq(s.partnerProposals.id, req.recordId));
    await applyTransition(tx, actor, 'partner_proposal', p, 'selection_rejected', { system: true, authorized: true, comment: comment ?? `Rejected via ${req.number}` });
  },
});

onTransition('partner_proposal', 'mark_unsuccessful', {
  extra: (_r, b) => ({ decisionNote: b.reason }),
  after: async (tx, actor, row) => {
    await notify(tx, actor, { partnerId: row.partnerId, type: 'proposal_update', title: `Proposal ${row.number} was not selected`, recordType: 'partner_proposal', recordId: row.id });
    await closeTasksFor(tx, actor, 'partner_proposal', row.id);
  },
});

export { notInArray };
