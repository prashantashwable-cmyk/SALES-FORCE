export function now() {
  return new Date();
}

export function addHours(d: Date, h: number) {
  return new Date(d.getTime() + h * 3600_000);
}

export function addDays(d: Date, days: number) {
  return new Date(d.getTime() + days * 86400_000);
}

/** YYYY-MM-DD in Asia/Kolkata (business dates). */
export function isoDate(d: Date = new Date(), timeZone = 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function addDaysIso(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDaysIso(a: string, b: string) {
  return Math.round((new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) / 86400_000);
}

/** Pick only defined keys (for partial updates). */
export function defined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Shallow diff for audit logs. */
export function diff(before: Record<string, any> | null | undefined, after: Record<string, any>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (k === 'updatedAt' || k === 'version') continue;
    const bv = before?.[k];
    const av = after[k];
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      b[k] = bv ?? null;
      a[k] = av ?? null;
    }
  }
  return { before: b, after: a, changed: Object.keys(a) };
}

export function normalizePhone(p: string | null | undefined) {
  if (!p) return '';
  const digits = p.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function render(template: string, vars: Record<string, unknown>) {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => {
    const v = k.split('.').reduce<any>((o, p) => (o == null ? undefined : o[p]), vars);
    return v === undefined || v === null ? '' : String(v);
  });
}
