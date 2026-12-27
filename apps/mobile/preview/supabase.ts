import { ALL_PERMISSIONS } from '@cacao/core';

/**
 * Faux serveur du mode aperçu : données inventées, aucun réseau, aucun compte réel.
 * Profil choisi dans l'adresse : ?as=owner | buyer | depot | expired. Écran de connexion : ?as=none.
 */
type Row = Record<string, unknown>;
const g = globalThis as unknown as { location?: { search: string }; sessionStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } };
const asked = /[?&]as=(\w+)/.exec(g.location?.search ?? '')?.[1];
if (asked) g.sessionStorage?.setItem('as', asked);
const profile = asked ?? g.sessionStorage?.getItem('as') ?? 'owner';
const COMPANY = '00000000-0000-4000-8000-0000000000c1';
const USER = profile === 'buyer' ? '00000000-0000-4000-8000-0000000000a2' : profile === 'depot' ? '00000000-0000-4000-8000-0000000000a3' : '00000000-0000-4000-8000-0000000000a1';
const NAMES: Record<string, [string, string, string]> = {
  owner: ['Masika Kavira', 'proprietaire', 'Propriétaire'], expired: ['Masika Kavira', 'proprietaire', 'Propriétaire'], buyer: ['Kahindo Paluku', 'acheteur', 'Acheteur de terrain'], depot: ['Muhindo Katembo', 'magasinier', 'Magasinier'],
};
const [name, roleCode, roleName] = NAMES[profile] ?? ['', '', ''];
const ALL = ALL_PERMISSIONS.map((p) => p.code);
const PERMS: Record<string, readonly string[]> = {
  owner: ALL, expired: ALL, buyer: ['suppliers.read', 'suppliers.create', 'purchases.create', 'intelligence.simulate'],
  depot: ['stock.read', 'stock.entries', 'stock.exits', 'stock.transfers', 'stock.inventory'],
};
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
const SUPPLIERS = ['Kambale Producteur', 'Coopérative Mangina', 'Mumbere Faustin', 'Katungu Jeanne', 'Planteurs d’Oïcha', 'Paluku Désiré', 'Kasereka Noël', 'Vagheni Aline'];
const suppliers: Row[] = SUPPLIERS.map((n, i) => ({ id: id(i + 1), company_id: COMPANY, code: `F-${String(i + 1).padStart(5, '0')}`, name: n, category: i % 3 === 1 ? 'cooperative' : 'producteur', phone: `+243 99${i} 000 00${i}`,
  zone_id: id(50 + (i % 2)), status: 'active', created_at: ago(900), updated_at: ago(20) }));
const purchases: Row[] = Array.from({ length: 40 }, (_, i) => {
  const kg = 80 + ((i * 37) % 400);
  const total = (kg * 1.3).toFixed(2);
  const paid = i % 3 === 0 ? '0.00' : total;
  return { id: id(100 + i), company_id: COMPANY, number: `ACH-2026-${String(140 - i).padStart(5, '0')}`, purchased_at: ago(i * 7 + 1), supplier_id: id((i % 8) + 1), zone_id: id(50 + (i % 2)), buyer_id: i % 2 ? '00000000-0000-4000-8000-0000000000a2' : USER,
    depot_id: id(60), mode: 'terrain', gross_kg: `${kg}.000`, tare_kg: '0.000', net_kg: `${kg}.000`, unit: 'kg', humidity_pct: '12.00', quality: 'bonne', impurities: false, quality_notes: null, unit_price: '1.3000', currency: 'USD', total_amount: total,
    advance_applied: '0.00', paid_amount: paid, balance: (Number(total) - Number(paid)).toFixed(2), status: i === 2 ? 'pending_approval' : 'validated', price_level: 'ok', indicative_price: '1.25', max_price: '1.40', approval_id: null, notes: null,
    attachments: [], created_by: USER, created_at: ago(i * 7 + 1), updated_at: ago(i), cancel_reason: null };
});
const amounts = (usd: string, cdf: string) => [{ currency: 'USD', amount: usd }, { currency: 'CDF', amount: cdf }];
const notification = (n: number, code: string, category: string, priority: string, title: string, body: string, h: number, status = 'unread'): Row => ({ id: id(300 + n), code, category, priority, title, body, ref_type: null, ref_id: null, status,
  group_count: 1, reminder_count: 0, last_sent_at: ago(h), read_at: null, acknowledged_at: null, resolved_at: null, auto_resolved: false, snoozed_until: null, escalated: false, created_at: ago(h) });
const NOTIFS: Record<string, Row[]> = {
  owner: [notification(1, 'receivable.due', 'finance', 'important', 'Créance échue : Exportateur Kivu', 'Vente VTE-2026-00012 : reste 4 500,00 USD à encaisser, échéance 24/12/2026.', 5),
    notification(2, 'transfer.gap', 'stock', 'attention', 'Écart de poids : TR-2026-00008', '1 000 kg expédiés, 972 kg reçus (écart 28 kg). À vérifier : pesée, humidité ou perte en route.', 20),
    notification(3, 'purchase.created', 'purchases', 'info', 'Nouvel achat ACH-2026-00140', '117 kg chez Coopérative Mangina à 1,30 USD/kg.', 2)],
  buyer: [notification(4, 'budget.warning', 'buyers', 'attention', 'Budget presque épuisé', '82 % utilisés (reste 360,00 USD).', 3)],
  depot: [notification(5, 'transfer.pending', 'stock', 'important', 'Transfert à réceptionner : TR-2026-00009', '1 200 kg en route de Dépôt Oïcha vers Dépôt Beni.', 4)],
};
const TABLES: Record<string, Row[]> = {
  suppliers, purchases, profiles: [{ id: USER, full_name: name, phone: '+243 990 000 001', locale: 'fr', avatar_path: null }],
  zones: [{ id: id(50), name: 'Oïcha', code: 'OIC', territory: 'Beni', status: 'active', default_depot_id: id(60), transport_cost_per_kg: '0.05', transport_currency: 'USD' },
    { id: id(51), name: 'Mangina', code: 'MAN', territory: 'Beni', status: 'active', default_depot_id: id(60), transport_cost_per_kg: '0.08', transport_currency: 'USD' }],
  depots: [{ id: id(60), name: 'Dépôt Beni', zone_id: id(50), status: 'active' }, { id: id(61), name: 'Dépôt Butembo', zone_id: null, status: 'active' }],
  cash_accounts: [{ id: id(70), name: 'Caisse principale', kind: 'caisse', currency: 'USD', status: 'active' }, { id: id(71), name: 'M-Pesa', kind: 'mobile_money', currency: 'CDF', status: 'active' }],
  price_rules: [{ id: id(80), currency: 'USD', indicativePrice: '1.25', maxPrice: '1.40', zoneId: null, userId: null, roleId: null, validFrom: '2026-01-01', validTo: null, createdAt: ago(900), cancelledAt: null }],
  exchange_rates: [{ id: id(95), company_id: COMPANY, from_currency: 'USD', to_currency: 'CDF', rate: '28500', rate_date: '2026-12-27', cancelled_at: null, created_at: ago(2) },
    { id: id(96), company_id: COMPANY, from_currency: 'USD', to_currency: 'CDF', rate: '2850', rate_date: '2026-12-26', cancelled_at: null, created_at: ago(26) }],
  app_releases: [{ version: '0.2.0', released_on: '2026-12-27', notes: 'Annulation d’un taux mal saisi. Écran Stock plus rapide.', important: true, download_url: 'https://exemple.test/cacao.apk', published: true }],
  company_settings: [{ max_price_policy: 'approval' }], companies: [{ id: COMPANY, name: 'Cacao du Kivu', type: 'entreprise', default_currency: 'USD', status: 'active', created_at: ago(4000), country: 'CD', city: 'Beni' }],
};
const RPC: Record<string, unknown> = {
  my_companies: [{ company_id: COMPANY, company_name: 'Cacao du Kivu', company_type: 'entreprise', default_currency: 'USD', company_status: 'active', logo_path: null, role_id: id(90), role_code: roleCode, role_name: roleName,
    is_owner: roleCode === 'proprietaire', permissions: [...(PERMS[profile] ?? [])], writable: profile !== 'expired', plan_code: 'business', subscription_status: profile === 'expired' ? 'expired' : 'active' }],
  device_register: { revoked: false, policy: { offline_max_days: 30, app_lock_required: false, app_lock_minutes: 5 }, mfa_missing: false },
  platform_me: { permissions: [], alerts: 0 }, legal_status: {}, sync_push: [],
  buyer_budget_summary: [{ buyer_id: '00000000-0000-4000-8000-0000000000a2', buyer_name: 'Kahindo Paluku', currency: 'USD', allocated: '2000.00', used: '1640.00', remaining: '360.00', alert: 'low' }],
  buyer_performance: { buyers: [], note: 'Score calculé sur six critères.' },
  drying_history: { lots: 0, initial_kg: '0', final_kg: '0', loss_pct: null, theoretical_loss_pct: null, groups: [], recent: [] },
  notifications_list: { unread: NOTIFS[profile]?.length ?? 0, items: NOTIFS[profile] ?? NOTIFS.owner }, notifications_scan: { skipped: true },
  home_summary: profile === 'buyer' ? { date: '2026-12-27', generated_at: ago(0) } : {
    date: '2026-12-27', generated_at: ago(0),
    ...(profile === 'depot' ? {} : {
      purchases: { count: 6, kg: '1842.500', amounts: amounts('1985.40', '1250000.00') }, sales: { count: 1, kg: '3000.000', amounts: [{ currency: 'USD', amount: '15600.00' }] },
      finance: { expenses_today: amounts('145.00', '86000.00'), treasury: amounts('18420.50', '7350000.00'), receivables: [{ currency: 'USD', amount: '4500.00' }], debts: amounts('2310.00', '940000.00') },
      result: [{ currency: 'USD', estimated: '3120.40', realized: '2480.10', unknown_cost_sales: 0 }],
    }),
    stock: { wet: '2150.000', drying: '3400.000', dry: '12480.000', transit: '1200.000', in_today: '1842.500', out_today: '3000.000', depots: 2, transfers_to_receive: 1, transfers_open: 2, lots_open: 4 },
  },
};
const result = (data: unknown) => ({ data, error: null, status: 200 });
const query = (table: string) => {
  let rows = TABLES[table] ?? [];
  let single = false;
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'order', 'limit', 'gte', 'lte', 'gt', 'lt', 'in', 'is', 'not', 'or', 'neq', 'range', 'ilike', 'insert', 'update', 'upsert', 'delete', 'filter', 'match', 'contains']) b[m] = () => b;
  b.eq = (k: string, v: unknown) => { rows = rows.filter((r) => !(k in r) || r[k] === v); return b; };
  b.single = b.maybeSingle = () => { single = true; return b; };
  b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result(single ? rows[0] ?? null : rows)).then(ok, bad);
  return b;
};
const call = (value: unknown) => {
  const p = Promise.resolve(result(value)) as Promise<unknown> & { select?: () => Promise<unknown> };
  p.select = () => Promise.resolve(result(value));
  return p;
};
const session = profile === 'none' ? null : { access_token: 'apercu', user: { id: USER, email: 'apercu@exemple.test', user_metadata: { full_name: name }, factors: [] } };
export const supabase = {
  auth: {
    getSession: async () => result({ session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({ error: null }), refreshSession: async () => result({ session }),
    signInWithPassword: async () => ({ data: null, error: { message: 'Invalid login credentials' } }), updateUser: async () => result(null), startAutoRefresh() {}, stopAutoRefresh() {},
    mfa: { getAuthenticatorAssuranceLevel: async () => result({ currentLevel: 'aal1', nextLevel: 'aal1' }), listFactors: async () => result({ all: [], totp: [] }) },
  },
  // Fonction non simulée : liste vide si son nom annonce une liste, sinon « pas de donnée ».
  rpc: (fn: string) => call(fn in RPC ? RPC[fn] : /list|activity|devices|members|alerts|checks|history/.test(fn) ? [] : null),
  from: query,
  storage: { from: () => ({ createSignedUrl: async () => result(null), createSignedUrls: async () => result([]), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
  functions: { invoke: async () => result(null) },
};
