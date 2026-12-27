import { dec, LOT_COST_CATEGORIES, lotCostPerDryKg, lotIsOpen, type CurrencyCode, type LotCostCategory } from '@cacao/core';
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { CancelEntry, entryTag, lotLabel } from '../../../drying/components';
import { addCost, getLot, listAllocations, listEntries } from '../../../drying/store';
import { rpc } from '../../../lib/api';
import { useRemote } from '../../../lib/use-remote';
import { today, useLocal } from '../../../purchases/refs';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate, formatKg, formatPrice, parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface ServerCost { currency: CurrencyCode; purchase_cost: string; other_costs: string; total: string; per_dry_kg: string | null }

/** Coûts du lot et coût du kilogramme sec (Prompt 5 §12), sans double comptabilisation. */
export default function CostsScreen() {
  const { lot: lotId } = useLocalSearchParams<{ lot: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can, active } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const lot = useLocal((d) => getLot(d, lotId), null, [lotId]);
  const allocations = useLocal((d) => listAllocations(d, lotId), [], [lotId]);
  const entries = useLocal((d) => listEntries(d, lotId, 'cost'), [], [lotId]);
  const load = useCallback(() => (isOnline && lot?.sync_state === 'synced' ? rpc<ServerCost[]>('lot_cost_summary', { p_lot: lotId }) : Promise.resolve(null)),
    [isOnline, lot?.sync_state, lotId]);
  const server = useRemote(load, null);
  const [f, setF] = useState({ category: 'transport' as LotCostCategory, amount: '', currency: active.default_currency as CurrencyCode, description: '', date: today() });
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  if (!lot) return <Loading />;

  const activeAllocs = allocations.filter((a) => a.status === 'active');
  const missingPrice = activeAllocs.some((a) => !a.unit_price);
  const activeCosts = entries.filter((e) => e.status === 'active' && e.op_status !== 'rejected');
  let local: ReturnType<typeof lotCostPerDryKg> = [];
  try {
    local = lotCostPerDryKg({
      allocations: activeAllocs.filter((a) => a.unit_price && a.currency).map((a) => ({ quantityKg: a.quantity_kg, unitPrice: a.unit_price ?? '0', currency: a.currency ?? 'USD' })),
      costs: activeCosts.map((c) => ({ amount: c.amount ?? '0', currency: c.currency ?? 'USD' })),
      dryKg: lot.final_kg,
    });
  } catch {
    local = [];
  }
  const lines = server.data && activeCosts.every((c) => c.sync_state === 'synced')
    ? server.data.map((s) => ({ currency: s.currency, purchaseCost: s.purchase_cost, otherCosts: s.other_costs, total: s.total, perDryKg: s.per_dry_kg }))
    : local;
  const source = lines === local ? 'calcul local' : 'calcul du serveur';

  async function save() {
    setMessage(null);
    const amount = parseAmount(f.amount);
    if (!amount || dec(amount).lte(0)) return setMessage({ kind: 'error', text: 'Montant positif requis (2 décimales max.).' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return setMessage({ kind: 'error', text: 'Date au format AAAA-MM-JJ.' });
    if (!deviceId || !lot) return;
    try {
      await addCost(db, { companyId, userId, deviceId }, lot, { category: f.category, amount, currency: f.currency, description: f.description, date: f.date });
      notifyChange();
      setF({ ...f, amount: '', description: '' });
      setMessage({ kind: 'success', text: 'Coût affecté au lot.' });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Coût du kg sec — lot {lot.number ?? 'provisoire'}</Title>
        <Muted>Coût du kilogramme sec = coût total attribuable au lot / poids sec obtenu ({lot.final_kg ? formatKg(lot.final_kg) : 'poids sec à mesurer'}). Source : {source}.</Muted>
        {lines.map((l) => (
          <View key={l.currency}>
            <Subtitle>En {l.currency === 'CDF' ? 'FC' : 'USD'}</Subtitle>
            <StatRow>
              <Stat label="Part des achats" value={formatAmount(l.purchaseCost, l.currency)} />
              <Stat label="Autres coûts du lot" value={formatAmount(l.otherCosts, l.currency)} />
            </StatRow>
            <StatRow>
              <Stat label="Coût total" value={formatAmount(l.total, l.currency)} tone="info" />
              <Stat label="Coût par kg sec" value={l.perDryKg ? formatPrice(l.perDryKg, l.currency) : 'Poids sec à mesurer'} tone={l.perDryKg ? 'success' : 'neutral'} />
            </StatRow>
          </View>
        ))}
        {lines.length === 0 ? <Muted>Aucun coût pour l’instant.</Muted> : null}
        {lines.length > 1 ? <Muted>Les coûts en USD et en FC sont présentés séparément (aucune conversion implicite).</Muted> : null}
        {missingPrice && lines === local ? <Banner kind="info">Le prix de certains achats n’est pas disponible hors connexion : synchronisez pour le calcul complet.</Banner> : null}
        <Muted>Méthode d’affectation : chaque achat compte pour la quantité apportée × son prix unitaire. Un achat réparti sur plusieurs lots n’est donc compté qu’une fois au total. Le prix d’achat ne se saisit jamais ici, ce qui évite toute double comptabilisation.</Muted>
      </Card>

      {lotIsOpen(lot.status) && can('drying.costs') ? (
        <Card>
          <Subtitle>Affecter un coût au lot</Subtitle>
          <Choice value={f.category} onChange={(v) => setF({ ...f, category: v })} options={LOT_COST_CATEGORIES.map((c) => ({ ...c }))} />
          <Field label="Montant" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v })} keyboardType="decimal-pad" />
          <Choice value={f.currency} onChange={(v) => setF({ ...f, currency: v })} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
          <Field label="Date (AAAA-MM-JJ)" value={f.date} onChangeText={(v) => setF({ ...f, date: v })} />
          <Field label="Description" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} placeholder="Ex. camion Beni → dépôt" />
          <Button label="Enregistrer le coût" onPress={() => void save()} />
        </Card>
      ) : null}

      <Card>
        <Subtitle>Coûts affectés ({entries.length})</Subtitle>
        {[...entries].reverse().map((e) => {
          const tag = entryTag(e);
          return (
            <View key={e.id}>
              <ListItem title={`${formatAmount(e.amount, e.currency)} · ${lotLabel.cost(e.kind)}`}
                        subtitle={`${formatDate(e.at)}${e.text ? ` · ${e.text}` : ''}${e.status === 'cancelled' ? ` · ANNULÉ (${e.cancel_reason ?? ''})` : ''}`}
                        right={tag ? <Tag label={tag.label.slice(0, 18)} tone={tag.tone} /> : undefined} />
              {can('drying.costs') && lotIsOpen(lot.status) ? <CancelEntry entry={e} kind="cost" onDone={(t) => setMessage({ kind: 'success', text: t })} /> : null}
            </View>
          );
        })}
        {entries.length === 0 ? <Muted>Aucun coût affecté.</Muted> : null}
      </Card>
    </Screen>
  );
}
