import type { AppRelease } from '@cacao/core';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { findUpdate } from '../services/releases';
import { useSync } from '../sync/sync-context';
import { Banner, Button, Card, Muted, Subtitle } from './components';

/** Avis de nouvelle version (Prompt 17 §19). Jamais bloquant : des opérations peuvent encore attendre leur envoi. */
export function UpdateNotice() {
  const { isOnline, unsent } = useSync();
  const [update, setUpdate] = useState<AppRelease | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!isOnline) return;
    let alive = true;
    findUpdate().then((u) => { if (alive) setUpdate(u); }, () => undefined); // sans réponse, simplement pas d'avis
    return () => { alive = false; };
  }, [isOnline]);
  if (!update) return null;
  const url = update.download_url;
  return (
    <Card>
      <Subtitle>Nouvelle version {update.version}</Subtitle>
      {update.important ? <Banner kind="warning">Mise à jour importante : installez-la dès que possible.</Banner> : null}
      <Muted>{update.notes}</Muted>
      {unsent > 0 ? <Muted>Avant de mettre à jour, laissez partir vos {unsent} opération(s) pas encore envoyée(s).</Muted> : null}
      {url ? <Button label="Télécharger la mise à jour" onPress={() => void Linking.openURL(url).catch(() => setError(true))} /> : <Muted>Demandez le fichier d’installation à KING TECH SOLUTIONS.</Muted>}
      {error ? <Banner kind="error">Impossible d’ouvrir le lien sur ce téléphone.</Banner> : null}
    </Card>
  );
}
