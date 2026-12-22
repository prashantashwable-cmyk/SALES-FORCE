import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Button, ErrorBox, Notice } from '../components/ui';
import { Logo } from '../components/Shell';
import { DemoRolePicker, useDemo } from '../components/Demo';
import { LanguageSwitch, tr } from '../i18n';

type Mode = 'password' | 'otp' | 'forgot';

export function LoginPage() {
  const qc = useQueryClient();
  const demo = useDemo();
  const demoOn = !!demo.data?.enabled;
  const [mode, setMode] = useState<Mode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const signedIn = async () => { await qc.invalidateQueries({ queryKey: ['me'] }); };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'password') return run(async () => { await api.post('/api/auth/login', { email, password }); await signedIn(); });
    if (mode === 'otp' && !codeSent) return run(async () => {
      const r = await api.post<{ message: string; devCode?: string; devNotice?: string }>('/api/auth/otp/request', { email });
      setCodeSent(true); setNotice(r.devCode ? `${r.message} ${r.devNotice ?? ''} Development code: ${r.devCode}` : r.message);
    });
    if (mode === 'otp') return run(async () => { await api.post('/api/auth/otp/verify', { email, code }); await signedIn(); });
    if (mode === 'forgot' && !codeSent) return run(async () => {
      const r = await api.post<{ message: string; devCode?: string }>('/api/auth/password/forgot', { email });
      setCodeSent(true); setNotice(r.devCode ? `${r.message} Development code (messaging not configured): ${r.devCode}` : r.message);
    });
    return run(async () => {
      await api.post('/api/auth/password/reset', { email, code, newPassword });
      setMode('password'); setCodeSent(false); setCode(''); setNewPassword(''); setNotice('Password changed. Sign in with your new password.');
    });
  };
  const switchMode = (m: Mode) => { setMode(m); setCodeSent(false); setNotice(null); setError(null); setCode(''); };

  return (
    <div className="flex min-h-screen">
      <div className="hidden w-[44%] flex-col justify-between bg-brand-900 p-10 text-brand-50 lg:flex">
        <Logo light />
        <div>
          <h1 className="text-3xl font-semibold leading-tight text-white">{tr('All India Elevators Company')}</h1>
          <p className="mt-3 max-w-md text-brand-100">{tr('Leads, surveys, quotations, licensed partners, installation, quality, payments, commission and maintenance — one accountable workflow.')}</p>
          <ol className="mt-8 space-y-2 text-sm text-brand-100/90">
            {['Lead → qualification → site survey', 'Quotation → licensed partner selection', 'Project → installation → quality approval', 'Payment → commission → maintenance'].map((s, i) => (
              <li key={s} className="flex items-center gap-3"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/15 text-xs font-semibold">{i + 1}</span>{tr(s)}</li>
            ))}
          </ol>
        </div>
        <p className="text-xs text-brand-100/70">{tr('Access is restricted to authorised AIEC staff, licensed partners and customers.')}</p>
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-6 pt-14">
        <div className="absolute right-4 top-4"><LanguageSwitch /></div>
        {demoOn && (
          <section aria-label="Demo mode" className="w-full max-w-sm space-y-3">
            <div className="lg:hidden"><Logo /></div>
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <h2 className="text-base font-semibold text-amber-900">{tr('Demo mode')}</h2>
              <p className="text-sm text-amber-900">{tr('Pick a role to explore with sample data — no password needed. Each role sees only what that role is allowed to see. Nothing here is live business information.')}</p>
            </div>
            <DemoRolePicker />
            <div className="flex items-center gap-3 pt-2 text-xs text-slate-500"><span className="h-px flex-1 bg-slate-200" />{tr('or sign in with an account')}<span className="h-px flex-1 bg-slate-200" /></div>
          </section>
        )}
        <form onSubmit={submit} className="w-full max-w-sm space-y-4" aria-label="Sign in">
          {!demoOn && <div className="lg:hidden"><Logo /></div>}
          <div>
            <h2 className="text-xl font-semibold">{tr(mode === 'forgot' ? 'Reset your password' : 'Sign in')}</h2>
            <p className="text-sm text-slate-600">{tr(mode === 'otp' ? 'We will send a one-time code to your registered contact.' : mode === 'forgot' ? 'Enter your email to receive a reset code.' : 'Use your AIEC account.')}</p>
          </div>
          {notice && <Notice>{tr(notice)}</Notice>}
          <ErrorBox error={error} />
          <div>
            <label className="label" htmlFor="email">{tr('Email')}</label>
            <input id="email" type="email" autoComplete="username" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} disabled={codeSent && mode !== 'password'} />
          </div>
          {mode === 'password' && (
            <div>
              <label className="label" htmlFor="password">{tr('Password')}</label>
              <input id="password" type="password" autoComplete="current-password" required className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          {mode !== 'password' && codeSent && (
            <div>
              <label className="label" htmlFor="code">{tr('6-digit code')}</label>
              <input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required className="input tracking-widest" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          )}
          {mode === 'forgot' && codeSent && (
            <div>
              <label className="label" htmlFor="newpw">{tr('New password')}</label>
              <input id="newpw" type="password" autoComplete="new-password" minLength={10} required className="input" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
              <p className="mt-1 text-xs text-slate-500">{tr('At least 10 characters, mixing letters and numbers.')}</p>
            </div>
          )}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            {tr(mode === 'password' ? 'Sign in' : !codeSent ? 'Send code' : mode === 'otp' ? 'Verify and sign in' : 'Set new password')}
          </Button>
          <div className="flex justify-between text-sm">
            {mode !== 'password' ? <Button variant="link" onClick={() => switchMode('password')}>{tr('Sign in with password')}</Button> : <Button variant="link" onClick={() => switchMode('otp')}>{tr('Sign in with a one-time code')}</Button>}
            {mode !== 'forgot' && <Button variant="link" onClick={() => switchMode('forgot')}>{tr('Forgot password?')}</Button>}
          </div>
        </form>
      </div>
    </div>
  );
}
