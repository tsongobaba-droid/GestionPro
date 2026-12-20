/**
 * Identifiant de connexion : adresse e-mail OU numéro de téléphone.
 * Beaucoup d'acheteurs de terrain n'ont pas d'e-mail : leur compte utilise un
 * identifiant technique « <téléphone>@tel.cacaoprofit.invalid » (le domaine
 * réservé « .invalid » garantit qu'aucun e-mail ne peut y être envoyé).
 * Doit rester identique à supabase/functions/manage-users/index.ts.
 */
export const PHONE_LOGIN_DOMAIN = 'tel.cacaoprofit.invalid';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Normalise un numéro en format international sans « + » (RDC par défaut : 0812… → 243812…). */
export function normalizePhone(input: string): string | null {
  const raw = input.trim();
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) d = d.slice(2);
  else if (!raw.startsWith('+') && d.startsWith('0')) d = '243' + d.slice(1);
  else if (!raw.startsWith('+') && d.length === 9) d = '243' + d;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

/** Convertit ce que l'utilisateur saisit (e-mail ou téléphone) en identifiant de connexion. */
export function loginEmailFromIdentifier(identifier: string): string | null {
  const s = identifier.trim().toLowerCase();
  if (s.includes('@')) return EMAIL_RE.test(s) ? s : null;
  const phone = normalizePhone(s);
  return phone ? `${phone}@${PHONE_LOGIN_DOMAIN}` : null;
}

/** Vrai si le compte n'a pas d'e-mail réel (connexion par téléphone). */
export function isPhoneLogin(loginEmail: string | null | undefined): boolean {
  return !!loginEmail && loginEmail.toLowerCase().endsWith(`@${PHONE_LOGIN_DOMAIN}`);
}

/** Identifiant affichable : « +243812345678 » ou l'adresse e-mail. */
export function displayIdentifier(loginEmail: string | null | undefined): string {
  if (!loginEmail) return '';
  return isPhoneLogin(loginEmail) ? `+${loginEmail.split('@')[0]}` : loginEmail;
}
