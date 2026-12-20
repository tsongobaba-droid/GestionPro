import { getRandomValues } from 'expo-crypto';

/**
 * React Native ne fournit pas `crypto.getRandomValues`, nécessaire aux identifiants UUID v7
 * créés sur le téléphone (opérations hors connexion). On le fournit via expo-crypto.
 * Ce fichier doit être importé avant tout autre module.
 */
const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto) g.crypto = { getRandomValues };
else if (!g.crypto.getRandomValues) g.crypto.getRandomValues = getRandomValues;
