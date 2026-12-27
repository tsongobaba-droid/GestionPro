import { DATA_REQUEST_STATUSES, DATA_REQUEST_TYPES, type DataRequestType } from '@cacao/core';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Chips, todayIso } from '../../../analytics/components';
import { useActiveCompany } from '../../../auth/session-context';
import { RemoteState, useAction, useRpc } from '../../../billing/components';
import { rpc } from '../../../lib/api';
import type { CompanySecurity } from '../../../security/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../../ui/components';
import { formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Start { company: unknown; members: unknown; exported_at: string; tables: { table: string; rows: number }[] }

/** Mes données (Prompt 14 §13) : export complet, correction, fermeture, suppression. Réservé au propriétaire. */
export default function MyDataScreen() {
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const remote = useRpc<CompanySecurity>('company_security', { p_company: companyId });
  if (!isOnline || !remote.data) return <RemoteState remote={remote} />;
  if (!remote.data.is_owner) return <Screen><Banner kind="info">Réservé au propriétaire de l’entreprise.</Banner></Screen>;
  return (
    <Screen>
      <Export companyId={companyId} />
      <Request companyId={companyId} name={active.company_name} reload={remote.reload} s={remote.data} />
    </Screen>
  );
}

function Export({ companyId }: { companyId: string }) {
  const [progress, setProgress] = useState<string | null>(null);
  const act = useAction();
  const run = () => act.run(async () => {
    const start = await rpc<Start>('company_export_start', { p_company: companyId });
    const data: Record<string, unknown[]> = {};
    for (const [i, t] of start.tables.entries()) {
      setProgress(`Table ${i + 1} sur ${start.tables.length}…`);
      const rows: unknown[] = [];
      for (;;) {
        const part = await rpc<unknown[]>('company_export_table', { p_company: companyId, p_table: t.table, p_offset: rows.length });
        rows.push(...part);
        if (part.length < 500) break;
      }
      if (rows.length < t.rows) throw new Error(`Export incomplet (${t.table}). Réessayez.`);
      data[t.table] = rows;
    }
    const file = new File(Paths.cache, `cacao-profit-export-${todayIso()}.json`);
    file.create({ overwrite: true });
    await file.write(JSON.stringify({ exported_at: start.exported_at, company: start.company, members: start.members, data }, null, 1));
    try {
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Export de mes données' });
    } finally {
      file.delete(); // la copie complète ne reste pas sur le téléphone
    }
  }, 'Export terminé. Gardez ce fichier en lieu sûr : il contient toutes vos données.').then(() => setProgress(null));
  return (
    <Card>
      <Subtitle>📦 Exporter toutes mes données</Subtitle>
      <Muted>Un fichier avec toutes les opérations de l’entreprise, lisible par un informaticien. Pour Excel ou PDF, utilisez les rapports de chaque module. Maximum 5 exports par jour, chaque export est journalisé.</Muted>
      {progress ? <Banner kind="info">{progress}</Banner> : null}
      {act.banner}
      <Button label="Exporter" onPress={() => void run()} loading={act.busy} />
    </Card>
  );
}

function Request({ companyId, name, reload, s }: { companyId: string; name: string; reload: () => void; s: CompanySecurity }) {
  const [type, setType] = useState<DataRequestType>('correction');
  const [details, setDetails] = useState('');
  const [confirm, setConfirm] = useState('');
  const act = useAction(reload);
  const strong = type !== 'correction';
  return (
    <>
      <Card>
        <Subtitle>Faire une demande</Subtitle>
        <Chips options={(Object.keys(DATA_REQUEST_TYPES) as DataRequestType[]).map((k) => ({ value: k, label: DATA_REQUEST_TYPES[k] }))} value={type} onChange={setType} />
        {type === 'closure' ? <Banner kind="warning">Après examen, l’espace passe en consultation seule. Les données sont conservées.</Banner> : null}
        {type === 'deletion' ? <Banner kind="warning">Exportez d’abord vos données. KING TECH vérifie les obligations légales : certains documents financiers doivent être conservés. Rien n’est supprimé automatiquement.</Banner> : null}
        <Field label="Expliquez votre demande" value={details} onChangeText={setDetails} multiline maxLength={2000} />
        {strong ? <Field label={`Pour confirmer, écrivez : ${name}`} value={confirm} onChangeText={setConfirm} /> : null}
        {act.banner}
        <Button label="Envoyer la demande" loading={act.busy} disabled={details.trim().length < 3 || (strong && confirm.trim() !== name.trim())}
                onPress={() => void act.run(() => rpc('data_request_create', { p_company: companyId, p_type: type, p_details: details, p_confirm_name: confirm || null })).then((ok) => { if (ok) { setDetails(''); setConfirm(''); } })} />
      </Card>
      <Card>
        <Subtitle>Mes demandes</Subtitle>
        {s.requests.length === 0 ? <Muted>Aucune demande.</Muted> : null}
        {s.requests.map((r) => (
          <Card key={r.id}>
            <ListItem title={`${r.number} · ${DATA_REQUEST_TYPES[r.type]}`} subtitle={`${formatDate(r.created_at)} · ${r.details}${r.answer ? `\nRéponse : ${r.answer}` : ''}`} right={<Tag label={DATA_REQUEST_STATUSES[r.status]} />} />
            {r.status === 'submitted' || r.status === 'in_review' ? <Button label="Annuler cette demande" variant="link" disabled={act.busy} onPress={() => void act.run(() => rpc('data_request_cancel', { p_company: companyId, p_id: r.id }))} /> : null}
          </Card>
        ))}
      </Card>
    </>
  );
}
