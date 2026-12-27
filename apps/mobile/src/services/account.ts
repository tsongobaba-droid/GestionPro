import { ApiError, friendlyError } from '../lib/api';
import { supabase } from '../lib/supabase';
import { avatarUrl } from './files';
import { read } from './read';

/** Compte de la personne : connexion, mot de passe, double vérification et profil. */
export interface Profile {
  full_name: string | null;
  phone: string | null;
  locale: string;
  avatar_path: string | null;
  url: string | null;
}
export interface MfaFactor {
  id: string;
  verified: boolean;
}
export interface MfaEnrollment {
  id: string;
  secret: string;
  uri: string;
}

const BAD_CODE = 'Code incorrect ou expiré. Attendez le code suivant puis réessayez.';

/** Message d'erreur brut du service de connexion, ou null : l'écran le traduit avec `authErrorMessage`. */
export async function signIn(email: string, password: string): Promise<string | null> {
  return (await supabase.auth.signInWithPassword({ email, password })).error?.message ?? null;
}
export async function reportFailedLogin(login: string | null): Promise<void> {
  await supabase.rpc('login_failed', { p_login: login });
}
export async function signUp(email: string, password: string, fullName: string): Promise<{ error: string | null; signedIn: boolean }> {
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName } } });
  return { error: error?.message ?? null, signedIn: !!data.session };
}
/** Accord donné à l'inscription, enregistré avec la version des textes. */
export async function acceptLegal(version: string): Promise<void> {
  for (const doc of ['privacy', 'terms']) await supabase.rpc('legal_accept', { p_document: doc, p_version: version });
}
export async function sendPasswordReset(email: string): Promise<string | null> {
  return (await supabase.auth.resetPasswordForEmail(email)).error?.message ?? null;
}
export async function setPassword(password: string, options: { firstLogin?: boolean } = {}): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password, ...(options.firstLogin ? { data: { must_change_password: false } } : {}) });
  if (error)
    throw new ApiError(/same|different from the old/i.test(error.message) ? 'Choisissez un mot de passe différent de l’ancien.' : friendlyError(error.message));
}
export async function signOutHere(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' });
}

export async function loadProfile(userId: string): Promise<Profile> {
  const p = await read<Omit<Profile, 'url'>>(supabase.from('profiles').select('full_name, phone, locale, avatar_path').eq('id', userId).single());
  return { ...p, url: await avatarUrl(p.avatar_path) };
}
export async function renameAccount(fullName: string): Promise<void> {
  await supabase.auth.updateUser({ data: { full_name: fullName } });
}

export async function listFactors(): Promise<MfaFactor[]> {
  const { all } = await read<{ all: { id: string; status: string }[] }>(supabase.auth.mfa.listFactors());
  return all.map((f) => ({ id: f.id, verified: f.status === 'verified' }));
}
/** Une activation commencée puis abandonnée est nettoyée avant d'en commencer une autre. */
export async function startMfa(known: MfaFactor[]): Promise<MfaEnrollment> {
  for (const f of known) if (!f.verified) await supabase.auth.mfa.unenroll({ factorId: f.id });
  const data = await read<{ id: string; totp: { secret: string; uri: string } }>(
    supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Téléphone', issuer: 'CACAO PROFIT' }),
  );
  return { id: data.id, secret: data.totp.secret, uri: data.totp.uri };
}
export async function verifyMfa(factorId: string, code: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw new ApiError(BAD_CODE);
}
/** Code demandé après le mot de passe, sur le premier appareil vérifié. */
export async function verifyLoginCode(code: string): Promise<void> {
  const f = await supabase.auth.mfa.listFactors();
  const factor = f.data?.totp[0];
  if (f.error || !factor) throw new ApiError('Connexion Internet indisponible : réessayez une fois connecté.');
  await verifyMfa(factor.id, code);
}
export async function removeMfa(factorId: string): Promise<void> {
  await read(supabase.auth.mfa.unenroll({ factorId }));
  await supabase.auth.refreshSession();
}
