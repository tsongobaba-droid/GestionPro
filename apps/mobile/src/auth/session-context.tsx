import { canDo, DEFAULT_DEVICE_POLICY, offlineExpired, SECURITY_REFUSAL_LABELS, securityRefusal, type DevicePolicy } from '@cacao/core';
import type { Session } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { useSQLiteContext } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { getDeviceId } from '../db/device';
import { supabase } from '../lib/supabase';
import { KEYS, kvGet, kvPut, readPolicy, wipeLocalData } from '../security/local';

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
  /** Le compte a une double vérification et le code n'a pas encore été donné dans cette session. */
  mfaPending: boolean;
  /** L'entreprise exige la double vérification pour ce rôle (à activer dans Gestion → Sécurité). */
  mfaMissing: boolean;
  /** Règles de l'entreprise pour ce téléphone : verrouillage, durée hors connexion. */
  policy: DevicePolicy;
  /** Trop longtemps sans Internet : contact avec le serveur demandé (les saisies en attente sont gardées). */
  offlineBlocked: boolean;
  /** Déconnexion volontaire, journalisée. */
  signOut: () => Promise<void>;
}
const nowDate = () => new Date();
interface Registered { revoked: boolean; policy?: DevicePolicy; mfa_missing?: boolean }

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
  const [mfa, setMfa] = useState<{ token: string; pending: boolean } | null>(null);
  const [rules, setRules] = useState<{ companyId: string; policy: DevicePolicy; mfaMissing: boolean } | null>(null);
  const [offlineBlocked, setOfflineBlocked] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionLoaded(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;

  // Double vérification : calculée à partir de la session (fonctionne sans Internet).
  const token = session?.access_token ?? null;
  useEffect(() => {
    if (!token) return;
    let alive = true;
    void supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => {
      if (alive) setMfa({ token, pending: data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2' });
    });
    return () => {
      alive = false;
    };
  }, [token]);

  // Appareil ou session révoqués par un responsable : copies locales effacées, retour à la connexion.
  const closeRevoked = useCallback(async () => {
    await wipeLocalData(db);
    await kvPut(db, KEYS.notice, SECURITY_REFUSAL_LABELS.revoked);
    await supabase.auth.signOut({ scope: 'local' });
  }, [db]);

  const refreshMemberships = useCallback(async () => {
    if (!userId) return;
    const { data, error: err } = await supabase.rpc('my_companies');
    let list: Membership[] = [];
    if (err) {
      // Hors ligne : on garde la dernière liste connue (permissions comprises) ;
      // le serveur revérifiera tout à la synchronisation.
      const refusal = securityRefusal(err.message);
      if (refusal === 'revoked') return closeRevoked();
      if (refusal === 'mfa') {
        // Double vérification activée sur un autre appareil : la session est relue, l'écran du code s'affiche.
        await supabase.auth.refreshSession();
      }
      setError(err.message);
      const cached = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [CACHE_KEY(userId)]);
      if (cached) list = JSON.parse(cached.value) as Membership[];
    } else {
      setError(null);
      list = (data ?? []) as Membership[];
      await kvPut(db, KEYS.online(userId), nowDate().toISOString());
      await kvSet(db, CACHE_KEY(userId), JSON.stringify(list));
    }
    const saved = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [ACTIVE_KEY(userId)]);
    const company = list.find((m) => m.company_id === saved?.value) ?? list[0];
    if (company) {
      const p = await readPolicy(db, company.company_id);
      setRules((r) => (r?.companyId === company.company_id ? r : { companyId: company.company_id, policy: p, mfaMissing: false }));
      setOfflineBlocked(offlineExpired(await kvGet<string | null>(db, KEYS.online(userId), null), nowDate(), p.offline_max_days));
    }
    setLoaded({ userId, list, activeId: saved?.value ?? null });
  }, [db, userId, closeRevoked]);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    getDeviceId(db, userId).then((id) => {
      if (alive) setDevice({ userId, id });
    });
    // Téléphone partagé : les copies locales de la personne précédente sont effacées avant tout affichage.
    // Chargement asynchrone ensuite (réseau puis cache local en cas d'échec).
    void (async () => {
      const previous = await kvGet<string | null>(db, KEYS.lastUser, null);
      if (previous && previous !== userId) await wipeLocalData(db);
      if (previous !== userId) await kvPut(db, KEYS.lastUser, userId);
      if (alive) await refreshMemberships();
    })();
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
    let alive = true;
    void supabase.rpc('device_register', {
      p_company: activeId, p_device: deviceId, p_platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
      p_version: Constants.expoConfig?.version ?? null, p_label: [Device.brand, Device.modelName].filter(Boolean).join(' ') || null,
    }).then(async ({ data: reg }) => {
      const r = reg as Registered | null;
      if (!r) return; // hors ligne : les dernières règles connues restent en vigueur
      if (r.revoked) return closeRevoked();
      const p = { ...DEFAULT_DEVICE_POLICY, ...r.policy };
      await kvPut(db, KEYS.policy(activeId), p);
      if (alive) setRules({ companyId: activeId, policy: p, mfaMissing: !!r.mfa_missing });
    });
    return () => {
      alive = false;
    };
  }, [db, userId, deviceId, activeId, token, closeRevoked]);

  const signOut = useCallback(async () => {
    if (activeId) await supabase.rpc('record_logout', { p_company: activeId, p_device: deviceId });
    await supabase.auth.signOut({ scope: 'local' });
  }, [activeId, deviceId]);

  const mustChangePassword = session?.user.user_metadata?.must_change_password === true;

  const value = useMemo<SessionState>(
    () => ({
      loading: !sessionLoaded || (!mfa?.pending && !membershipsLoaded) || (!!token && mfa === null),
      session,
      memberships,
      active,
      setActiveCompany,
      deviceId,
      mustChangePassword,
      error,
      can: (p: string) => (active ? canDo(active.permissions, active.writable, p) : false),
      refreshMemberships,
      mfaPending: !!token && !!mfa?.pending,
      mfaMissing: rules?.companyId === activeId && !!rules?.mfaMissing,
      policy: rules && rules.companyId === activeId ? rules.policy : DEFAULT_DEVICE_POLICY,
      offlineBlocked,
      signOut,
    }),
    [sessionLoaded, membershipsLoaded, session, memberships, active, setActiveCompany, deviceId,
      mustChangePassword, error, refreshMemberships, token, mfa, rules, activeId, offlineBlocked, signOut],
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
