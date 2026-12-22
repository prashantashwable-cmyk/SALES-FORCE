import { tf, tr } from '../i18n';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { api } from '../lib/api';
import { ErrorBox, Spinner } from './ui';

export interface DemoUser { id: string; name: string; email: string; kind: string; roles: string[]; roleKeys: string[] }

/** What each role is for, so a tester knows where to start. Keyed by role key. */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Management', keys: ['super_admin', 'executive'] },
  { title: 'Sales', keys: ['sales_manager', 'sales_rep', 'surveyor', 'estimator'] },
  { title: 'Delivery & quality', keys: ['project_manager', 'qa_inspector'] },
  { title: 'Finance & service', keys: ['finance_manager', 'service_manager'] },
  { title: 'Partner portal', keys: ['partner_admin', 'partner_technician'] },
  { title: 'Customer portal', keys: ['customer'] },
];
const HINTS: Record<string, string> = {
  super_admin: 'Users, roles, business settings, audit log',
  executive: 'Company dashboard and final approvals',
  sales_manager: 'Team pipeline, discount and partner approvals',
  sales_rep: 'Leads, follow-ups, opportunities',
  surveyor: 'Site surveys with photos and measurements',
  estimator: 'Quotations and pricing',
  project_manager: 'Projects, work orders, milestones',
  qa_inspector: 'Inspections, checklists and defects',
  finance_manager: 'Invoices, payments, commission',
  service_manager: 'Maintenance contracts and service cases',
  partner_admin: 'Partner company view: invitations, proposals, crew',
  partner_technician: 'Field app: assigned work orders and evidence',
  customer: 'Customer view: quotations, project, payments',
};

export function useDemo() {
  return useQuery({ queryKey: ['demo'], queryFn: () => api.get<{ enabled: boolean; users: DemoUser[] }>('/api/demo'), staleTime: 5 * 60_000, retry: false });
}

/** Lists the sample-data users and signs in as one. The server refuses unless DEMO_MODE is on. */
export function DemoRolePicker({ currentUserId, onDone }: { currentUserId?: string; onDone?: () => void }) {
  const q = useDemo();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (q.isLoading) return <div className="flex justify-center p-4"><Spinner /></div>;
  if (!q.data?.enabled) return null;

  const pick = async (u: DemoUser) => {
    setBusy(u.id); setError(null);
    try {
      await api.post('/api/demo/login', { userId: u.id });
      // Drop the previous user's cached data, then reload who is signed in.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      await qc.refetchQueries({ queryKey: ['me'] });
      onDone?.();
      nav('/');
    } catch (e) { setError(e); } finally { setBusy(null); }
  };

  // Two users with the same role (e.g. two sales managers for maker-checker approvals): show names.
  const roleCount = new Map<string, number>();
  for (const u of q.data.users) roleCount.set(u.roles.join(','), (roleCount.get(u.roles.join(',')) ?? 0) + 1);
  const dupRole = (u: DemoUser) => (roleCount.get(u.roles.join(',')) ?? 0) > 1;
  const used = new Set<string>();
  const groups = GROUPS.map((g) => {
    const users = q.data!.users.filter((u) => !used.has(u.id) && u.roleKeys.some((k) => g.keys.includes(k)));
    users.forEach((u) => used.add(u.id));
    return { ...g, users };
  }).filter((g) => g.users.length);
  const other = q.data.users.filter((u) => !used.has(u.id));
  if (other.length) groups.push({ title: 'Other', keys: [], users: other });

  return (
    <div className="space-y-3">
      <ErrorBox error={error} />
      {groups.map((g) => (
        <div key={g.title}>
          <div className="pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{tr(g.title)}</div>
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {g.users.map((u) => {
              const key = u.roleKeys.find((k) => HINTS[k]);
              const current = u.id === currentUserId;
              return (
                <button key={u.id} type="button" disabled={!!busy || current} onClick={() => pick(u)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-brand-50 disabled:cursor-default disabled:opacity-60"
                  aria-label={tf('Sign in as {who}', { who: `${u.roles.map(tr).join(', ') || u.name}${dupRole(u) ? ` (${u.name})` : ''}` })}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900">{u.roles.map(tr).join(', ') || u.name}{dupRole(u) && <span className="font-normal text-slate-600"> · {u.name}</span>}{current && <span className="ml-2 text-xs font-normal text-slate-500">({tr('current')})</span>}</div>
                    <div className="truncate text-xs text-slate-500">{key ? tr(HINTS[key]) : u.email}</div>
                  </div>
                  {busy === u.id ? <Spinner /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
