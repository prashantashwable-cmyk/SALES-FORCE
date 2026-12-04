import { and, eq, inArray, isNull } from 'drizzle-orm';
import { ROLES, type ActorKind } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import type { Actor } from '../lib/actor';

export async function loadActor(db: Executor, userId: string, ip?: string): Promise<Actor | null> {
  const [u] = await db.select().from(s.users).where(and(eq(s.users.id, userId), isNull(s.users.deletedAt)));
  if (!u || u.status !== 'active') return null;
  const roleRows = await db.select({ id: s.roles.id, key: s.roles.key, kind: s.roles.kind })
    .from(s.userRoleAssignments).innerJoin(s.roles, eq(s.roles.id, s.userRoleAssignments.roleId))
    .where(eq(s.userRoleAssignments.userId, userId));
  let partnerIds: string[] = [];
  let partnerRole: Actor['partnerRole'] = null;
  let accountIds: string[] = [];
  const kind = (u.userType as ActorKind) ?? 'internal';
  if (kind === 'partner') {
    const pa = await db.select().from(s.partnerUserAssignments).where(and(eq(s.partnerUserAssignments.userId, userId), eq(s.partnerUserAssignments.active, true)));
    partnerIds = pa.map((p) => p.partnerId);
    partnerRole = pa.some((p) => p.partnerRole === 'admin') ? 'admin' : pa.length ? 'technician' : null;
  }
  if (kind === 'customer') {
    const cs = await db.select({ accountId: s.contacts.accountId }).from(s.contacts).where(and(eq(s.contacts.userId, userId), isNull(s.contacts.deletedAt)));
    accountIds = [...new Set(cs.map((c) => c.accountId))];
  }
  // A role of a different kind than the user never grants permissions (e.g. an internal role assigned to a partner user).
  const allowedRoles = roleRows.filter((r) => r.kind === kind);
  const permRows = allowedRoles.length
    ? await db.select({ key: s.rolePermissions.permissionKey }).from(s.rolePermissions).where(inArray(s.rolePermissions.roleId, allowedRoles.map((r) => r.id)))
    : [];
  return {
    userId: u.id,
    orgId: u.orgId,
    name: u.name,
    email: u.email,
    kind,
    roles: allowedRoles.map((r) => r.key),
    perms: new Set(permRows.map((p) => p.key)),
    partnerIds,
    partnerRole,
    accountIds,
    managerId: u.managerId,
    ip,
  };
}

export const roleLabel = (key: string) => (ROLES as Record<string, { label: string }>)[key]?.label ?? key;
