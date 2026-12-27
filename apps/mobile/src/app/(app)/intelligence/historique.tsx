import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { amount, Availability, Explain, kgs, pcts, Row, unitPrice } from '../../../intelligence/components';
import {
  DECISIONS, intelOp, KIND_LABELS, listPendingIntelOps, SIMULATION_COLUMNS, type Simulation, type SimulationDecision, type SimulationKind,
} from '../../../intelligence/store';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { supabase } from '../../../lib/supabase';
import { useLocal, useRefs } from '../../../purchases/refs';
import { listPurchases } from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Loading, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Accuracy {
  simulations: { id: string; number: string; purchase: string; currency: string; predicted_price: string | null; real_price: string | null; predicted_dry_kg: string | null;
    real_dry_kg: string | null; dry_gap_pct: string | null; predicted_cost_per_kg: string | null; real_cost_per_kg: string | null; status: 'pending' | 'compared' }[];
  mean_abs_dry_gap_pct: string | null; note: string;
}
const decisionLabel = (d: string) => DECISIONS.find((x) => x.value === d)?.label ?? d;

/** Historique des simulations (Prompt 11 §15) : décision, lien avec l'achat réel et précision des prévisions. */
export default function SimulationHistory() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { isOnline, version, notifyChange } = useSync();
  const { zoneName } = useRefs(companyId);
  const pending = useLocal((d) => listPendingIntelOps(d, companyId, userId), [], [companyId, userId, version]);
  const purchases = useLocal((d) => listPurchases(d, companyId), [], [companyId]);
  const load = useCallback(async () => {
    void version;
    const s = await supabase.from('simulations').select(SIMULATION_COLUMNS).eq('company_id', companyId).order('created_at', { ascending: false }).limit(100);
    if (s.error) throw s.error;
    const a = await rpc<Accuracy>('simulation_accuracy', { p_company: companyId });
    return { sims: (s.data ?? []) as unknown as Simulation[], acc: a };
  }, [companyId, version]);
  const remote = useRemote(load, null as { sims: Simulation[]; acc: Accuracy } | null);
  const [open, setOpen] = useState<string | null>(null);
  const [decision, setDecision] = useState<SimulationDecision>('pending');
  const [purchase, setPurchase] = useState('');
  const [shared, setShared] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  function edit(s: Simulation) {
    setOpen(open === s.id ? null : s.id);
    setDecision(s.decision);
    setPurchase(s.purchase_id ?? '');
    setShared(s.shared);
    setMsg(null);
  }
  async function saveDecision(s: Simulation) {
    await intelOp(db, { companyId, userId, deviceId: deviceId ?? '' }, 'simulation.decision', { simulation_id: s.id, decision, purchase_id: purchase || null, shared });
    notifyChange();
    setMsg('Décision enregistrée (envoi à la prochaine synchronisation).');
  }

  const sims = remote.data?.sims ?? [];
  const acc = remote.data?.acc;
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Explain>Vos simulations sont privées. Vous pouvez en partager une avec l’équipe. Reliez-la à l’achat réel pour mesurer la précision des prévisions.</Explain>
      </Card>
      {pending.length ? (
        <Card>
          <Subtitle>Sur ce téléphone, pas encore envoyées ({pending.length})</Subtitle>
          {pending.map((p) => (
            <View key={p.id} style={{ paddingVertical: 4 }}>
              <Text style={{ color: colors.text }}>{p.type === 'simulation.save' ? KIND_LABELS[(p.payload.kind as SimulationKind) ?? 'purchase'] : 'Décision'} · {new Date(p.created_at).toLocaleString('fr-FR')}</Text>
              <Tag label={p.status === 'rejected' ? `Refusée : ${p.server_message ?? ''}` : 'En attente d’envoi'} tone={p.status === 'rejected' ? 'danger' : 'warning'} />
            </View>
          ))}
        </Card>
      ) : null}
      {!isOnline ? <Banner kind="info">Hors connexion : l’historique enregistré sur le serveur s’affichera au retour d’Internet.</Banner> : null}
      {remote.error && isOnline ? <Banner kind="error">{remote.error}</Banner> : null}
      {remote.loading && !remote.data && isOnline ? <Loading /> : null}
      {acc && acc.simulations.length ? (
        <Card>
          <Subtitle>Précision des prévisions</Subtitle>
          <Row label="Écart moyen sur le poids sec" value={pcts(acc.mean_abs_dry_gap_pct)} strong />
          {acc.simulations.map((a) => (
            <View key={a.id} style={{ paddingVertical: 4 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>{a.number} → achat {a.purchase}</Text>
              {a.status === 'compared' ? (
                <>
                  <Row label="Kg secs prévus · réels" value={`${kgs(a.predicted_dry_kg)} · ${kgs(a.real_dry_kg)} (${pcts(a.dry_gap_pct)})`} />
                  <Row label="Coût/kg sec prévu · réel" value={`${unitPrice(a.predicted_cost_per_kg, a.currency)} · ${unitPrice(a.real_cost_per_kg, a.currency)}`} />
                </>
              ) : <Explain>En attente : le lot de cet achat n’est pas encore pesé après séchage.</Explain>}
            </View>
          ))}
          <Explain>{acc.note}</Explain>
        </Card>
      ) : null}
      {remote.data && !sims.length ? <Banner kind="info">Aucune simulation enregistrée.</Banner> : null}
      {sims.map((s) => (
        <Card key={s.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.cacao, fontWeight: '800' }}>{s.number} · {KIND_LABELS[s.kind]}</Text>
            <Tag label={decisionLabel(s.decision)} tone={s.decision === 'bought' ? 'success' : s.decision === 'refused' ? 'danger' : 'neutral'} />
          </View>
          {s.title ? <Text style={{ color: colors.text }}>{s.title}</Text> : null}
          <Row label="Date · zone" value={`${new Date(s.created_at).toLocaleDateString('fr-FR')} · ${zoneName(s.zone_id)}`} />
          {s.quantity_kg ? <Row label="Quantité · humidité" value={`${kgs(s.quantity_kg)} · ${pcts(s.moisture_pct)}`} /> : null}
          {s.unit_price && s.currency ? <Row label="Prix d’achat" value={unitPrice(s.unit_price, s.currency)} /> : null}
          {s.costs_total && s.currency ? <Row label="Frais" value={amount(s.costs_total, s.currency)} /> : null}
          {s.sale_price && s.currency ? <Row label="Prix de vente" value={unitPrice(s.sale_price, s.currency)} /> : null}
          {s.yield_pct ? <Row label="Rendement utilisé" value={`${pcts(s.yield_pct)} (${s.yield_source === 'corrected' ? 'corrigé' : 'théorique'})`} /> : null}
          {s.predicted_profit && s.currency ? <Row label="Bénéfice prévu" value={amount(s.predicted_profit, s.currency)} strong /> : null}
          {s.shared ? <Tag label="Partagée avec l’équipe" tone="info" /> : null}
          {s.created_by === userId ? <Button label={open === s.id ? 'Fermer' : 'Décision et achat réel'} variant="link" onPress={() => edit(s)} /> : null}
          {open === s.id ? (
            <View>
              <Choice options={DECISIONS} value={decision} onChange={setDecision} />
              <Choice options={[{ value: '', label: 'Aucun achat relié' }, ...purchases.slice(0, 20).map((p) => ({ value: p.id, label: `${p.number ?? 'Achat'} · ${p.net_kg} kg · ${p.unit_price} ${p.currency}` }))]}
                value={purchase} onChange={setPurchase} />
              <Toggle label="Partager avec l’équipe" value={shared} onChange={setShared} />
              <Button label="Enregistrer" onPress={() => void saveDecision(s)} />
              {msg ? <Banner kind="success">{msg}</Banner> : null}
            </View>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
