/**
 * Offline queue for field users (surveyors, partner technicians). Edits made without a connection
 * are stored in IndexedDB with the record version they were based on, then pushed to
 * /api/sync/push. The server applies an operation only if that version is still current;
 * otherwise it records a conflict for the user to resolve. Nothing is silently overwritten.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from './api';

export interface PendingOp { clientOpId: string; recordType: 'survey' | 'work_order'; recordId: string; baseVersion: number; payload: Record<string, unknown>; createdAt: string; label?: string }

const DB = 'aiec-offline';
const STORE = 'ops';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'clientOpId' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r ? (r as IDBRequest<T>).result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export async function listPending(): Promise<PendingOp[]> {
  return ((await tx<PendingOp[]>('readonly', (s) => s.getAll())) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function enqueue(op: Omit<PendingOp, 'clientOpId' | 'createdAt'>) {
  const full: PendingOp = { ...op, clientOpId: crypto.randomUUID(), createdAt: new Date().toISOString() };
  await tx('readwrite', (s) => s.put(full));
  notify();
  return full;
}

export const saveSurveyOffline = (id: string, version: number, payload: Record<string, unknown>) => enqueue({ recordType: 'survey', recordId: id, baseVersion: version, payload, label: 'Survey report' });
export const saveWorkOrderOffline = (id: string, version: number, payload: Record<string, unknown>) => enqueue({ recordType: 'work_order', recordId: id, baseVersion: version, payload, label: 'Work order progress' });

export async function removePending(ids: string[]) {
  await tx('readwrite', (s) => { ids.forEach((id) => s.delete(id)); });
  notify();
}

export interface PushResult { clientOpId: string; result: 'applied' | 'conflict' | 'rejected'; error?: string; duplicate?: boolean }

/** Push queued operations. Applied, conflicting and rejected operations leave the device queue: conflicts and rejections are kept on the server for review. */
export async function pushPending(): Promise<PushResult[]> {
  const ops = await listPending();
  if (!ops.length) return [];
  const res = await api.post<{ results: PushResult[] }>('/api/sync/push', { operations: ops.map(({ label: _l, ...o }) => o) });
  await removePending(res.results.map((r) => r.clientOpId));
  return res.results;
}

export function usePendingCount() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => { listPending().then((l) => setN(l.length)).catch(() => setN(0)); };
    load();
    listeners.add(load);
    return () => { listeners.delete(load); };
  }, []);
  return n;
}

const subscribeOnline = (cb: () => void) => { window.addEventListener('online', cb); window.addEventListener('offline', cb); return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); }; };
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
