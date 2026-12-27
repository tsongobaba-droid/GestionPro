import { useState } from 'react';
import { useSession } from '../auth/session-context';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Card, Muted, Screen, Title } from '../ui/components';

/** Trop longtemps sans contact avec le serveur : les saisies en attente sont gardées et partiront à la reconnexion. */
export default function OnlineRequired() {
  const { policy, refreshMemberships } = useSession();
  const { unsent, isOnline } = useSync();
  const [busy, setBusy] = useState(false);
  async function retry() {
    setBusy(true);
    await refreshMemberships();
    setBusy(false);
  }
  return (
    <Screen>
      <Card>
        <Title>Connexion Internet demandée</Title>
        <Muted>Ce téléphone n’a pas contacté le serveur depuis plus de {policy.offline_max_days} jours, ou sa date a changé. Par sécurité, connectez-le à Internet un instant.</Muted>
        {unsent ? <Banner kind="info">{unsent} opération(s) en attente sont bien gardées sur ce téléphone.</Banner> : null}
        {!isOnline ? <Banner kind="warning">Pas de connexion pour le moment.</Banner> : null}
        <Button label="Réessayer" onPress={() => void retry()} loading={busy} />
      </Card>
    </Screen>
  );
}
