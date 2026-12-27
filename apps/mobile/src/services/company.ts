import { friendlyError } from '../lib/api';
import { supabase } from '../lib/supabase';
import { type PickedFile, uploadLogo } from './files';
import { read, readList } from './read';

/** Entreprise, zones, dépôts, membres et budgets : lectures et écritures simples protégées par les règles de la base. */
export interface Company {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  country: string;
  manager_name: string | null;
  default_currency: 'USD' | 'CDF';
  status: 'pending' | 'active' | 'suspended' | 'closed';
  logo_path: string | null;
  created_at: string;
  type: 'individuel' | 'professionnel' | 'entreprise';
}
export interface Subscription {
  plan_code: string;
  status: string;
  current_period_end: string | null;
  plans: { name: string } | null;
}
export interface Zone {
  id: string;
  name: string;
  territory: string | null;
  description: string | null;
  status: 'active' | 'suspended' | 'archived';
}
export interface Depot {
  id: string;
  name: string;
  location: string | null;
  zone_id: string | null;
  status: 'active' | 'suspended' | 'archived';
}
export interface Budget {
  id: string;
  buyer_id: string;
  amount: string;
  used_amount: string;
  remaining_amount: string;
  currency: 'USD' | 'CDF';
  allocated_on: string;
  reason: string;
  status: 'active' | 'closed' | 'cancelled';
  alert_threshold_pct: string;
}
export interface PendingInvitation {
  id: string;
  login_email: string;
  job_title: string | null;
  expires_at: string;
  roles: { name: string } | null;
}
export interface Assignment {
  id: string;
  is_primary: boolean;
  assigned_at: string;
  status: string;
  ended_at: string | null;
  target: string;
  extra: string | null;
}

export async function loadCompany(companyId: string): Promise<{ company: Company; subscription: Subscription | null }> {
  const [company, subscription] = await Promise.all([
    read<Company>(supabase.from('companies').select('*').eq('id', companyId).single()),
    supabase.from('company_subscriptions').select('plan_code, status, current_period_end, plans(name)').eq('company_id', companyId).maybeSingle(),
  ]);
  return { company, subscription: (subscription.data ?? null) as Subscription | null };
}
export async function changeLogo(companyId: string, file: PickedFile): Promise<void> {
  const path = await uploadLogo(companyId, file);
  await read(supabase.from('companies').update({ logo_path: path }).eq('id', companyId));
}

export async function loadOrganisation(companyId: string): Promise<{ zones: Zone[]; depots: Depot[] }> {
  const [zones, depots] = await Promise.all([
    readList<Zone>(supabase.from('zones').select('id, name, territory, description, status').eq('company_id', companyId).order('name')),
    readList<Depot>(supabase.from('depots').select('id, name, location, zone_id, status').eq('company_id', companyId).order('name')),
  ]);
  return { zones, depots };
}
/** `id` vide = création. */
export async function saveZone(companyId: string, userId: string, z: { id: string; name: string; territory: string; description: string }): Promise<void> {
  const values = { name: z.name.trim(), territory: z.territory || null, description: z.description || null };
  await read(
    z.id ? supabase.from('zones').update(values).eq('id', z.id) : supabase.from('zones').insert({ ...values, company_id: companyId, created_by: userId }),
  );
}
export async function saveDepot(companyId: string, userId: string, d: { id: string; name: string; location: string; zoneId: string }): Promise<void> {
  const values = { name: d.name.trim(), location: d.location || null, zone_id: d.zoneId || null };
  await read(
    d.id ? supabase.from('depots').update(values).eq('id', d.id) : supabase.from('depots').insert({ ...values, company_id: companyId, created_by: userId }),
  );
}
/** Une zone ou un dépôt n'est jamais supprimé : il est archivé, puis peut être réactivé. */
export async function toggleArchived(table: 'zones' | 'depots', item: { id: string; status: string } | undefined): Promise<void> {
  if (!item) throw new Error('Élément introuvable : actualisez la page.');
  await read(
    supabase
      .from(table)
      .update({ status: item.status === 'active' ? 'archived' : 'active' })
      .eq('id', item.id),
  );
}

export const listBudgets = (companyId: string) =>
  readList<Budget>(
    supabase
      .from('buyer_budgets')
      .select(
        'id, buyer_id, amount:amount::text, used_amount:used_amount::text, remaining_amount:remaining_amount::text, currency, allocated_on, reason, status, alert_threshold_pct:alert_threshold_pct::text',
      )
      .eq('company_id', companyId)
      .order('allocated_on', { ascending: false })
      .limit(200),
  );

export const listPendingInvitations = (companyId: string) =>
  readList<PendingInvitation>(
    supabase
      .from('company_invitations')
      .select('id, login_email, job_title, expires_at, roles(name)')
      .eq('company_id', companyId)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
  );

/** Zones et dépôts d'une personne, avec l'historique, et la liste de ce qu'on peut encore lui affecter. */
export async function loadAssignments(companyId: string, userId: string) {
  const [uz, ud, zones, depots] = await Promise.all([
    supabase
      .from('user_zones')
      .select('id, is_primary, assigned_at, status, ended_at, supervisor_id, zones(name)')
      .eq('company_id', companyId)
      .eq('user_id', userId)
      .order('assigned_at', { ascending: false }),
    supabase
      .from('user_depots')
      .select('id, is_primary, assigned_at, status, ended_at, permissions, depots(name)')
      .eq('company_id', companyId)
      .eq('user_id', userId)
      .order('assigned_at', { ascending: false }),
    supabase.from('zones').select('id, name').eq('company_id', companyId).eq('status', 'active').order('name'),
    supabase.from('depots').select('id, name').eq('company_id', companyId).eq('status', 'active').order('name'),
  ]);
  for (const r of [uz, ud, zones, depots]) if (r.error) throw new Error(friendlyError(r.error.message));
  type Z = {
    id: string;
    is_primary: boolean;
    assigned_at: string;
    status: string;
    ended_at: string | null;
    supervisor_id: string | null;
    zones: { name: string } | null;
  };
  type DD = {
    id: string;
    is_primary: boolean;
    assigned_at: string;
    status: string;
    ended_at: string | null;
    permissions: string[] | null;
    depots: { name: string } | null;
  };
  return {
    zones: ((uz.data ?? []) as unknown as Z[]).map((z): Assignment & { supervisor: string | null } => ({
      id: z.id,
      is_primary: z.is_primary,
      assigned_at: z.assigned_at,
      status: z.status,
      ended_at: z.ended_at,
      target: z.zones?.name ?? '?',
      extra: null,
      supervisor: z.supervisor_id,
    })),
    depots: ((ud.data ?? []) as unknown as DD[]).map((d): Assignment => ({
      id: d.id,
      is_primary: d.is_primary,
      assigned_at: d.assigned_at,
      status: d.status,
      ended_at: d.ended_at,
      target: d.depots?.name ?? '?',
      extra: d.permissions ? `Limité à : ${d.permissions.join(', ')}` : 'Permissions de stock du rôle',
    })),
    allZones: (zones.data ?? []) as { id: string; name: string }[],
    allDepots: (depots.data ?? []) as { id: string; name: string }[],
  };
}
