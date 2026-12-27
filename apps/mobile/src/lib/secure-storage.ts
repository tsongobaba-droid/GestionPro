import 'expo-sqlite/localStorage/install';
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Stockage sécurisé du téléphone (Prompt 14 §5, §7) : Keystore sur Android, trousseau sur iPhone.
 * Contient la session de connexion et la clé de la base locale. Une valeur est limitée à environ 2 Ko par
 * le système : elle est découpée, et l'ancienne version n'est effacée qu'une fois la nouvelle complète.
 */
const native = Platform.OS === 'android' || Platform.OS === 'ios';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const CHUNK = 600; // caractères : au plus 1 800 octets, même avec des accents
const clean = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

async function remove(key: string, head: string | null) {
  const [gen, count] = (head ?? '').split(':');
  for (let i = 0; i < Number(count ?? 0); i++) await SecureStore.deleteItemAsync(`${key}.${gen}.${i}`, OPTIONS);
}
async function write(key: string, value: string) {
  const old = await SecureStore.getItemAsync(key, OPTIONS);
  const gen = old?.startsWith('a:') ? 'b' : 'a';
  const n = Math.ceil(value.length / CHUNK);
  for (let i = 0; i < n; i++) await SecureStore.setItemAsync(`${key}.${gen}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK), OPTIONS);
  await SecureStore.setItemAsync(key, `${gen}:${n}`, OPTIONS);
  await remove(key, old);
}

export const secureStorage = {
  async getItem(k: string): Promise<string | null> {
    if (!native) return localStorage.getItem(k);
    const key = clean(k);
    try {
      const head = await SecureStore.getItemAsync(key, OPTIONS);
      if (!head) {
        // Ancienne version de l'application : la session en clair est déplacée puis effacée.
        const legacy = localStorage.getItem(k);
        if (legacy) {
          await write(key, legacy);
          localStorage.removeItem(k);
        }
        return legacy;
      }
      const [gen, count] = head.split(':');
      let out = '';
      for (let i = 0; i < Number(count); i++) {
        const part = await SecureStore.getItemAsync(`${key}.${gen}.${i}`, OPTIONS);
        if (part === null) return null; // valeur incomplète : nouvelle connexion demandée
        out += part;
      }
      return out;
    } catch {
      return null;
    }
  },
  async setItem(k: string, value: string): Promise<void> {
    if (!native) return localStorage.setItem(k, value);
    await write(clean(k), value);
  },
  async removeItem(k: string): Promise<void> {
    localStorage.removeItem(k);
    if (!native) return;
    const key = clean(k);
    const head = await SecureStore.getItemAsync(key, OPTIONS);
    await SecureStore.deleteItemAsync(key, OPTIONS);
    await remove(key, head);
  },
};

/** Clé de chiffrement de la base locale, créée une fois et gardée dans le stockage sécurisé. */
export async function databaseKey(): Promise<string | null> {
  if (!native) return null;
  const saved = await SecureStore.getItemAsync('cacao.db.key', OPTIONS);
  if (saved) return saved;
  const key = Array.from(getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync('cacao.db.key', key, OPTIONS);
  return key;
}
