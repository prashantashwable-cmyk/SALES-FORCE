import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Bell, LogOut, Menu, Search, Users, X } from 'lucide-react';
import { DemoRolePicker } from './Demo';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { NAV } from '../lib/nav';
import { cx, Modal, StatusBadge } from './ui';
import { LanguageSwitch, tr } from '../i18n';

export function Logo({ light }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <rect width="32" height="32" rx="7" fill={light ? '#fff' : '#0f766e'} />
        <path d="M11 7v18M21 7v18" stroke={light ? '#0f766e' : '#fff'} strokeWidth="2.4" strokeLinecap="round" />
        <path d="M16 11l-3 3h6zM16 21l3-3h-6z" fill={light ? '#0f766e' : '#fff'} />
      </svg>
      <div className="leading-tight">
        <div className={cx('text-sm font-bold tracking-wide', light ? 'text-white' : 'text-slate-900')}>AIEC</div>
        <div className={cx('text-[10px] uppercase tracking-wider', light ? 'text-brand-100' : 'text-slate-500')}>Business OS</div>
      </div>
    </div>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const res = useQuery({
    queryKey: ['search', q],
    queryFn: () => api.get<{ results: { object: string; objectLabel: string; id: string; title: string; status?: string }[] }>('/api/search', { q }),
    enabled: q.trim().length >= 2,
  });
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={ref} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" aria-hidden />
      <input className="input pl-8" placeholder={tr('Search leads, accounts, projects, partners…')} aria-label={tr('Global search')} value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} />
      {open && q.trim().length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-96 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {res.isLoading && <div className="p-3 text-sm text-slate-500">{tr('Searching…')}</div>}
          {res.data && !res.data.results.length && <div className="p-3 text-sm text-slate-500">{tr('No records you can access match')} “{q}”.</div>}
          {res.data?.results.map((r) => (
            <button key={r.object + r.id} type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
              onClick={() => { setOpen(false); setQ(''); nav(`/r/${r.object}/${r.id}`); }}>
              <span className="min-w-0"><span className="block truncate font-medium">{r.title}</span><span className="text-xs text-slate-500">{tr(r.objectLabel)}</span></span>
              {r.status && <StatusBadge machine={r.object} value={r.status} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Shell() {
  const { me, can, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setMobileOpen(false), [loc.pathname]);
  const notif = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<{ rows: any[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 });
  if (!me) return null;
  const sections = NAV.map((s) => ({ ...s, items: s.items.filter((i) => (!i.kinds || i.kinds.includes(me.user.kind)) && (!i.perms || can(...i.perms))) })).filter((s) => s.items.length);
  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col bg-brand-900 text-brand-50">
      <div className="flex h-14 items-center px-4"><Logo light /></div>
      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {sections.map((s) => (
          <div key={s.title} className="mt-3">
            <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-brand-100/70">{tr(s.title)}</div>
            {s.items.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.to === '/'}
                className={({ isActive }) => cx('flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', isActive ? 'bg-white/15 font-medium text-white' : 'text-brand-50/85 hover:bg-white/10')}>
                <i.icon className="h-4 w-4 shrink-0" aria-hidden />{tr(i.label)}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-60 shrink-0 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-3 sm:px-4">
          <button type="button" className="rounded p-1.5 hover:bg-slate-100 lg:hidden" aria-label={tr('Open menu')} onClick={() => setMobileOpen((o) => !o)}>
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-2">
            {me.demoMode && (
              <button type="button" onClick={() => setSwitchOpen(true)} className="flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100" aria-label={tr('Switch demo role')} title={tr('Switch demo role')}>
                <Users className="h-4 w-4" aria-hidden /><span className="hidden sm:inline">{tr('Switch role')}</span>
              </button>
            )}
            <LanguageSwitch className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50" />
            <Link to="/notifications" className="relative rounded p-1.5 hover:bg-slate-100" aria-label={`${tr('Notifications')}${notif.data?.unread ? `, ${notif.data.unread} ${tr('unread')}` : ''}`}>
              <Bell className="h-5 w-5 text-slate-600" />
              {!!notif.data?.unread && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{notif.data.unread > 99 ? '99+' : notif.data.unread}</span>}
            </Link>
            <Link to="/profile" className="hidden text-right leading-tight sm:block">
              <div className="text-sm font-medium text-slate-800">{me.user.name}</div>
              <div className="text-xs text-slate-500">{me.user.partnerName ?? me.user.roleLabels.map(tr).join(', ')}</div>
            </Link>
            <button type="button" onClick={logout} className="rounded p-1.5 text-slate-600 hover:bg-slate-100" aria-label={tr('Sign out')} title={tr('Sign out')}><LogOut className="h-5 w-5" /></button>
          </div>
        </header>
        <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-5">
          {me.dataMode === 'sample' && (
            <div role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              {tr('Sample data — this organisation contains demonstration records only. Nothing here is live business information.')}
              {me.demoMode && <> {tr('You are viewing as')} <strong>{me.user.partnerName ? `${me.user.roleLabels.map(tr).join(', ')} · ${me.user.partnerName}` : me.user.roleLabels.map(tr).join(', ')}</strong> ({me.user.name}). <button type="button" className="underline" onClick={() => setSwitchOpen(true)}>{tr('Switch role')}</button></>}
            </div>
          )}
          <Modal title={tr('Switch demo role')} open={switchOpen} onClose={() => setSwitchOpen(false)}>
            <DemoRolePicker currentUserId={me.user.id} onDone={() => setSwitchOpen(false)} />
          </Modal>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
