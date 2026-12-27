import { rankOpportunities, simulatePurchase, type RiskLevel } from '@cacao/core';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import {
  amount, Availability, Chips, CURRENCIES, Explain, NumField, RiskTag, Row, toNum, useIntelContext, useSaveSimulation, type Cur,
} from '../../../intelligence/components';
import { Banner, Button, Card, Choice, Screen, Subtitle, Tag } from '../../../ui/components';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

type Offer = { id: string; wet: string; moisture: string; price: string; costs: string; quality: string; risk: string };
const blank = (id: string): Offer => ({ id, wet: '', moisture: '', price: '', costs: '', quality: '', risk: '' });
const WEIGHTS = [{ value: '0', label: '0' }, { value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }] as const;
type W = (typeof WEIGHTS)[number]['value'];

/** Comparateur d'opportunités A / B / C (Prompt 11 §12), pondérations choisies par l'utilisateur — hors connexion. */
export default function OpportunitiesScreen() {
  const { active } = useActiveCompany();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { ctx } = useIntelContext(currency);
  const [sale, setSale] = useState('');
  const [offers, setOffers] = useState<Offer[]>([blank('A'), blank('B'), blank('C')]);
  const [open, setOpen] = useState('A');
  const [w, setW] = useState<Record<'profit' | 'risk' | 'cash' | 'quality', W>>({ profit: '3', risk: '2', cash: '1', quality: '1' });
  const [saved, setSaved] = useState(false);
  const save = useSaveSimulation();
  const set = (k: keyof Offer) => (v: string) => setOffers((l) => l.map((o) => (o.id === open ? { ...o, [k]: v } : o)));
  const cur = offers.find((o) => o.id === open) ?? offers[0] ?? blank('A');
  const filled = offers.filter((o) => toNum(o.wet) && toNum(o.moisture) && toNum(o.price));
  const sims = filled.flatMap((o) => { try { return [{ o, s: simulatePurchase({ wetKg: toNum(o.wet) as string, moisturePct: toNum(o.moisture) as string, targetMoisturePct: '8',
    unitPrice: toNum(o.price) as string, costs: { other: toNum(o.costs) }, salePrice: toNum(sale), yieldFactor: ctx?.correction.factor ?? null }) }]; } catch { return []; } });
  const ranking = rankOpportunities(sims.map(({ o, s }) => ({ id: o.id, profit: s.profit, risk: (o.risk || null) as RiskLevel | null, cashNeed: s.totalCost,
    quality: (o.quality || null) as 'bonne' | 'moyenne' | 'mauvaise' | null })), { profit: Number(w.profit), risk: Number(w.risk), cash: Number(w.cash), quality: Number(w.quality) });
  const sorted = [...ranking].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return (
    <Screen>
      <Card>
        <Availability offline />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <NumField label="Prix de vente prévu du kg sec (commun)" value={sale} onChange={setSale} hint={ctx?.avg_sale_price_90d ?? undefined} />
        <Chips options={offers.map((o) => ({ value: o.id, label: `Offre ${o.id}` }))} value={open} onChange={setOpen} />
        <Subtitle>Offre {cur.id}</Subtitle>
        <NumField label="Quantité humide (kg)" value={cur.wet} onChange={set('wet')} />
        <NumField label="Humidité (%)" value={cur.moisture} onChange={set('moisture')} />
        <NumField label="Prix d’achat (/kg)" value={cur.price} onChange={set('price')} />
        <NumField label="Frais" value={cur.costs} onChange={set('costs')} />
        <Choice options={[{ value: '', label: 'Qualité inconnue' }, { value: 'bonne', label: 'Bonne' }, { value: 'moyenne', label: 'Moyenne' }, { value: 'mauvaise', label: 'Mauvaise' }]}
          value={cur.quality} onChange={set('quality')} />
        <Choice options={[{ value: '', label: 'Risque non évalué' }, { value: 'low', label: 'Risque faible' }, { value: 'moderate', label: 'Risque modéré' },
          { value: 'high', label: 'Risque élevé' }, { value: 'very_high', label: 'Risque très élevé' }]} value={cur.risk} onChange={set('risk')} />
      </Card>
      <Card>
        <Subtitle>Vos priorités (0 = ignorer, 3 = très important)</Subtitle>
        {(['profit', 'risk', 'cash', 'quality'] as const).map((k) => (
          <View key={k}>
            <Text style={{ color: colors.text }}>{{ profit: 'Bénéfice', risk: 'Faible risque', cash: 'Peu de trésorerie', quality: 'Qualité' }[k]}</Text>
            <Chips options={WEIGHTS} value={w[k]} onChange={(v) => setW((p) => ({ ...p, [k]: v }))} />
          </View>
        ))}
      </Card>
      {sorted.length ? (
        <>
          {sorted.map((r) => {
            const x = sims.find((s) => s.o.id === r.id);
            return (
              <Card key={r.id}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '800', color: colors.cacao, fontSize: 16 }}>Offre {r.id}</Text>
                  <Tag label={r.rank === 1 ? `🥇 ${r.score} / 100` : `${r.rank ?? '—'}e · ${r.score ?? '—'} / 100`} tone={r.rank === 1 ? 'success' : 'neutral'} />
                </View>
                <Row label="Bénéfice prévu" value={amount(x?.s.profit, currency)} />
                <Row label="Trésorerie nécessaire" value={amount(x?.s.totalCost, currency)} />
                <RiskTag level={(x?.o.risk || null) as RiskLevel | null} />
                {r.missing.length ? <Explain>Données manquantes : {r.missing.join(', ')} (comptées comme neutres ou nulles).</Explain> : null}
              </Card>
            );
          })}
          <Card>
            <Explain>Score = moyenne pondérée de vos priorités (chaque critère ramené entre 0 et 100). Le classement aide à choisir ; la décision vous appartient.</Explain>
            <Button label="💾 Enregistrer la comparaison" variant="secondary" onPress={() => void save({ kind: 'opportunities', currency, sale_price: toNum(sale),
              predicted_profit: sims.find((s) => s.o.id === sorted[0]?.id)?.s.profit ?? null, inputs: { offers, weights: w, sale, currency }, results: { ranking } }).then(() => setSaved(true))} />
            {saved ? <Banner kind="success">Enregistré (envoi à la prochaine synchronisation).</Banner> : null}
          </Card>
        </>
      ) : <Banner kind="info">Remplissez au moins une offre (quantité, humidité, prix).</Banner>}
    </Screen>
  );
}
