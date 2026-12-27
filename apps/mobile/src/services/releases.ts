import { availableUpdate, type AppRelease } from '@cacao/core';
import Constants from 'expo-constants';
import { supabase } from '../lib/supabase';
import { read } from './read';

export interface AdminRelease extends AppRelease {
  published: boolean;
}

/** Versions visibles : publiées pour tous, brouillons compris pour KING TECH SOLUTIONS. */
export async function listReleases(): Promise<AdminRelease[]> {
  return (
    (await read<AdminRelease[]>(
      supabase
        .from('app_releases')
        .select('version, released_on, notes, important, download_url, published')
        .order('released_on', { ascending: false })
        .limit(100),
    )) ?? []
  );
}
export async function findUpdate(): Promise<AppRelease | null> {
  return availableUpdate(
    Constants.expoConfig?.version ?? null,
    (await listReleases()).filter((r) => r.published),
  );
}
