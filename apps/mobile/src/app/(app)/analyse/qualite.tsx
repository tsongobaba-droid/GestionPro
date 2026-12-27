import { DATA_STATUSES } from '@cacao/core';
import { useActiveCompany } from '../../../auth/session-context';
import { Note, useAnalyticsRpc } from '../../../analytics/components';
import type { QualityCheck } from '../../../analytics/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Card, ListItem, Loading, Muted, OnlineOnly, Screen, Subtitle, Tag } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Fiabilité des données (Prompt 10 §15) : contrôles de cohérence et statuts des chiffres. */
export default function DataQualityScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useAnalyticsRpc<QualityCheck[]>('data_quality_checks', { p_company: companyId });

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const issues = (d.data ?? []).filter((c) => c.status === 'warning').length;
  return (
    <Screen>
      {d.error ? <Banner kind="error">{d.error}</Banner> : null}
      {d.loading && !d.data ? <Loading /> : null}
      {d.data ? (
        <Card>
          <Subtitle>Contrôles de cohérence</Subtitle>
          {issues === 0 ? <Banner kind="success">Aucune incohérence détectée.</Banner> : <Banner kind="warning">{issues} point(s) à vérifier : les chiffres concernés peuvent être incomplets.</Banner>}
          {d.data.map((c) => (
            <ListItem key={c.code} title={c.label} subtitle={c.count ? `Exemples : ${c.samples.slice(0, 5).join(', ')}` : null}
              right={<Tag label={c.count ? String(c.count) : 'OK'} tone={c.count ? 'warning' : 'success'} />} />
          ))}
        </Card>
      ) : null}
      <Card>
        <Subtitle>Statut des chiffres</Subtitle>
        {DATA_STATUSES.map((s) => <Muted key={s.value}>• {s.label}</Muted>)}
        <Note>Confirmé : opérations validées. Estimé : calculé avec des données encore ouvertes (lot non clôturé, taux de change). Provisoire : pas encore synchronisé. Incomplet : une donnée manque. Non disponible : aucune valeur n’est inventée.</Note>
      </Card>
    </Screen>
  );
}
