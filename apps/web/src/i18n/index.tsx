import { createContext, Fragment, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { MR1 } from './mr-1';
import { MR2 } from './mr-2';
import { MR3 } from './mr-3';

/**
 * Lightweight UI translation. English strings are the keys; anything without a Marathi entry
 * stays in English, so a missing translation never hides information. Record data (names,
 * addresses, notes) is never translated, and amounts and dates keep the Indian English format.
 */
export type Lang = 'en' | 'mr';
const KEY = 'aiec.lang';
const MR: Record<string, string> = { ...MR1, ...MR2, ...MR3 };

let current: Lang = (() => {
  try { return localStorage.getItem(KEY) === 'mr' ? 'mr' : 'en'; } catch { return 'en'; }
})();

export const getLang = () => current;

/** Translate one UI string (surrounding whitespace is kept). */
export function tr(s: string | null | undefined): string {
  if (!s || current === 'en') return s ?? '';
  const hit = MR[s];
  if (hit) return hit;
  const trimmed = s.trim();
  if (trimmed !== s && MR[trimmed]) return s.replace(trimmed, MR[trimmed]);
  return s;
}

/** Translate a node when it is plain text (or an array containing plain text); other nodes pass through. */
export function trNode(n: ReactNode): ReactNode {
  if (current === 'en') return n;
  if (typeof n === 'string') return tr(n);
  if (Array.isArray(n)) return n.map((c, i) => (typeof c === 'string' ? <Fragment key={i}>{tr(c)}</Fragment> : c));
  return n;
}

/** Templated strings: tf('{n} records you can access', { n: 5 }). */
const TEMPLATES: Record<string, string> = {
  '{n} records you can access': '{n} नोंदी तुम्ही पाहू शकता',
  '{n} record you can access': '{n} नोंद तुम्ही पाहू शकता',
  'Welcome, {name}': 'स्वागत, {name}',
  'Progress: {n}%': 'प्रगती: {n}%',
  'Search {what}…': '{what} शोधा…',
  'Sign in as {who}': '{who} म्हणून लॉगिन करा',
  '{a} → {b}: {rec}': '{a} → {b}: {rec}',
  'Send {n} invitation': '{n} आमंत्रण पाठवा',
  'Send {n} invitations': '{n} आमंत्रणे पाठवा',
  '{label} is required': '{label} आवश्यक आहे',
  'Page {page} of {pages}': 'पान {page} / {pages}',
  'No {what} yet': 'अद्याप {what} नाहीत',
};
export function tf(template: string, vars: Record<string, string | number>): string {
  const t = current === 'mr' ? TEMPLATES[template] ?? template : template;
  return t.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: current, setLang: () => {} });

function applyDocumentLang(l: Lang) {
  document.documentElement.lang = l === 'mr' ? 'mr-IN' : 'en-IN';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current);
  useEffect(() => applyDocumentLang(lang), [lang]);
  const setLang = useCallback((l: Lang) => {
    current = l;
    try { localStorage.setItem(KEY, l); } catch { /* private mode: keep for this session only */ }
    setState(l);
  }, []);
  // Re-mount the tree on change so every tr() call re-runs. Server data stays in the query cache.
  return <Ctx.Provider value={{ lang, setLang }}><Fragment key={lang}>{children}</Fragment></Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);

/** Toggle button: shows the language you can switch to, written in that language. */
export function LanguageSwitch({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  const next: Lang = lang === 'mr' ? 'en' : 'mr';
  return (
    <button type="button" onClick={() => setLang(next)} lang={next === 'mr' ? 'mr' : 'en'}
      aria-label={next === 'mr' ? 'मराठीत पहा (View in Marathi)' : 'View in English (इंग्रजीत पहा)'}
      className={className ?? 'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50'}>
      <Languages className="h-4 w-4" aria-hidden /> {next === 'mr' ? 'मराठी' : 'English'}
    </button>
  );
}

/** Number of dictionary entries (used by tests). */
export const MR_SIZE = Object.keys(MR).length;
export const hasMr = (s: string) => s in MR;
