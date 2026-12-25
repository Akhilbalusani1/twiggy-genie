import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProfileInput, UserView } from '@twiggy/shared';
import { ApiError, api, errorText } from '../services/api';

interface Session {
  user: UserView | null; status: 'loading' | 'ready' | 'error'; error: string; retry(): void;
  login(email: string, password: string): Promise<void>; signup(email: string, password: string, p: ProfileInput): Promise<void>;
  logout(): Promise<void>; saveProfile(p: ProfileInput): Promise<void>;
}
const Ctx = createContext<Session | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserView | null>(null);
  const [status, setStatus] = useState<Session['status']>('loading');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api.me().then((r) => { if (live) { setUser(r.user); setStatus('ready'); } }, (e) => {
      if (!live) return;
      if (e instanceof ApiError && e.status === 401) setStatus('ready'); else { setError(errorText(e)); setStatus('error'); }
    });
    return () => { live = false; };
  }, [attempt]);
  const retry = useCallback(() => { setStatus('loading'); setAttempt((n) => n + 1); }, []);
  const value = useMemo<Session>(() => ({
    user, status, error, retry,
    login: async (e, p) => setUser((await api.login(e, p)).user),
    signup: async (e, p, profile) => setUser((await api.signup(e, p, profile)).user),
    logout: async () => { await api.logout(); setUser(null); },
    saveProfile: async (p) => setUser((await api.saveProfile(p)).user),
  }), [user, status, error, retry]);
  return <Ctx value={value}>{children}</Ctx>;
}
