import type { ActorKind, PermissionKey } from '@aiec/shared';
import { forbidden } from './errors';

export interface Actor {
  userId: string;
  orgId: string;
  name: string;
  email: string;
  kind: ActorKind;
  roles: string[];
  perms: Set<string>;
  /** Partner companies this user belongs to (partner users only). */
  partnerIds: string[];
  partnerRole: 'admin' | 'technician' | null;
  /** Customer accounts this user may access (customer users only). */
  accountIds: string[];
  managerId?: string | null;
  ip?: string;
}

/** System actor used by the scheduler/worker for automated transitions. */
export function systemActor(orgId: string): Actor {
  return {
    userId: '00000000-0000-0000-0000-000000000000',
    orgId,
    name: 'AIEC Automation',
    email: 'system@aiec.local',
    kind: 'internal',
    roles: ['system'],
    perms: new Set(['*']),
    partnerIds: [],
    partnerRole: null,
    accountIds: [],
  };
}

export const isSystem = (a: Actor) => a.roles.includes('system');

export function has(actor: Actor, perm: PermissionKey): boolean {
  return actor.perms.has('*') || actor.perms.has(perm);
}

export function hasAny(actor: Actor, ...perms: PermissionKey[]): boolean {
  return perms.some((p) => has(actor, p));
}

export function requirePerm(actor: Actor, ...perms: PermissionKey[]): void {
  if (!hasAny(actor, ...perms)) throw forbidden();
}

export function requireInternal(actor: Actor) {
  if (actor.kind !== 'internal') throw forbidden();
}

export function hasRole(actor: Actor, role: string) {
  return actor.roles.includes(role) || isSystem(actor);
}
