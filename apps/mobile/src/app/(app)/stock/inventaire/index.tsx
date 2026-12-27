import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../../auth/session-context';
import { errorText, rpc } from '../../../../lib/api';
import { CacheAge, PendingList, stockLabel, useStockData } from '../../../../stock/components';
import { useSync } from '../../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag } from '../../../../ui/components';
import { formatDateTime, formatKg } from '../../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../../ui/error-screen';

/** Inventaires physiques (Prompt 6 §5) : le stock n'est corrigé qu'après validation par un responsable. */
export default function InventoriesScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const s = useStockData(companyId);
  const [decide, setDecide] = useState<{ id: string; reason: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const name = (id: string) => s.depots.find((d) => d.depot_id === id)?.name ?? '—';

  async function run(id: string, approve: boolean, reason: string | null) {
    try {
      await rpc('decide_inventory', { p_inventory: id, p_approve: approve, p_reason: reason });
      setDecide(null);
      setMessage({ kind: 'success', text: approve ? 'Inventaire validé : les écarts ont été régularisés.' : 'Inventaire refusé.' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        {can('stock.inventory') ? <Button label="Nouvel inventaire" onPress={() => router.push('/stock/inventaire/nouveau')} /> : null}
        <Muted>Le comptage enregistre l’écart ; le stock n’est corrigé qu’à la validation (permission stock.validate).</Muted>
        <CacheAge at={s.at} />
      </Card>
      <PendingList ops={s.pending} filter={(op) => op.type === 'inventory.create'} />
      <Card>
        <Subtitle>Inventaires ({s.inventories.length})</Subtitle>
        {s.inventories.map((inv) => (
          <View key={inv.id} style={{ gap: 4 }}>
            <ListItem title={`${inv.number} · ${name(inv.depot_id)}`} subtitle={`Compté le ${formatDateTime(inv.counted_at)}${inv.decision_reason ? ` · ${inv.decision_reason}` : ''}`}
                      right={<Tag label={inv.status === 'submitted' ? 'À valider' : inv.status === 'validated' ? 'Validé' : 'Refusé'}
                                  tone={inv.status === 'submitted' ? 'warning' : inv.status === 'validated' ? 'success' : 'danger'} />} />
            {inv.lines.map((l) => (
              <Muted key={l.state}>
                {stockLabel.state(l.state)} : théorique {formatKg(l.theoretical_kg)} · compté {formatKg(l.counted_kg)} · écart {Number(l.gap_kg) > 0 ? '+' : ''}{formatKg(l.gap_kg)}{l.justification ? ` (${l.justification})` : ''}
              </Muted>
            ))}
            {inv.status === 'submitted' && can('stock.validate') && isOnline ? (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Button label="Valider" onPress={() => void run(inv.id, true, null)} />
                <Button label="Refuser" variant="secondary" onPress={() => setDecide({ id: inv.id, reason: '' })} />
              </View>
            ) : null}
            {decide?.id === inv.id ? (
              <>
                <Field label="Motif du refus" value={decide.reason} onChangeText={(v) => setDecide({ id: inv.id, reason: v })} />
                <Button label="Confirmer le refus" variant="secondary" disabled={decide.reason.trim().length < 3} onPress={() => void run(inv.id, false, decide.reason.trim())} />
              </>
            ) : null}
          </View>
        ))}
        {s.inventories.length === 0 ? <Muted>Aucun inventaire.</Muted> : null}
      </Card>
    </Screen>
  );
}
