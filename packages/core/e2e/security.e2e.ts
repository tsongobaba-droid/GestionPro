/**
 * Prompt 14 de bout en bout, contre le VRAI projet Supabase : vraies sessions, vraie double vérification,
 * vrai refus des visiteurs et des fichiers privés. Tout est supprimé à la fin.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId, securityRefusal } from '../src';

const url = process.env.SUPABASE_URL ?? '';
const publishable = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY ?? '', options);
const email = `e2e-p14-${Date.now()}@cacao-profit.test`;
const password = `S${newId()}!`;
let userId = '';
let companyId = '';
let phone1: SupabaseClient;

async function signIn() {
  const c = createClient(url, publishable, options);
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}
/** Code à 6 chiffres (RFC 6238), comme Google Authenticator. */
async function totp(secret: string): Promise<string> {
  const bits = [...secret.replace(/=+$/, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = new Uint8Array((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(4, Math.floor(Date.now() / 30_000));
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new DataView(await crypto.subtle.sign('HMAC', k, msg.buffer));
  return String((h.getUint32(h.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

beforeAll(async () => {
  const u = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: 'Sécurité E2E' } });
  if (u.error) throw u.error;
  userId = u.data.user.id;
  phone1 = await signIn();
  const { data, error } = await phone1.rpc('create_company', { p_name: 'Sécurité E2E', p_type: 'entreprise', p_default_currency: 'USD' });
  if (error) throw error;
  companyId = data as string;
}, 60_000);
afterAll(async () => {
  if (companyId) {
    const { error } = await admin.rpc('svc_purge_test_company', { p_company: companyId });
    if (error) throw new Error(`Nettoyage impossible : ${error.message}`);
  }
  if (userId) await admin.auth.admin.deleteUser(userId);
}, 60_000);

describe('Prompt 14 de bout en bout', () => {
  it('un téléphone révoqué est coupé tout de suite, même avec un jeton encore valable', async () => {
    const phone2 = await signIn();
    const device = newId();
    expect((await phone2.rpc('device_register', { p_company: companyId, p_device: device, p_platform: 'android', p_label: 'Téléphone volé' })).data).toMatchObject({ revoked: false });
    expect((await phone2.from('depots').select('id')).error).toBeNull();
    const rev = await phone1.rpc('device_revoke', { p_company: companyId, p_device: device, p_reason: 'Téléphone volé' });
    expect(rev.error).toBeNull();
    const read = await phone2.from('companies').select('id');
    expect(read.status).toBe(401);
    expect(securityRefusal(read.error?.message ?? '')).toBe('revoked');
    expect((await phone2.auth.refreshSession()).error).not.toBeNull(); // jeton de renouvellement annulé
    expect((await phone1.from('companies').select('id')).data).toHaveLength(1); // l'autre appareil continue
  });

  it('un visiteur non connecté ne lit rien et ne dépose aucun fichier', async () => {
    const visitor = createClient(url, publishable, options);
    for (const t of ['companies', 'purchases', 'cash_accounts', 'audit_logs', 'platform_admins', 'security_events']) {
      const r = await visitor.from(t).select('*').limit(1);
      expect(r.error, t).not.toBeNull();
    }
    expect((await visitor.rpc('my_companies')).error).not.toBeNull();
    expect((await visitor.storage.from('payment-proofs').upload(`${companyId}/x.png`, new Blob(['x'], { type: 'image/png' }))).error).not.toBeNull();
    const file = await phone1.storage.from('payment-proofs').upload(`${companyId}/preuve.png`, new Blob(['x'], { type: 'image/png' }), { contentType: 'image/png' });
    expect(file.error).toBeNull();
    expect((await fetch(`${url}/storage/v1/object/public/payment-proofs/${companyId}/preuve.png`)).ok).toBe(false);
    expect((await phone1.storage.from('payment-proofs').upload(`${companyId}/virus.html`, new Blob(['<script>'], { type: 'text/html' }), { contentType: 'text/html' })).error).not.toBeNull();
    await admin.storage.from('payment-proofs').remove([`${companyId}/preuve.png`]);
    expect((await visitor.rpc('login_failed', { p_login: 'personne@cacao-profit.test' })).error).toBeNull();
  });

  it('avec la double vérification, le mot de passe seul ne suffit plus', async () => {
    const enroll = await phone1.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Test' });
    if (enroll.error) throw enroll.error;
    const ok = await phone1.auth.mfa.challengeAndVerify({ factorId: enroll.data.id, code: await totp(enroll.data.totp.secret) });
    expect(ok.error).toBeNull();
    expect((await phone1.from('companies').select('id')).data).toHaveLength(1);
    const thief = await signIn(); // connaît le mot de passe, pas le code
    const read = await thief.from('companies').select('id');
    expect(read.status).toBe(403);
    expect(securityRefusal(read.error?.message ?? '')).toBe('mfa');
    expect((await thief.auth.mfa.challengeAndVerify({ factorId: enroll.data.id, code: '000000' })).error).not.toBeNull();
  });
});
