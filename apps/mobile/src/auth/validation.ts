import { t } from '../i18n';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(email: string): string | null {
  if (!email.trim()) return t().common.required;
  return EMAIL_RE.test(email.trim()) ? null : t().auth.invalidEmail;
}

export function validatePassword(password: string): string | null {
  if (!password) return t().common.required;
  return password.length >= 8 ? null : t().auth.passwordRule;
}

/** Traduit les messages d'erreur Supabase Auth les plus courants. */
export function authErrorMessage(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'E-mail ou mot de passe incorrect.';
  if (m.includes('banned')) return 'Ce compte est désactivé. Contactez votre responsable.';
  if (m.includes('email not confirmed')) return 'Adresse e-mail non confirmée : ouvrez le lien reçu par e-mail.';
  if (m.includes('already registered') || m.includes('already been registered'))
    return 'Un compte existe déjà avec cette adresse.';
  if (m.includes('rate limit') || m.includes('too many'))
    return 'Trop de tentatives. Patientez quelques minutes puis réessayez.';
  if (m.includes('network') || m.includes('fetch')) return 'Connexion Internet indisponible.';
  if (m.includes('password')) return 'Mot de passe refusé : utilisez au moins 8 caractères.';
  return message;
}
