import { dec, stockValue, type CurrencyCode } from '@cacao/core';
import { useActiveCompany } from '../../../auth/session-context';
import { CacheAge, sumLevels, useStockData } from '../../../stock/components';
import { Banner, Card, ListItem, Muted, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatAmount, formatKg } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const STAGES = [
  { key: 'wet', label: 'Cacao humide', levels: ['wet'] as const },
  { key: 'wet', label: 'En séchage (coût d’achat)', levels: ['drying'] as const },
  { key: 'dry', label: 'Cacao sec', levels: ['dry'] as const },
];

/** Valorisation du stock (Prompt 6 §10) : coût moyen pondéré, séparé par devise d'origine. */
export default function ValuationScreen() {
  const { companyId, can } = useActiveCompany();
  const s = useStockData(companyId);
  if (!can('stock.value')) return <Screen><Banner kind="error">Permission « stock.value » requise.</Banner></Screen>;
  const value = s.overview?.value;
  const perKg = (stage: string) => {
    const out: Partial<Record<CurrencyCode, string>> = {};
    for (const [k, v] of Object.entries(value?.per_kg ?? {})) {
      const [st, cur] = k.split(':');
      if (st === stage) out[cur as CurrencyCode] = v;
    }
    return out;
  };

  const rows = (levels: { wet: string; drying: string; dry: string }) => STAGES.map((st) => {
    const kg = levels[st.levels[0]];
    return { label: st.label, kg, per: perKg(st.key), value: stockValue(kg, perKg(st.key)) };
  });
  const total = rows(sumLevels(s.depots));
  const totals: Partial<Record<CurrencyCode, string>> = {};
  for (const r of total) for (const [c, v] of Object.entries(r.value) as [CurrencyCode, string][]) totals[c] = dec(totals[c] ?? '0').plus(dec(v)).toFixed(2);

  return (
    <Screen>
      <Card>
        <Title>Valeur du stock</Title>
        <StatRow>
          {Object.entries(totals).map(([c, v]) => <Stat key={c} label={`Valeur totale (${c === 'CDF' ? 'FC' : c})`} value={formatAmount(v, c)} tone="success" />)}
          {Object.keys(totals).length === 0 ? <Stat label="Valeur totale" value="—" /> : null}
        </StatRow>
        <Muted>{value?.method ?? 'Synchronisez pour calculer la valeur.'}</Muted>
        <Muted>Montants en USD et en FC affichés séparément : aucune conversion n’est faite.</Muted>
        <CacheAge at={s.at} />
      </Card>
      <Card>
        <Subtitle>Par état</Subtitle>
        {total.map((r) => (
          <ListItem key={r.label} title={`${r.label} · ${formatKg(r.kg)}`}
                    subtitle={Object.keys(r.per).length
                      ? Object.entries(r.per).map(([c, v]) => `${formatAmount(v, c)}/kg → ${formatAmount(r.value[c as CurrencyCode], c)}`).join(' · ')
                      : 'Coût inconnu (aucun achat ou lot valorisé)'} />
        ))}
        <Muted>Le cacao sec reprend le coût complet des lots (achats + frais de séchage + transports affectés), divisé par le poids sec obtenu.</Muted>
      </Card>
      <Card>
        <Subtitle>Par dépôt</Subtitle>
        {s.depots.map((d) => {
          const v: Partial<Record<CurrencyCode, string>> = {};
          for (const r of rows(d)) for (const [c, x] of Object.entries(r.value) as [CurrencyCode, string][]) v[c] = dec(v[c] ?? '0').plus(dec(x)).toFixed(2);
          return <ListItem key={d.depot_id} title={d.name} subtitle={Object.entries(v).map(([c, x]) => formatAmount(x, c)).join(' + ') || '—'} />;
        })}
      </Card>
      {value ? <Muted>Base : {value.purchases} achat(s) entrés et {value.lots} lot(s) séchés.</Muted> : null}
    </Screen>
  );
}
