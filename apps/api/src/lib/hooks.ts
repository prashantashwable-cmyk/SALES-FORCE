import type { Executor } from '../db';
import type { Actor } from './actor';

export type TransitionHook = (tx: Executor, actor: Actor, row: any, body: { reason?: string | null; comment?: string | null }, updated?: any) => Promise<void>;
interface Hooks { guard?: TransitionHook; after?: TransitionHook; extra?: (row: any, body: any) => Record<string, unknown> }
const registry = new Map<string, Hooks>();

/** Register domain behaviour for a generic (non-system) transition. */
export function onTransition(object: string, action: string, hooks: Hooks) {
  registry.set(`${object}:${action}`, hooks);
}
export function getHooks(object: string, action: string): Hooks {
  return registry.get(`${object}:${action}`) ?? {};
}

/** Per-object edit check beyond visibility (e.g. *_own permissions). */
const editChecks = new Map<string, (actor: Actor, row: any) => boolean>();
export function onEditCheck(object: string, fn: (actor: Actor, row: any) => boolean) {
  editChecks.set(object, fn);
}
export function canEdit(object: string, actor: Actor, row: any) {
  const fn = editChecks.get(object);
  return fn ? fn(actor, row) : true;
}
