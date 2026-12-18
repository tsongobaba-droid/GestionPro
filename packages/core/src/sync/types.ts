/**
 * Synchronisation hors connexion par COMMANDES (voir prive/00-analyse-et-plan.md §3.3).
 *
 * Chaque action métier faite sur le téléphone devient une opération de la file
 * d'envoi (« outbox »). Le serveur revérifie tout (droits, stock, budget, prix)
 * puis applique l'opération une seule fois grâce à son identifiant (idempotence).
 */

/** États d'une opération côté téléphone (exigés par le cahier des charges). */
export type OpStatus =
  | 'pending' // enregistrée localement, en attente d'envoi
  | 'sending' // envoi en cours (redevient 'pending' si l'envoi est interrompu)
  | 'synced' // confirmée par le serveur — seul état considéré comme « synchronisé »
  | 'rejected' // refusée par le serveur (droits, validation…) — motif conservé
  | 'conflict'; // incohérence à arbitrer par un responsable — jamais écrasée en silence

export interface OutboxOp {
  /** UUID v7 généré hors ligne = clé d'idempotence côté serveur. */
  readonly id: string;
  readonly companyId: string;
  /** Type de commande, ex. "exchange_rate.create", "purchase.validate". */
  readonly type: string;
  readonly payload: Record<string, unknown>;
  /** Opérations qui doivent être synchronisées AVANT celle-ci. */
  readonly dependsOn: readonly string[];
  /** Date réelle de l'action sur le téléphone (ISO 8601). */
  readonly createdAt: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly status: OpStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly serverMessage: string | null;
}

/** Réponse du serveur pour UNE opération. */
export interface PushResult {
  readonly id: string;
  /** applied = enregistrée maintenant ; duplicate = déjà reçue auparavant (pas de doublon). */
  readonly status: 'applied' | 'duplicate' | 'rejected' | 'conflict';
  readonly message?: string | null;
}

/** Accès à la file locale (implémenté avec SQLite sur le mobile, en mémoire dans les tests). */
export interface OutboxStore {
  /** Opérations 'pending' (et 'sending' laissées par une interruption), par ordre de création. */
  listUnsent(): Promise<OutboxOp[]>;
  /** Statut actuel d'opérations (pour vérifier les dépendances). */
  getStatuses(ids: readonly string[]): Promise<Map<string, OpStatus>>;
  update(id: string, patch: Partial<Pick<OutboxOp, 'status' | 'attempts' | 'lastError' | 'serverMessage'>>): Promise<void>;
  appendLog(entry: SyncLogEntry): Promise<void>;
}

export interface SyncTransport {
  /** Envoie un lot d'opérations. Lève une erreur si le réseau ou le serveur est indisponible. */
  push(ops: readonly OutboxOp[]): Promise<PushResult[]>;
}

export interface SyncLogEntry {
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly trigger: 'auto' | 'manual';
  readonly sent: number;
  readonly synced: number;
  readonly rejected: number;
  readonly conflicts: number;
  readonly waiting: number;
  readonly error: string | null;
}
