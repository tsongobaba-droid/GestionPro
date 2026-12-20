/**
 * CACAO PROFIT — Fonction serveur « manage-users » (Supabase Edge Function).
 * Actions réservées aux responsables, revérifiées côté base de données :
 *  - create_user    : crée le compte d'un employé (e-mail OU numéro de téléphone) et l'ajoute à l'entreprise ;
 *  - reset_password : réinitialise l'accès d'un employé (mot de passe provisoire).
 * La clé secrète (service role) n'existe que sur le serveur, jamais dans l'application.
 * Déploiement : supabase functions deploy manage-users --use-api --no-verify-jwt
 * (le jeton de l'appelant est vérifié ci-dessous).
 */
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-device-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Identifiant technique des comptes sans e-mail : domaine réservé « .invalid » (aucun e-mail ne peut y partir).
// Doit rester identique à packages/core/src/identity/login.ts.
const PHONE_DOMAIN = 'tel.cacaoprofit.invalid';

function normalizePhone(input: string): string | null {
  const raw = input.trim();
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('00')) d = d.slice(2);
  else if (!raw.startsWith('+') && d.startsWith('0')) d = '243' + d.slice(1); // numéro national (RDC)
  else if (!raw.startsWith('+') && d.length === 9) d = '243' + d;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

function loginEmailFromIdentifier(identifier: string): string | null {
  const s = identifier.trim().toLowerCase();
  if (s.includes('@')) return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : null;
  const phone = normalizePhone(s);
  return phone ? `${phone}@${PHONE_DOMAIN}` : null;
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const url = Deno.env.get('SUPABASE_URL') ?? '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée.' });

  // 1. Identité de l'appelant (jeton de session de l'application).
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who.user) return reply(401, { error: 'Session invalide : reconnectez-vous.' });
  const actor = who.user.id;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Requête invalide.' });
  }
  const companyId = String(body.company_id ?? '');
  const password = String(body.password ?? '');
  if (password.length < 8) return reply(400, { error: 'Le mot de passe provisoire doit contenir au moins 8 caractères.' });

  // 2. Actions
  if (body.action === 'create_user') {
    const loginEmail = loginEmailFromIdentifier(String(body.identifier ?? ''));
    if (!loginEmail) return reply(400, { error: 'Saisissez une adresse e-mail ou un numéro de téléphone valide.' });
    const fullName = String(body.full_name ?? '').trim();
    if (fullName.length < 2) return reply(400, { error: 'Le nom complet est obligatoire.' });
    const phone = String(body.phone ?? '').trim() || (loginEmail.endsWith(PHONE_DOMAIN) ? `+${loginEmail.split('@')[0]}` : '');

    // Contrôle préalable (évite de créer un compte inutile) ; la base revérifie ensuite tout.
    const { data: can, error: canErr } = await admin.rpc('svc_can_create_member', {
      p_actor: actor, p_company: companyId, p_role: String(body.role_id ?? ''),
    });
    if (canErr) return reply(403, { error: canErr.message });
    if (can !== true) return reply(403, { error: 'Action non autorisée.' });

    const created = await admin.auth.admin.createUser({
      email: loginEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, phone, must_change_password: true },
    });
    if (created.error || !created.data.user) {
      const msg = created.error?.message ?? '';
      if (/already|registered|exists/i.test(msg)) {
        return reply(409, { error: 'Un compte existe déjà avec cet identifiant : utilisez « Inviter » à la place.' });
      }
      return reply(400, { error: `Création du compte impossible : ${msg}` });
    }
    const userId = created.data.user.id;
    const { error: addErr } = await admin.rpc('svc_add_member', {
      p_actor: actor, p_company: companyId, p_user: userId, p_role: String(body.role_id ?? ''),
      p_job_title: String(body.job_title ?? ''), p_full_name: fullName, p_phone: phone,
    });
    if (addErr) {
      await admin.auth.admin.deleteUser(userId); // annulation : aucun compte orphelin
      return reply(403, { error: addErr.message });
    }
    return reply(200, { ok: true, user_id: userId, login: loginEmail.endsWith(PHONE_DOMAIN) ? phone : loginEmail });
  }

  if (body.action === 'reset_password') {
    const userId = String(body.user_id ?? '');
    const { error: checkErr } = await admin.rpc('svc_assert_can_reset', {
      p_actor: actor, p_company: companyId, p_user: userId,
    });
    if (checkErr) return reply(403, { error: checkErr.message });
    const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
    if (getErr || !target.user) return reply(404, { error: 'Utilisateur introuvable.' });
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, {
      password,
      user_metadata: { ...(target.user.user_metadata ?? {}), must_change_password: true },
    });
    if (updErr) return reply(400, { error: `Réinitialisation impossible : ${updErr.message}` });
    await admin.rpc('svc_record_reset', { p_actor: actor, p_company: companyId, p_user: userId });
    return reply(200, { ok: true });
  }

  return reply(400, { error: 'Action inconnue.' });
});
