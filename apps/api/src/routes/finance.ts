import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { formatINR } from '@aiec/shared';
import {
  commissionAdjustment, commissionRuleCreate, commissionStatementCreate, invoiceCreate, paymentRecord, paymentVerify, payoutCreate, payoutPaid,
  reconciliationInput, refundProcess, refundRequest, versionField,
} from '@aiec/shared';
import { withTx } from '../app';
import { config } from '../config';
import { getDb, schema as s } from '../db';
import { systemActor } from '../lib/actor';
import { AppError } from '../lib/errors';
import { hmac, safeEqual } from '../auth/crypto';
import { applyDeliveryReceipt } from '../integrations/messaging';
import { audit } from '../lib/audit';
import { nextNumber } from '../lib/numbering';
import { emit } from '../workflow/engine';
import { createHmac } from 'node:crypto';
import * as fin from '../services/finance';
import * as com from '../services/commission';

const idParam = (req: any) => (req.params as { id: string }).id;
const ver = z.object(versionField);

function verifySignature(secret: string, raw: string, header: unknown) {
  if (!secret) throw new AppError(503, 'not_configured', 'This webhook is not configured');
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  if (typeof header !== 'string' || !safeEqual(expected, header.replace(/^sha256=/, ''))) throw new AppError(401, 'bad_signature', 'Invalid signature');
}

export async function financeRoutes(app: FastifyInstance) {
  // ---- Invoices & payments --------------------------------------------------
  app.post('/api/invoices', async (req) => withTx(req, (tx, a) => fin.createInvoice(tx, a, invoiceCreate.parse(req.body))));
  app.post('/api/invoices/:id/cancel', async (req) => {
    const b = z.object({ reason: z.string().trim().min(1).max(1000) }).parse(req.body);
    return withTx(req, (tx, a) => fin.cancelInvoice(tx, a, idParam(req), b.reason));
  });
  app.post('/api/payments', async (req) => withTx(req, (tx, a) => fin.recordPayment(tx, a, paymentRecord.parse(req.body))));
  app.post('/api/payments/:id/verify', async (req) => {
    const b = paymentVerify.parse(req.body);
    return withTx(req, (tx, a) => fin.verifyPayment(tx, a, idParam(req), b.decision, b.note, b.allocations, b.version));
  });
  app.post('/api/payments/:id/reconcile', async (req) => withTx(req, (tx, a) => fin.reconcilePayment(tx, a, idParam(req), reconciliationInput.parse(req.body))));
  app.get('/api/payments/:id/allocations', async (req) => withTx(req, async (tx, a) => {
    const { getVisible } = await import('../lib/records');
    await getVisible(tx, a, 'payment', idParam(req), { raw: true });
    return { rows: await tx.select().from(s.paymentAllocations).where(eq(s.paymentAllocations.paymentId, idParam(req))) };
  }));
  app.post('/api/refunds', async (req) => {
    const b = refundRequest.parse(req.body);
    return withTx(req, (tx, a) => fin.requestRefund(tx, a, b.paymentId, b.amount, b.reason));
  });
  app.post('/api/refunds/:id/process', async (req) => {
    const b = refundProcess.parse(req.body);
    return withTx(req, (tx, a) => fin.processRefund(tx, a, idParam(req), b.processedRef, b.version));
  });
  app.get('/api/projects/:id/finance', async (req) => withTx(req, (tx, a) => fin.projectFinance(tx, a, idParam(req))));

  // ---- Commission -----------------------------------------------------------
  app.post('/api/commission-rules', async (req) => withTx(req, (tx, a) => com.createRule(tx, a, commissionRuleCreate.parse(req.body))));
  app.post('/api/commission-rules/:id/submit', async (req) => withTx(req, (tx, a) => com.requestRuleActivation(tx, a, idParam(req))));
  app.post('/api/commission-rules/:id/retire', async (req) => {
    const b = z.object({ effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(1).max(1000) }).parse(req.body);
    await withTx(req, (tx, a) => com.retireRule(tx, a, idParam(req), b.effectiveTo, b.reason));
    return { ok: true };
  });
  app.get('/api/projects/:id/commission', async (req) => withTx(req, (tx, a) => com.projectCommission(tx, a, idParam(req))));
  app.post('/api/projects/:id/commission/recalculate', async (req) => withTx(req, async (tx, a) => {
    const { requirePerm } = await import('../lib/actor');
    requirePerm(a, 'commission.review');
    return { entry: await com.recalcCommission(tx, a, idParam(req), { type: 'manual_recalculation', id: a.userId }) };
  }));
  app.post('/api/commission-adjustments', async (req) => {
    const b = commissionAdjustment.parse(req.body);
    return withTx(req, (tx, a) => com.postAdjustment(tx, a, b.projectId, b.amount, b.reason));
  });
  app.post('/api/commission-statements', async (req) => {
    const b = commissionStatementCreate.parse(req.body);
    return withTx(req, (tx, a) => com.createStatement(tx, a, b.partnerId, b.periodStart, b.periodEnd));
  });
  app.get('/api/commission-statements/:id/detail', async (req) => withTx(req, (tx, a) => com.statementDetail(tx, a, idParam(req))));
  app.post('/api/commission-statements/:id/submit', async (req) => withTx(req, (tx, a) => com.submitStatement(tx, a, idParam(req), ver.parse(req.body ?? {}).version)));
  app.post('/api/commission-statements/:id/dispute', async (req) => {
    const b = z.object({ reason: z.string().trim().min(1).max(2000), ...versionField }).parse(req.body);
    return withTx(req, (tx, a) => com.disputeStatement(tx, a, idParam(req), b.reason, b.version));
  });
  app.post('/api/commission-statements/:id/resolve', async (req) => {
    const b = z.object({ comment: z.string().trim().min(1).max(2000), cancel: z.boolean().default(false), ...versionField }).parse(req.body);
    return withTx(req, (tx, a) => com.resolveDispute(tx, a, idParam(req), b.comment, b.cancel, b.version));
  });
  app.post('/api/payouts', async (req) => withTx(req, (tx, a) => com.createPayout(tx, a, payoutCreate.parse(req.body))));
  app.post('/api/payouts/:id/paid', async (req) => {
    const b = payoutPaid.parse(req.body);
    return withTx(req, (tx, a) => com.markPayoutPaid(tx, a, idParam(req), b.paymentRef, b.paidAt, b.version));
  });
  app.post('/api/payouts/:id/reconcile', async (req) => {
    const b = reconciliationInput.parse(req.body);
    return withTx(req, (tx, a) => com.reconcilePayout(tx, a, idParam(req), b.statementRef, b.bankDate, b.bankAmount, b.notes));
  });

  // ---- Webhooks (signed; no session) ------------------------------------------
  await app.register(async (hooks) => {
    hooks.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
      try { done(null, { raw: body as string, json: JSON.parse(body as string) }); } catch (e) { done(e as Error, undefined); }
    });

    /**
     * Payment gateway notification. Body: { projectNumber, amount (paise), transactionRef, paidAt (YYYY-MM-DD), method }.
     * Header X-AIEC-Signature: hex HMAC-SHA256 of the raw body with PAYMENT_GATEWAY_WEBHOOK_SECRET.
     * The payment is recorded as pending verification — a gateway notice alone never marks money as received.
     */
    hooks.post('/api/webhooks/payments', async (req) => {
      const { raw, json } = req.body as { raw: string; json: any };
      verifySignature(config.integrations.paymentWebhookSecret, raw, req.headers['x-aiec-signature']);
      const b = z.object({ projectNumber: z.string(), amount: z.number().int().positive(), transactionRef: z.string().min(1).max(100), paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), method: z.string().default('gateway') }).parse(json);
      const db = getDb();
      return db.transaction(async (tx) => {
        const [p] = await tx.select().from(s.projects).where(eq(s.projects.number, b.projectNumber));
        if (!p) throw new AppError(404, 'not_found', 'Unknown project');
        const actor = systemActor(p.orgId);
        const number = await nextNumber(tx, p.orgId, 'payment');
        const [pay] = await tx.insert(s.payments).values({
          orgId: p.orgId, number, projectId: p.id, accountId: p.accountId, amount: b.amount, paymentDate: b.paidAt, method: 'gateway',
          transactionRef: b.transactionRef, status: 'pending_verification', source: 'gateway', reconciled: false, notes: `Gateway notification (${b.method})`,
        } as any).returning();
        await audit(tx, actor, { action: 'payment.gateway_notice', recordType: 'payment', recordId: pay.id, after: { number, amount: b.amount, transactionRef: b.transactionRef } });
        await emit(tx, actor, 'payment.recorded', { recordType: 'payment', recordId: pay.id, payload: { number, amountFormatted: formatINR(b.amount), projectId: p.id } });
        return { received: true, payment: number, status: 'pending_verification' };
      });
    });

    /** Messaging provider delivery receipts: { providerMessageId, status: delivered|read|failed, error? }. */
    hooks.post('/api/webhooks/messaging/receipt', async (req) => {
      const { raw, json } = req.body as { raw: string; json: any };
      verifySignature(process.env.MESSAGING_WEBHOOK_SECRET ?? '', raw, req.headers['x-aiec-signature']);
      const b = z.object({ providerMessageId: z.string().min(1), status: z.enum(['delivered', 'read', 'failed']), error: z.string().optional() }).parse(json);
      await applyDeliveryReceipt(b.providerMessageId, b.status, b.error);
      return { ok: true };
    });
  });
}

export { hmac };
