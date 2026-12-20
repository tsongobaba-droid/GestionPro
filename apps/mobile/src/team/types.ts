import { useCallback } from 'react';
import { friendlyError, rpc } from '../lib/api';
import { supabase } from '../lib/supabase';
import { useRemote } from '../lib/use-remote';

export interface Member {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  login_identifier: string;
  job_title: string | null;
  role_id: string;
  role_code: string;
  role_name: string;
  is_owner: boolean;
  status: 'active' | 'suspended' | 'revoked';
  status_reason: string | null;
  joined_at: string;
  last_login_at: string | null;
  granted_permissions: string[];
  denied_permissions: string[];
  primary_zone: string | null;
  zones_count: number;
  depots_count: number;
}

export interface Role {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_system: boolean;
  role_permissions: { permission_code: string }[];
}

export const memberName = (m: Pick<Member, 'full_name' | 'login_identifier'>) => m.full_name || m.login_identifier;

export function useMembers(companyId: string) {
  const load = useCallback(() => rpc<Member[]>('company_members', { p_company: companyId }), [companyId]);
  return useRemote(load, [] as Member[]);
}

export function useRoles(companyId: string) {
  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('roles').select('id, code, name, description, is_system, role_permissions(permission_code)')
      .eq('company_id', companyId).order('is_system', { ascending: false }).order('name');
    if (error) throw new Error(friendlyError(error.message));
    return (data ?? []) as Role[];
  }, [companyId]);
  return useRemote(load, [] as Role[]);
}
