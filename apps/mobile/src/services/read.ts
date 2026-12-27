import { ApiError, friendlyError } from '../lib/api';

/** Attend une réponse de la base et renvoie ses données, ou une erreur déjà expliquée en français. */
export async function read<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new ApiError(friendlyError(error.message));
  return data as T;
}

/** Même chose pour une liste : jamais « null ». */
export async function readList<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  return (await read<T[] | null>(query)) ?? [];
}
