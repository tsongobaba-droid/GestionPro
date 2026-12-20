import { canDo } from '@cacao/core';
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
  company_status: 'pending' | 'active' | 'suspended' | 'closed';
  logo_path: string | null;
  role_id: string;
  role_code: string;
  role_name: string;
  is_owner: boolean;
  /** Permissions effectives (rôle + ajouts − retraits), calculées par le serveur. */
  permissions: string[];
  /** false : entreprise suspendue ou abonnement inactif → lecture seule. */
  writable: boolean;
  plan_code: string | null;
  subscription_status: string | null;
}

interface SessionState {
  /** true tant que la session et les entreprises n'ont pas été chargées. */
  loading: boolean;
  session: Session | null;
  memberships: Membership[];
  active: Membership | null;
  setActiveCompany: (companyId: string) => Promise<void>;
  deviceId: string | null;
  /** Mot de passe provisoire à remplacer (compte créé ou réinitialisé par un responsable). */
  mustChangePassword: boolean;
  /** Dernière erreur de chargement (ex. hors ligne). */
  error: string | null;
  /** Permission utilisable maintenant (même règle que le serveur, y compris la lecture seule). */
  can: (permission: string) => boolean;
  refreshMemberships: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);
const CACHE_KEY = (userId: string) => `memberships:${userId}`;
const ACTIVE_KEY = (userId: string) => `active_company:${userId}`;

async function kvSet(db: ReturnType<typeof useSQLiteContext>, key: string, value: string) {
  await db.runAsync(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  // Chaque état est rattaché à l'utilisateur pour lequel il a été chargé :
  // un changement de compte invalide automatiquement l'ancien état.
  const [loaded, setLoaded] = useState<{ userId: string; list: Membership[]; activeId: string | null } | null>(null);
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
      // Hors ligne : on garde la dernière liste connue (permissions comprises) ;
      // le serveur revérifiera tout à la synchronisation.
      setError(err.message);
      const cached = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [CACHE_KEY(userId)]);
      if (cached) list = JSON.parse(cached.value) as Membership[];
    } else {
      setError(null);
      list = (data ?? []) as Membership[];
      await kvSet(db, CACHE_KEY(userId), JSON.stringify(list));
    }
    const saved = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [ACTIVE_KEY(userId)]);
    setLoaded({ userId, list, activeId: saved?.value ?? null });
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

  const current = loaded && loaded.userId === userId ? loaded : null;
  const memberships = useMemo(() => current?.list ?? [], [current]);
  const membershipsLoaded = !userId || current !== null;
  const deviceId = device && device.userId === userId ? device.id : null;
  const active = useMemo(
    () => memberships.find((m) => m.company_id === current?.activeId) ?? memberships[0] ?? null,
    [memberships, current],
  );

  const setActiveCompany = useCallback(
    async (companyId: string) => {
      if (!userId) return;
      await kvSet(db, ACTIVE_KEY(userId), companyId);
      setLoaded((l) => (l && l.userId === userId ? { ...l, activeId: companyId } : l));
    },
    [db, userId],
  );

  // Déclare l'appareil et enregistre la connexion (sans effet si hors ligne).
  const activeId = active?.company_id ?? null;
  useEffect(() => {
    if (!userId || !deviceId || !activeId) return;
    void supabase.from('user_devices').upsert({
      id: deviceId,
      user_id: userId,
      company_id: activeId,
      platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
      last_seen_at: new Date().toISOString(),
    });
    void supabase.rpc('record_login', { p_company: activeId, p_device: deviceId });
  }, [userId, deviceId, activeId]);

  const mustChangePassword = session?.user.user_metadata?.must_change_password === true;

  const value = useMemo<SessionState>(
    () => ({
      loading: !sessionLoaded || !membershipsLoaded,
      session,
      memberships,
      active,
      setActiveCompany,
      deviceId,
      mustChangePassword,
      error,
      can: (p: string) => (active ? canDo(active.permissions, active.writable, p) : false),
      refreshMemberships,
    }),
    [sessionLoaded, membershipsLoaded, session, memberships, active, setActiveCompany, deviceId,
      mustChangePassword, error, refreshMemberships],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession doit être utilisé dans <SessionProvider>.');
  return ctx;
}

/** Variante pour les écrans de l'espace entreprise (l'entreprise active existe toujours). */
export function useActiveCompany() {
  const s = useSession();
  if (!s.active) throw new Error('Aucune entreprise active.');
  return { ...s, active: s.active, companyId: s.active.company_id, userId: s.session?.user.id ?? '' };
}
