import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, setUnauthorizedHandler } from './api';

export interface Me {
  user: {
    id: string; name: string; email: string; kind: 'internal' | 'partner' | 'customer'; roles: string[]; roleLabels: string[];
    partnerIds: string[]; partnerRole: 'admin' | 'technician' | null; partnerName: string | null; accountIds: string[];
  };
  permissions: string[];
  organization: string;
  dataMode: 'live' | 'sample';
  /** Server allows one-tap role switching (DEMO_MODE on and this is a sample organisation). */
  demoMode?: boolean;
  /** Hours after which the server reloads the sample data automatically (0 = never). */
  demoResetHours?: number;
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  /** UI convenience only: the server re-checks every permission on every request. */
  can: (...perms: string[]) => boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try { return await api.get<Me>('/api/auth/me'); } catch (e) { if (e instanceof ApiError && e.status === 401) return null; throw e; }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  useEffect(() => {
    setUnauthorizedHandler(() => { qc.setQueryData(['me'], null); });
  }, [qc]);
  const me = q.data ?? null;
  const perms = new Set(me?.permissions ?? []);
  const value: AuthCtx = {
    me,
    loading: q.isLoading,
    can: (...p) => p.some((x) => perms.has(x)),
    refresh: () => q.refetch(),
    logout: async () => {
      try { await api.post('/api/auth/logout'); } finally {
        // Order matters: qc.clear() would detach this provider's 'me' observer, so the
        // sign-out would never reach the UI. Mark signed-out first, then drop cached data.
        qc.setQueryData(['me'], null);
        qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      }
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}
