import { and, eq } from 'drizzle-orm';
import { DEFAULT_SETTINGS, type SettingKey, type SettingsShape } from '@aiec/shared';
import { schema, type Executor } from '../db';
import type { Actor } from './actor';
import { audit } from './audit';

export async function getSetting<K extends SettingKey>(tx: Executor, orgId: string, key: K): Promise<SettingsShape[K]> {
  const [row] = await tx.select().from(schema.settings).where(and(eq(schema.settings.orgId, orgId), eq(schema.settings.key, key)));
  if (!row) return structuredClone(DEFAULT_SETTINGS[key]);
  // merge so newly added fields get defaults
  const def = DEFAULT_SETTINGS[key] as any;
  const val = row.value as any;
  return (def && typeof def === 'object' && !Array.isArray(def) ? { ...def, ...val } : val) as SettingsShape[K];
}

export async function setSetting<K extends SettingKey>(tx: Executor, actor: Actor, key: K, value: SettingsShape[K], reason?: string) {
  const [existing] = await tx.select().from(schema.settings).where(and(eq(schema.settings.orgId, actor.orgId), eq(schema.settings.key, key)));
  await tx.insert(schema.settings).values({ orgId: actor.orgId, key, value: value as any, updatedBy: actor.userId })
    .onConflictDoUpdate({ target: [schema.settings.orgId, schema.settings.key], set: { value: value as any, updatedBy: actor.userId, updatedAt: new Date() } });
  await tx.insert(schema.settingsHistory).values({ orgId: actor.orgId, key, before: (existing?.value ?? null) as any, after: value as any, changedBy: actor.userId, reason: reason ?? null });
  await audit(tx, actor, { action: 'settings.update', recordType: 'setting', recordId: key, before: existing?.value ?? null, after: value, reason });
}
