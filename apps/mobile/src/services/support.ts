import type { TicketCategory, TicketPriority, TicketStatus } from '@cacao/core';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { rpc } from '../lib/api';
import { supabase } from '../lib/supabase';
import { uploadSupportImage } from './files';
import { read } from './read';

export interface TicketRow {
  id: string;
  number: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  created_at: string;
  updated_at: string;
  last_side: 'user' | 'support' | null;
}
export interface TicketMessage {
  id: string;
  side: 'user' | 'support' | 'internal';
  body: string;
  attachment: string | null;
  created_at: string;
  author: string | null;
}
export interface Ticket {
  id: string;
  number: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  created_at: string;
  resolved_at: string | null;
  score: number | null;
  score_comment: string | null;
  mine: boolean;
  target_hours: number | null;
  messages: TicketMessage[];
}
/** Vue de KING TECH SOLUTIONS : la même demande, avec le suivi interne. */
export interface AdminTicket extends Ticket {
  priority: TicketPriority;
  assigned_to: string | null;
  assigned_name: string | null;
  company: string;
  author: string | null;
  tech: Record<string, string> | null;
  company_id: string;
  first_reply_at: string | null;
  reopened_count: number;
  events: { kind: string; old: string | null; new: string | null; at: string; actor: string | null }[];
}
export interface AdminTicketRow extends TicketRow {
  priority: TicketPriority;
  company: string;
  author: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  late: boolean | null;
}
export type Hours = Record<TicketPriority, number | null>;
export interface SupportConfig {
  settings: {
    first_reply_hours: Hours;
    resolution_hours: Hours;
    default_priority: Partial<Record<TicketCategory, TicketPriority>>;
    show_targets: boolean;
    auto_close_days: number | null;
  };
  agents: { id: string; name: string }[];
}
export interface SupportStats {
  received: number;
  waiting: number;
  new: number;
  resolved: number;
  first_reply_hours: number | null;
  replied: number;
  resolution_hours: number | null;
  reopen_pct: number | null;
  score: number | null;
  scores: number;
  categories: { category: TicketCategory; n: number }[];
  weeks: { week: string; n: number }[];
}

/** Ce qui est envoyé avec l'accord de la personne. Le serveur ignore tout autre champ. */
export function techInfo(screen: string | undefined, unsent: number): Record<string, string> {
  const info: Record<string, string | null | undefined> = {
    app_version: Constants.expoConfig?.version,
    platform: Platform.OS,
    os_version: Device.osVersion,
    device: [Device.brand, Device.modelName].filter(Boolean).join(' '),
    screen,
    unsent: String(unsent),
  };
  return Object.fromEntries(Object.entries(info).filter((e): e is [string, string] => !!e[1]));
}

/** Capture d'écran choisie sur le téléphone, rangée dans le dossier privé de la personne. */
export async function pickSupportImage(userId: string): Promise<string | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
  const asset = res.assets?.[0];
  return res.canceled || !asset ? null : uploadSupportImage(userId, asset);
}
export async function supportImageUrl(path: string): Promise<string> {
  return (await read<{ signedUrl: string }>(supabase.storage.from('support-files').createSignedUrl(path, 600))).signedUrl;
}

export const createTicket = (companyId: string, data: Record<string, unknown>) =>
  rpc<{ id: string; number: string }>('support_ticket_create', { p_company: companyId, p_data: data });
export const replyTicket = (ticket: string, id: string, body: string, attachment: string | null) =>
  rpc('support_ticket_reply', { p_ticket: ticket, p_id: id, p_body: body, p_attachment: attachment });
export const confirmTicket = (ticket: string, solved: boolean, score: number | null, comment: string) =>
  rpc('support_ticket_confirm', { p_ticket: ticket, p_solved: solved, p_score: score, p_comment: comment });
export const adminReply = (ticket: string, id: string, body: string, internal: boolean, status: TicketStatus | null) =>
  rpc('admin_support_reply', { p_ticket: ticket, p_id: id, p_body: body, p_internal: internal, p_status: status });
export const adminUpdate = (ticket: string, data: Record<string, unknown>) => rpc('admin_support_update', { p_ticket: ticket, p_data: data });
export const saveSupportSettings = (data: Record<string, unknown>) => rpc('admin_support_settings_save', { p_data: data });
