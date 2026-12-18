import { v7 as uuidv7, validate, version } from 'uuid';

/**
 * Identifiant généré sur l'appareil, SANS connexion Internet (UUID v7 :
 * unique et ordonné dans le temps). Utilisé pour toutes les lignes métier
 * et comme clé d'idempotence des opérations synchronisées.
 */
export function newId(): string {
  return uuidv7();
}

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && validate(value) && version(value) === 7;
}
