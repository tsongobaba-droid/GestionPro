import type { Session } from '@supabase/supabase-js';
import { useSQLiteContext } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { getDeviceId } from '../db/device';
import { supabase } from '../lib/supabase';

export type CompanyType = 'individuel' | 'professionnel' | 'entreprise';

export interface Membership {
  company_id: string;
  company_name: string;
  company_type: CompanyType;
  default_currency: 'CDF' | 'USD';
  role_code: string;
  role_name: string;
  permissions: string[];
}

interface SessionState {
  /** true tant que la session et les entreprises n'ont pas été chargées. */
  loading: boolean;
  session: Session | null;
  memberships: Membership[];
  active: Membership | null;
  deviceId: string | null;
  /** Dernière erreur de chargement (ex. hors ligne). */
  error: string | null;
  can: (permission: string) => boolean;
  refreshMemberships: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);
const CACHE_KEY = (userId: string) => `memberships:${userId}`;

export function SessionProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  // Chaque état est rattaché à l'utilisateur pour lequel il a été chargé :
  // un changement de compte invalide automatiquement l'ancien état.
  const [loaded, setLoaded] = useState<{ userId: string; list: Membership[] } | null>(null);
  const [device, setDevice] = useState<{ userId: string; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoaded(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;

  const refreshMemberships = useCallback(async () => {
    if (!userId) return;
    const { data, error: err } = await supabase.rpc('my_companies');
    let list: Membership[] = [];
    if (err) {
      // Hors ligne : on garde la dernière liste connue (cache local).
      setError(err.message);
      const cached = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [CACHE_KEY(userId)]);
      if (cached) list = JSON.parse(cached.value) as Membership[];
    } else {
      setError(null);
      list = (data ?? []) as Membership[];
      await db.runAsync(
        'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [CACHE_KEY(userId), JSON.stringify(list)],
      );
    }
    setLoaded({ userId, list });
  }, [db, userId]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    getDeviceId(db, userId).then((id) => {
      if (alive) setDevice({ userId, id });
    });
    // Chargement asynchrone (réseau puis cache local en cas d'échec).
    void Promise.resolve().then(refreshMemberships);
    return () => {
      alive = false;
    };
  }, [db, userId, refreshMemberships]);

  const memberships = useMemo(
    () => (loaded && loaded.userId === userId ? loaded.list : []),
    [loaded, userId],
  );
  const membershipsLoaded = !userId || loaded?.userId === userId;
  const deviceId = device && device.userId === userId ? device.id : null;
  const active = memberships[0] ?? null;

  // Déclare l'appareil (suivi et révocation en cas de perte). Sans effet si hors ligne.
  useEffect(() => {
    if (!userId || !deviceId || !active) return;
    void supabase.from('user_devices').upsert({
      id: deviceId,
      user_id: userId,
      company_id: active.company_id,
      platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
      last_seen_at: new Date().toISOString(),
    });
  }, [userId, deviceId, active]);

  const value = useMemo<SessionState>(
    () => ({
      loading: !sessionLoaded || !membershipsLoaded,
      session,
      memberships,
      active,
      deviceId,
      error,
      can: (p: string) => active?.permissions.includes(p) ?? false,
      refreshMemberships,
    }),
    [sessionLoaded, membershipsLoaded, session, memberships, active, deviceId, error, refreshMemberships],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession doit être utilisé dans <SessionProvider>.');
  return ctx;
}
