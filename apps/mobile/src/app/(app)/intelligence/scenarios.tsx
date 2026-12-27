import { compareScenarios, type ScenarioResult } from '@cacao/core';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { BarChart } from '../../../analytics/components';
import {
  amount, Availability, Chips, CURRENCIES, Explain, kgs, NumField, pcts, Row, toNum, unitPrice, useIntelContext, useSaveSimulation, type Cur,
} from '../../../intelligence/components';
import { Banner, Button, Card, Screen, Subtitle, Tag } from '../../../ui/components';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Sc = { name: string; wet: string; moisture: string; price: string; costs: string; sale: string };
const empty = (name: string): Sc => ({ name, wet: '', moisture: '', price: '', costs: '', sale: '' });

/** Simulation de plusieurs scénarios A / B / C (Prompt 11 §3) — hors connexion, enregistrable. */
export default function ScenariosScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx } = useIntelContext(currency);
  const [target, setTarget] = useState('8');
  const [list, setList] = useState<Sc[]>([empty('A'), empty('B'), empty('C')]);
  const [open, setOpen] = useState('A');
  const [saved, setSaved] = useState(false);
  const save = useSaveSimulation();
  const set = (k: keyof Sc) => (v: string) => setList((l) => l.map((s) => (s.name === open ? { ...s, [k]: v } : s)));
  const cur = list.find((s) => s.name === open) ?? list[0] ?? empty('A');
  const complete = list.filter((s) => toNum(s.wet) && toNum(s.moisture) && toNum(s.price));
  let res: ScenarioResult[] = [];
  let error: string | null = null;
  try {
    res = compareScenarios(complete.map((s) => ({ name: s.name, wetKg: toNum(s.wet) as string, moisturePct: toNum(s.moisture) as string, targetMoisturePct: toNum(target) ?? '8',
      unitPrice: toNum(s.price) as string, costs: { other: toNum(s.costs) }, salePrice: toNum(s.sale), yieldFactor: ctx?.correction.factor ?? null })));
  } catch (e) { error = e instanceof Error ? e.message : String(e); }
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Humidité cible commune (%)" value={target} onChange={setTarget} />
        <Chips options={list.map((s) => ({ value: s.name, label: `Scénario ${s.name}` }))} value={open} onChange={setOpen} />
        <Subtitle>Scénario {cur.name}</Subtitle>
        <NumField label="Quantité humide (kg)" value={cur.wet} onChange={set('wet')} />
        <NumField label="Humidité (%)" value={cur.moisture} onChange={set('moisture')} />
        <NumField label="Prix d’achat (/kg)" value={cur.price} onChange={set('price')} />
        <NumField label="Frais (transport, séchage…)" value={cur.costs} onChange={set('costs')} />
        <NumField label="Prix de vente du kg sec" value={cur.sale} onChange={set('sale')} />
        {ctx?.correction.factor ? <Explain>Poids sec corrigé par votre historique (× {ctx.correction.factor}).</Explain> : <Explain>Poids sec théorique (historique insuffisant).</Explain>}
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {res.length ? (
        <>
          <Card>
            <Subtitle>Bénéfice par scénario</Subtitle>
            <BarChart bars={res.filter((r) => r.profit !== null).map((r) => ({ label: r.name, value: Number(r.profit), display: amount(r.profit, currency) }))} empty="Ajoutez un prix de vente pour comparer les bénéfices." />
          </Card>
          {res.map((r) => (
            <Card key={r.name}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: colors.cacao, fontSize: 16 }}>Scénario {r.name}</Text>
                {r.rank ? <Tag label={r.rank === 1 ? '🥇 Le plus rentable' : `${r.rank}e`} tone={r.rank === 1 ? 'success' : 'neutral'} /> : null}
              </View>
              <Row label="Poids sec" value={kgs(r.dryKgUsed)} />
              <Row label="Coût total" value={amount(r.totalCost, currency)} />
              <Row label="Coût du kg sec" value={unitPrice(r.costPerDryKg, currency)} />
              <Row label="Chiffre d’affaires" value={amount(r.revenue, currency)} />
              <Row label="Marge" value={amount(r.margin, currency)} />
              <Row label="Bénéfice" value={amount(r.profit, currency)} strong />
              <Row label="Rentabilité" value={pcts(r.profitPct)} />
            </Card>
          ))}
          <Card>
            <Button label="💾 Enregistrer ces scénarios" onPress={() => void save({ kind: 'scenarios', currency, target_moisture: toNum(target),
              predicted_profit: res.find((r) => r.rank === 1)?.profit ?? null, inputs: { scenarios: list, target, currency }, results: { scenarios: res } }).then(() => setSaved(true))} />
            {saved ? <Banner kind="success">Scénarios enregistrés sur ce téléphone (envoi à la prochaine synchronisation).</Banner> : null}
          </Card>
        </>
      ) : <Banner kind="info">Remplissez au moins la quantité, l’humidité et le prix d’un scénario.</Banner>}
    </Screen>
  );
}
