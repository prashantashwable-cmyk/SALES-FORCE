import nodemailer from 'nodemailer';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { config } from '../config';
import { getDb, schema as s, type Executor } from '../db';

export type DeliveryResult =
  | { status: 'submitted'; providerMessageId?: string; provider: string }
  | { status: 'not_configured'; provider: string; error: string }
  | { status: 'failed'; provider: string; error: string; retryable: boolean };

export function channelConfigured(channel: string): boolean {
  const i = config.integrations;
  if (channel === 'email') return !!i.smtpUrl && !!i.smtpFrom;
  if (channel === 'sms') return !!i.smsProviderUrl && !!i.smsProviderToken;
  if (channel === 'whatsapp') return !!i.whatsappApiUrl && !!i.whatsappApiToken;
  return false;
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

/**
 * Submit a message to the configured provider. A successful submission is reported as
 * `submitted` — never `delivered`. Delivery is only recorded when the provider confirms it
 * (webhook), so the application never claims a message reached the recipient on its own.
 */
export async function sendMessage(channel: string, to: string, subject: string, body: string): Promise<DeliveryResult> {
  const i = config.integrations;
  if (!channelConfigured(channel)) return { status: 'not_configured', provider: channel, error: `${channel} integration is not configured (manual mode)` };
  try {
    if (channel === 'email') {
      transport ??= nodemailer.createTransport(i.smtpUrl);
      const info = await transport.sendMail({ from: i.smtpFrom, to, subject, text: body });
      return { status: 'submitted', provider: 'smtp', providerMessageId: info.messageId };
    }
    if (channel === 'sms') {
      const res = await fetch(i.smsProviderUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${i.smsProviderToken}` }, body: JSON.stringify({ to, message: body }), signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return { status: 'failed', provider: 'sms', error: `HTTP ${res.status}`, retryable: res.status >= 500 || res.status === 429 };
      const data: any = await res.json().catch(() => ({}));
      return { status: 'submitted', provider: 'sms', providerMessageId: data?.id ?? data?.messageId };
    }
    if (channel === 'whatsapp') {
      const res = await fetch(i.whatsappApiUrl, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${i.whatsappApiToken}` },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/\D/g, ''), type: 'text', text: { body: `${subject}\n${body}` } }), signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { status: 'failed', provider: 'whatsapp', error: `HTTP ${res.status}`, retryable: res.status >= 500 || res.status === 429 };
      const data: any = await res.json().catch(() => ({}));
      return { status: 'submitted', provider: 'whatsapp', providerMessageId: data?.messages?.[0]?.id };
    }
    return { status: 'not_configured', provider: channel, error: 'Unknown channel' };
  } catch (e: any) {
    return { status: 'failed', provider: channel, error: String(e?.message ?? e).slice(0, 500), retryable: true };
  }
}

async function logIntegration(tx: Executor, orgId: string | null, integration: string, operation: string, r: DeliveryResult) {
  await tx.insert(s.integrationLogs).values({
    orgId, integration, direction: 'outbound', operation, success: r.status === 'submitted',
    summary: r.status, error: r.status === 'submitted' ? null : r.error,
  });
}

const MAX_ATTEMPTS = 5;

/** Deliver queued communications. Safe to run concurrently (SKIP LOCKED). */
export async function processOutbox(limit = 25) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(s.communicationLogs)
      .where(and(eq(s.communicationLogs.status, 'queued'), or(isNull(s.communicationLogs.nextAttemptAt), lte(s.communicationLogs.nextAttemptAt, new Date()))))
      .orderBy(s.communicationLogs.createdAt).limit(limit).for('update', { skipLocked: true });
    for (const row of rows) {
      const r = await sendMessage(row.channel, row.recipient ?? '', row.subject ?? '', row.body ?? '');
      const attempts = row.attempts + 1;
      let status: string = r.status;
      let nextAttemptAt: Date | null = null;
      if (r.status === 'failed' && r.retryable && attempts < MAX_ATTEMPTS) {
        status = 'queued';
        nextAttemptAt = new Date(Date.now() + 2 ** attempts * 60_000);
      }
      await tx.update(s.communicationLogs).set({
        status, attempts, nextAttemptAt, provider: r.provider,
        providerMessageId: r.status === 'submitted' ? r.providerMessageId ?? null : row.providerMessageId,
        error: r.status === 'submitted' ? null : r.error, updatedAt: new Date(),
      }).where(eq(s.communicationLogs.id, row.id));
      await logIntegration(tx, row.orgId, row.channel, 'send', r);
    }
    return rows.length;
  });
}

/** Provider delivery receipts (e.g. WhatsApp status webhook) — the only path to 'delivered'. */
export async function applyDeliveryReceipt(providerMessageId: string, status: 'delivered' | 'read' | 'failed', error?: string) {
  const db = getDb();
  await db.update(s.communicationLogs)
    .set({ status: status === 'read' ? 'delivered' : status, error: error ?? null, updatedAt: new Date() })
    .where(and(eq(s.communicationLogs.providerMessageId, providerMessageId), inArray(s.communicationLogs.status, ['submitted', 'queued'])));
}

export { sql };
