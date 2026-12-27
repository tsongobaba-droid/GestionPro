import { ApiError, friendlyError } from '../lib/api';
import { supabase } from '../lib/supabase';
import { read } from './read';

export interface PickedFile {
  uri: string;
  mimeType?: string | null;
}

/** Photo choisie sur le téléphone → type et extension acceptés par le stockage. */
function kindOf(file: PickedFile): { type: string; ext: 'png' | 'webp' | 'jpg' } {
  const type = file.mimeType ?? 'image/jpeg';
  return { type, ext: type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg' };
}

async function upload(bucket: string, prefix: string, file: PickedFile): Promise<string> {
  const { type, ext } = kindOf(file);
  const path = `${prefix}${Date.now()}.${ext}`;
  const body = await (await fetch(file.uri)).arrayBuffer();
  const { error } = await supabase.storage.from(bucket).upload(path, body, { contentType: type });
  if (error) throw new ApiError(/size|large/i.test(error.message) ? 'Photo trop lourde : choisissez-en une plus petite.' : friendlyError(error.message));
  return path;
}

export const uploadAvatar = (userId: string, file: PickedFile) => upload('avatars', `${userId}/`, file);
export const uploadLogo = (companyId: string, file: PickedFile) => upload('company-logos', `${companyId}/logo-`, file);
export const uploadPurchasePhoto = (companyId: string, purchaseId: string, file: PickedFile) =>
  upload('purchase-documents', `${companyId}/${purchaseId}/`, file);
export const uploadSupportImage = (userId: string, file: PickedFile) => upload('support-files', `${userId}/`, file);

/** Le logo est public (il figure sur les reçus) ; tous les autres fichiers passent par un lien signé temporaire. */
export const logoUrl = (path: string | null): string | null => (path ? supabase.storage.from('company-logos').getPublicUrl(path).data.publicUrl : null);

export async function purchasePhotoUrls(paths: string[]): Promise<string[]> {
  const { data } = await supabase.storage.from('purchase-documents').createSignedUrls(paths, 3600);
  return (data ?? []).map((x) => x.signedUrl).filter((u): u is string => !!u);
}
export async function avatarUrl(path: string | null): Promise<string | null> {
  return path ? ((await supabase.storage.from('avatars').createSignedUrl(path, 3600)).data?.signedUrl ?? null) : null;
}
export async function paymentProofUrl(path: string): Promise<string> {
  return (await read<{ signedUrl: string }>(supabase.storage.from('payment-proofs').createSignedUrl(path, 600))).signedUrl;
}
export async function removeAvatar(path: string): Promise<void> {
  await supabase.storage.from('avatars').remove([path]);
}
