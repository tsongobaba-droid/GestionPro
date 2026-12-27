import {
  newId, type NotificationCategory, type NotificationItem, type NotificationPriority, type NotificationStatus,
} from '@cacao/core';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cacheGet, cacheKey, cacheSet } from '../db/cache';
import { enqueue } from '../db/outbox-store';
import { supabase } from '../lib/supabase';
import type { Actor } from '../purchases/store';

/**
 * Notifications (Prompt 12) : copie locale des notifications pour les consulter hors connexion, actions
 * (lue, accusé de réception, reporter, archiver, résoudre) et commentaires enregistrés dans la file d'envoi
 * avec un identifiant unique (jamais de doublon), appliqués à l'écran immédiatement en attendant la synchronisation.
 */
export const NOTIF_OP_TYPES = ['notification.update', 'comment.create'] as const;
export const NOTIF_CACHE = 'notifications';

export interface AppNotification extends NotificationItem {
  body: string; ref_type: string | null; ref_id: string | null; reminder_count: number; last_sent_at: string; read_at: string | null;
  acknowledged_at: string | null; resolved_at: string | null; auto_resolved: boolean; escalated: boolean;
}
export interface NotificationCache { unread: number; items: AppNotification[] }
export type NotificationAction = 'read' | 'read_all' | 'acknowledge' | 'snooze' | 'archive' | 'resolve';

export const PRIORITY_TONE: Record<NotificationPriority, 'neutral' | 'info' | 'warning' | 'danger'> = {
  info: 'info', attention: 'warning', important: 'danger', critical: 'danger',
};
export const PRIORITY_ICON: Record<NotificationPriority, string> = { info: 'ℹ️', attention: '⚠️', important: '❗', critical: '🚨' };
export const CATEGORY_ICON: Record<NotificationCategory, string> = {
  purchases: '🛒', drying: '☀️', stock: '🏬', finance: '🏦', buyers: '🧑‍🌾', security: '🔒', admin: '⚙️', comments: '💬',
};

/** Écran de l'application correspondant à l'opération concernée (si l'utilisateur peut l'ouvrir). */
export function refHref(refType: string | null, refId: string | null): string | null {
  if (refType === 'subscription') return '/abonnement';
  if (refType === 'device' || refType === 'security') return '/securite';
  if (!refType || !refId) return null;
  switch (refType) {
    case 'purchase': return `/achats/${refId}`;
    case 'lot': return `/sechage/${refId}`;
    case 'sale': return `/ventes/${refId}`;
    case 'transfer': return '/stock/transferts';
    case 'budget': return '/budgets';
    case 'advance': return '/avances';
    case 'expense': return '/finance/operations';
    case 'closing': return '/finance/clotures';
    case 'account': return '/finance/comptes';
    case 'obligation': case 'loan': return '/finance/dettes';
    case 'depot': return '/stock';
    case 'support': return `/assistance/${refId}`;
    default: return null;
  }
}
/** Seules ces opérations acceptent des commentaires (mêmes droits de lecture que leur module). */
export const COMMENTABLE = ['purchase', 'lot', 'transfer', 'expense', 'sale', 'advance', 'closing'] as const;

export async function notifOp(db: SQLiteDatabase, actor: Actor, type: (typeof NOTIF_OP_TYPES)[number], payload: Record<string, unknown>): Promise<string> {
  const id = (payload.id as string | undefined) ?? newId();
  await enqueue(db, { id, companyId: actor.companyId, userId: actor.userId, deviceId: actor.deviceId, type, dependsOn: [],
    payload: { ...payload, id, client_created_at: new Date().toISOString() } });
  return id;
}
export function notificationAction(db: SQLiteDatabase, actor: Actor, action: NotificationAction, ids: string[], extra: Record<string, unknown> = {}) {
  return notifOp(db, actor, 'notification.update', { action, ids, ...extra });
}

interface PendingRow { type: string; payload: string; created_at: string }
async function pendingActions(db: SQLiteDatabase, companyId: string, userId: string) {
  const rows = await db.getAllAsync<PendingRow>(
    `SELECT type, payload, created_at FROM outbox WHERE company_id = ? AND user_id = ? AND type = 'notification.update'
     AND status IN ('pending','sending') ORDER BY created_at`, [companyId, userId]);
  return rows.map((r) => JSON.parse(r.payload) as { action: NotificationAction; ids?: string[]; until?: string });
}

const NEXT: Record<Exclude<NotificationAction, 'read_all' | 'snooze'>, NotificationStatus> = {
  read: 'read', acknowledge: 'acknowledged', archive: 'archived', resolve: 'resolved',
};
/** Applique à l'écran les actions faites hors connexion, en attendant leur envoi au serveur. */
export function applyPending(items: AppNotification[], actions: { action: NotificationAction; ids?: string[]; until?: string }[]): AppNotification[] {
  return items.map((n) => {
    let x = n;
    for (const a of actions) {
      if (a.action === 'read_all') { if (x.status === 'unread') x = { ...x, status: 'read' }; continue; }
      if (!a.ids?.includes(n.id)) continue;
      if (a.action === 'snooze') x = { ...x, snoozed_until: a.until ?? null, status: x.status === 'unread' ? 'read' : x.status };
      else if (a.action === 'read') { if (x.status === 'unread') x = { ...x, status: 'read' }; }
      else x = { ...x, status: NEXT[a.action] };
    }
    return x;
  });
}

export async function loadNotifications(db: SQLiteDatabase, companyId: string, userId: string): Promise<{ at: string | null; items: AppNotification[] }> {
  const cached = await cacheGet<NotificationCache>(db, cacheKey(companyId, NOTIF_CACHE));
  const actions = await pendingActions(db, companyId, userId);
  return { at: cached?.at ?? null, items: applyPending(cached?.value.items ?? [], actions) };
}

/**
 * À chaque synchronisation : contrôle des échéances côté serveur (limité à une fois par quart d'heure),
 * puis copie locale de mes notifications.
 */
export async function pullNotifications(db: SQLiteDatabase, companyId: string): Promise<void> {
  await supabase.rpc('notifications_scan', { p_company: companyId });
  const r = await supabase.rpc('notifications_list', { p_company: companyId, p_limit: 200 });
  if (!r.error && r.data) await cacheSet(db, cacheKey(companyId, NOTIF_CACHE), r.data as NotificationCache);
}

export interface OperationComment { id: string; kind: string; body: string; author_id: string; author: string; created_at: string; pending?: boolean }
export const COMMENT_KINDS = [
  { value: 'comment', label: 'Commentaire' }, { value: 'observation', label: 'Observation' },
  { value: 'justification_request', label: 'Demander une justification' }, { value: 'validation_request', label: 'Demander une validation' },
  { value: 'weight_gap', label: 'Différence de poids' },
] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number]['value'];

/** Commentaires pas encore envoyés pour une opération (affichés tout de suite). */
export async function pendingComments(db: SQLiteDatabase, companyId: string, refType: string, refId: string): Promise<OperationComment[]> {
  const rows = await db.getAllAsync<PendingRow & { id: string }>(
    `SELECT id, type, payload, created_at FROM outbox WHERE company_id = ? AND type = 'comment.create' AND status IN ('pending','sending','rejected')
     ORDER BY created_at`, [companyId]);
  return rows.map((r) => ({ ...r, p: JSON.parse(r.payload) as { ref_type: string; ref_id: string; kind: string; body: string } }))
    .filter((r) => r.p.ref_type === refType && r.p.ref_id === refId)
    .map((r) => ({ id: r.id, kind: r.p.kind, body: r.p.body, author_id: '', author: 'Moi', created_at: r.created_at, pending: true }));
}
