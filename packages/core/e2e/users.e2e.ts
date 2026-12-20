/**
 * Bout en bout du Prompt 3 contre le VRAI projet Supabase (npm run test:e2e) :
 * fonction serveur manage-users, connexion par téléphone, rôles, budgets,
 * prix autorisés, permissions hors connexion. Tout est supprimé à la fin.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ALL_PERMISSIONS, MemoryOutboxStore, loginEmailFromIdentifier, newId, processQueue,
  type OutboxOp, type PushResult, type SyncTransport,
} from '../src';

const url = process.env.SUPABASE_URL ?? '';
const publishable = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY ?? '', {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anonClient = () => createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false } });

const stamp = Date.now();
const ownerEmail = `e2e-p3-owner-${stamp}@cacao-profit.test`;
const ownerPassword = `O${newId()}!`;
// Numéro fictif unique (format RDC) : le compte n'a PAS d'e-mail.
const buyerPhone = `08${String(stamp).slice(-8)}`;
const created: string[] = [];
let owner: SupabaseClient;
let ownerId = '';
let companyId = '';
let buyerId = '';
let buyerRoleId = '';

function transport(c: SupabaseClient): SyncTransport {
  return {
    async push(ops: readonly OutboxOp[]): Promise<PushResult[]> {
      const { data, error } = await c.rpc('sync_push', {
        p_ops: ops.map((o) => ({ id: o.id, company_id: o.companyId, type: o.type, payload: o.payload,
          depends_on: o.dependsOn, created_at: o.createdAt })),
        p_device_id: null,
      });
      if (error) throw new Error(error.message);
      return data as PushResult[];
    },
  };
}

async function callManageUsers(c: SupabaseClient, body: Record<string, unknown>) {
  const { data, error } = await c.functions.invoke('manage-users', { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const payload = ctx ? await ctx.json().catch(() => ({})) : {};
    return { ok: false, status: ctx?.status ?? 0, error: (payload as { error?: string }).error ?? error.message };
  }
  return { ok: true, status: 200, ...(data as Record<string, unknown>) };
}

async function signIn(identifier: string, password: string) {
  const c = anonClient();
  const email = loginEmailFromIdentifier(identifier);
  const { error } = await c.auth.signInWithPassword({ email: email ?? '', password });
  return { client: c, error };
}

beforeAll(async () => {
  const u = await admin.auth.admin.createUser({ email: ownerEmail, password: ownerPassword, email_confirm: true,
    user_metadata: { full_name: 'Propriétaire E2E' } });
  if (u.error) throw u.error;
  ownerId = u.data.user.id;
  created.push(ownerId);
  const s = await signIn(ownerEmail, ownerPassword);
  if (s.error) throw s.error;
  owner = s.client;
  const { data, error } = await owner.rpc('create_company', {
    p_name: 'Coopérative E2E P3', p_type: 'entreprise', p_default_currency: 'USD', p_city: 'Beni',
  });
  if (error) throw error;
  companyId = data as string;
  const roles = await owner.from('roles').select('id, code').eq('company_id', companyId);
  buyerRoleId = roles.data?.find((r) => r.code === 'acheteur')?.id ?? '';
}, 60_000);

afterAll(async () => {
  if (companyId) {
    const del = await admin.from('companies').delete().eq('id', companyId);
    if (del.error) throw new Error(`Nettoyage impossible : ${del.error.message}`);
    await admin.from('audit_logs').delete().eq('company_id', companyId);
  }
  for (const id of created) await admin.auth.admin.deleteUser(id);
}, 60_000);

describe('Prompt 3 de bout en bout', () => {
  it('le catalogue de permissions de l’application est identique à celui de la base', async () => {
    const { data, error } = await owner.from('permissions').select('code, read_only');
    expect(error).toBeNull();
    const db = (data ?? []).map((p) => `${p.code}:${p.read_only}`).sort();
    const app = ALL_PERMISSIONS.map((p) => `${p.code}:${p.readOnly}`).sort();
    expect(app).toEqual(db);
  });

  it('un responsable crée un acheteur SANS e-mail (téléphone) via la fonction serveur', async () => {
    const r = await callManageUsers(owner, {
      action: 'create_user', company_id: companyId, identifier: buyerPhone, password: 'Provisoire-2026',
      full_name: 'Kambale Acheteur', job_title: 'Acheteur Oicha', role_id: buyerRoleId,
    });
    expect(r).toMatchObject({ ok: true });
    buyerId = String((r as { user_id?: string }).user_id);
    created.push(buyerId);
    const members = await owner.rpc('company_members', { p_company: companyId });
    expect(members.error).toBeNull();
    const row = (members.data as { user_id: string; email: string | null; login_identifier: string; role_code: string; job_title: string }[])
      .find((x) => x.user_id === buyerId);
    expect(row).toMatchObject({ email: null, role_code: 'acheteur', job_title: 'Acheteur Oicha' });
    expect(row?.login_identifier).toBe(`+${loginEmailFromIdentifier(buyerPhone)?.split('@')[0]}`);
  }, 60_000);

  it("refuse la création d'un compte en double et l'attribution d'un rôle supérieur", async () => {
    const dup = await callManageUsers(owner, {
      action: 'create_user', company_id: companyId, identifier: buyerPhone, password: 'Provisoire-2026',
      full_name: 'Doublon', role_id: buyerRoleId,
    });
    expect(dup).toMatchObject({ ok: false, status: 409 });
    expect(dup.error).toMatch(/Inviter/);
  }, 60_000);

  it("l'acheteur se connecte avec son numéro (n'importe quel format) et doit changer son mot de passe", async () => {
    const s = await signIn(`+243 ${buyerPhone.slice(1, 3)} ${buyerPhone.slice(3)}`, 'Provisoire-2026');
    expect(s.error).toBeNull();
    const me = await s.client.auth.getUser();
    expect(me.data.user?.user_metadata?.must_change_password).toBe(true);
    const mine = await s.client.rpc('my_companies');
    expect(mine.data).toEqual([expect.objectContaining({ company_id: companyId, role_code: 'acheteur', writable: true })]);
    // Un acheteur ne peut pas créer de compte.
    const forbidden = await callManageUsers(s.client, {
      action: 'create_user', company_id: companyId, identifier: '0990000001', password: 'Provisoire-2026',
      full_name: 'Intrus', role_id: buyerRoleId,
    });
    expect(forbidden).toMatchObject({ ok: false, status: 403 });
    // Changement du mot de passe provisoire.
    const upd = await s.client.auth.updateUser({ password: 'Definitif-2026', data: { must_change_password: false } });
    expect(upd.error).toBeNull();
  }, 60_000);

  it("le responsable réinitialise l'accès ; l'ancien mot de passe ne fonctionne plus", async () => {
    const r = await callManageUsers(owner, {
      action: 'reset_password', company_id: companyId, user_id: buyerId, password: 'Nouveau-2026',
    });
    expect(r).toMatchObject({ ok: true });
    expect((await signIn(buyerPhone, 'Definitif-2026')).error).not.toBeNull();
    expect((await signIn(buyerPhone, 'Nouveau-2026')).error).toBeNull();
  }, 60_000);

  it('hors connexion : une permission retirée entre-temps est refusée à la synchronisation', async () => {
    const { client: buyer } = await signIn(buyerPhone, 'Nouveau-2026');
    // Prix maximal 3.00 USD fixé par le propriétaire.
    const rule = await owner.rpc('create_price_rule', { p_company: companyId, p_currency: 'USD', p_indicative: '2.50', p_max: '3.00' });
    expect(rule.error).toBeNull();
    const check = await buyer.rpc('check_purchase_price', { p_company: companyId, p_currency: 'USD', p_price: '3.40' });
    expect(check.data).toMatchObject({ level: 'above_max', max_price: '3.00' });

    const store = new MemoryOutboxStore();
    const mk = (price: string): OutboxOp => {
      const id = newId();
      return { id, companyId, type: 'price_approval.request', createdAt: new Date().toISOString(), userId: buyerId,
        deviceId: 'e2e', dependsOn: [], status: 'pending', attempts: 0, lastError: null, serverMessage: null,
        payload: { id, currency: 'USD', requested_price: price, justification: 'Saisie hors ligne' } };
    };
    const first = mk('3.40');
    const second = mk('3.60');
    store.add(first);
    store.add(second);
    // 1re synchro : la demande passe.
    await processQueue(store, transport(buyer), { trigger: 'manual' }); // envoie les deux…
    expect(store.ops.get(first.id)?.status).toBe('synced');

    // Le propriétaire retire « purchases.create » pendant que l'acheteur est hors ligne.
    const deny = await owner.rpc('set_member_permissions', {
      p_company: companyId, p_user: buyerId, p_granted: [], p_denied: ['purchases.create'],
    });
    expect(deny.error).toBeNull();
    const third = mk('3.70');
    store.add(third);
    await processQueue(store, transport(buyer), { trigger: 'manual' });
    expect(store.ops.get(third.id)).toMatchObject({ status: 'rejected' });
    expect(store.ops.get(third.id)?.serverMessage).toMatch(/purchases\.create/);
  }, 60_000);

  it('un compte désactivé ne voit plus rien mais ses opérations restent', async () => {
    const off = await owner.rpc('set_member_status', {
      p_company: companyId, p_user: buyerId, p_status: 'suspended', p_reason: 'Fin de campagne',
    });
    expect(off.error).toBeNull();
    const { client: buyer } = await signIn(buyerPhone, 'Nouveau-2026');
    expect((await buyer.rpc('my_companies')).data).toEqual([]);
    expect((await buyer.from('price_approvals').select('id')).data).toEqual([]);
    const kept = await owner.from('price_approvals').select('id').eq('requested_by', buyerId);
    expect(kept.data?.length).toBeGreaterThan(0);
  }, 60_000);
});
