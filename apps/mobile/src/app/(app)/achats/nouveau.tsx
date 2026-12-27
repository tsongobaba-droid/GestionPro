import {
  allocateAdvances, checkBudgetForPurchase, COCOA_QUALITIES, computePurchase, dec, evaluatePurchasePrice, PAYMENT_METHODS,
  PURCHASE_MODES, selectPriceRule, type CurrencyCode, type MaxPricePolicy, type PaymentMethod, type PriceRule, type PurchaseMode,
} from '@cacao/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { cacheKey } from '../../../db/cache';
import { useCached } from '../../../db/use-cached';
import { t } from '../../../i18n';
import { useLocal, useRefs } from '../../../purchases/refs';
import { createPurchase, listSuppliers, outstandingAdvances } from '../../../purchases/store';
import { kvGet, kvPut } from '../../../security/local';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, Screen, Stat, StatRow, Subtitle, Title, Toggle } from '../../../ui/components';
import { formatAmount, formatKg, formatPrice, parseAmount } from '../../../ui/format';
import type { ApprovalRow, BudgetRow } from '../index';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Formulaire d'achat de cacao (Prompt 4 §5-6) — rapide, utilisable sans Internet.
 * Tous les calculs sont refaits par le serveur à la synchronisation.
 */
export default function NewPurchaseScreen() {
  const tr = t();
  const params = useLocalSearchParams<{ supplier?: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, active, can } = useActiveCompany();
  const { notifyChange, isOnline } = useSync();
  const { activeZones, activeDepots, accounts } = useRefs(companyId);
  const rules = useCached<PriceRule[]>(cacheKey(companyId, 'price_rules'))?.value ?? [];
  const policy = useCached<MaxPricePolicy>(cacheKey(companyId, 'price_policy'))?.value ?? 'approval';
  const budgets = useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'))?.value ?? [];
  const approvals = useCached<ApprovalRow[]>(cacheKey(companyId, 'approvals'))?.value ?? [];
  const suppliers = useLocal((d) => listSuppliers(d, companyId), [], [companyId]).filter((s) => s.status === 'active');

  const [f, setF] = useState({
    supplierId: params.supplier ?? '', zoneId: '', depotId: '', mode: 'terrain' as PurchaseMode,
    grossKg: '', tareKg: '0', humidity: '', quality: 'bonne', impurities: false, qualityNotes: '',
    unitPrice: '', currency: active.default_currency as CurrencyCode, notes: '',
    useAdvances: true, payNow: '', method: 'especes' as PaymentMethod, methodLabel: '', reference: '', accountId: '',
    justification: '', approvalId: '',
  });
  const [details, setDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void kvGet<{ zoneId: string; depotId: string } | null>(db, `purchase:last:${companyId}:${userId}`, null).then((v) => {
      if (alive && v) setF((x) => (x.zoneId || x.depotId ? x : { ...x, ...v }));
    });
    return () => { alive = false; };
  }, [db, companyId, userId]);
  const set = <K extends keyof typeof f>(k: K) => (v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const advances = useLocal((d) => (f.supplierId ? outstandingAdvances(d, f.supplierId, f.currency) : Promise.resolve([])),
    [], [f.supplierId, f.currency]);

  const supplier = suppliers.find((s) => s.id === f.supplierId);
  const price = parseAmount(f.unitPrice, 4);
  const gross = parseAmount(f.grossKg, 3);
  const tare = parseAmount(f.tareKg || '0', 3);
  const humidity = f.humidity ? (parseAmount(f.humidity) ?? 'invalide') : null;

  // Contrôle du prix avec les règles de la zone (copie locale des prix autorisés).
  const rule = selectPriceRule(rules, { currency: f.currency, userId, roleId: active.role_id, zoneId: f.zoneId || null,
    date: new Date().toISOString().slice(0, 10) });
  const check = price ? evaluatePurchasePrice(price, rule, policy) : null;
  const usableApprovals = approvals.filter((a) => a.status === 'approved' && a.requested_by === userId && a.currency === f.currency
    && (a.zone_id ?? null) === (f.zoneId || null) && price !== null && dec(a.requested_price).gte(dec(price)));

  // Calcul de l'achat : poids net, montant, avances (les plus anciennes d'abord), paiement, solde.
  const base = gross && tare !== null && price ? computePurchase({ grossKg: gross, tareKg: tare, unitPrice: price, humidityPct: humidity }) : null;
  const allocations = base?.ok && f.useAdvances
    ? allocateAdvances(advances.map((a) => ({ id: a.id, remaining: a.remaining_amount, date: a.advance_date })), base.value.total)
    : [];
  const payNow = f.payNow ? parseAmount(f.payNow) : null;
  const calc = gross && price ? computePurchase({
    grossKg: gross, tareKg: tare ?? '', unitPrice: price, humidityPct: humidity,
    advances: allocations.map((a) => ({ amount: a.amount, remaining: advances.find((x) => x.id === a.advanceId)?.remaining_amount ?? '0' })),
    payments: payNow && !/^0(\.0+)?$/.test(payNow) ? [{ amount: payNow }] : [],
  }) : null;
  const myBudget = budgets.find((b) => b.buyer_id === userId && b.currency === f.currency);
  const budgetCheck = myBudget && payNow ? checkBudgetForPurchase(myBudget.remaining, payNow) : null;
  const dueAfterAdvances = calc?.ok ? dec(calc.value.total).minus(dec(calc.value.advanceApplied)).toFixed(2) : null;

  async function save() {
    setError(null);
    if (!supplier) return setError('Choisissez le fournisseur.');
    if (!calc) return setError('Indiquez le poids brut et le prix par kg.');
    if (!calc.ok) return setError(Object.values(calc.errors)[0] ?? 'Formulaire incomplet.');
    if (f.payNow && (!payNow)) return setError('Montant payé invalide.');
    if (check?.blocked) return setError('Prix supérieur au maximum autorisé : achat interdit par votre entreprise.');
    if (check?.requiresApproval && !f.approvalId && f.justification.trim().length < 3) {
      return setError('Prix au-dessus du maximum : indiquez une justification pour la demande d’approbation.');
    }
    if (!deviceId) return setError('Appareil non initialisé.');
    setBusy(true);
    try {
      const id = await createPurchase(db, { companyId, userId, deviceId }, {
        supplierId: supplier.id, zoneId: f.zoneId || null, depotId: f.depotId || null, mode: f.mode,
        purchasedAt: new Date().toISOString(), grossKg: gross ?? '', tareKg: tare ?? '0', humidityPct: humidity,
        quality: f.quality || null, impurities: f.impurities, qualityNotes: f.qualityNotes, unitPrice: price ?? '', currency: f.currency,
        notes: f.notes,
        advances: allocations.map((a) => ({ advanceId: a.advanceId, amount: a.amount,
          remaining: advances.find((x) => x.id === a.advanceId)?.remaining_amount ?? '0' })),
        payment: payNow && !/^0(\.0+)?$/.test(payNow) ? { amount: payNow, method: f.method, methodLabel: f.methodLabel,
          reference: f.reference, accountId: f.accountId || null } : null,
        justification: f.justification, approvalId: f.approvalId || null,
        priceLevel: check?.level ?? 'no_rule', indicativePrice: check?.indicativePrice ?? null, maxPrice: check?.maxPrice ?? null,
        requiresApproval: check?.requiresApproval ?? false,
      });
      await kvPut(db, `purchase:last:${companyId}:${userId}`, { zoneId: f.zoneId, depotId: f.depotId });
      notifyChange();
      router.replace({ pathname: '/achats/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Screen>
      {!isOnline ? <Banner kind="info">Hors connexion : l’achat est enregistré sur le téléphone et sera envoyé automatiquement.</Banner> : null}

      <Card>
        <Title>Fournisseur</Title>
        {supplier ? (
          <>
            <Subtitle>{supplier.name}{supplier.code ? ` (${supplier.code})` : ''}</Subtitle>
            <Button label="Changer de fournisseur" variant="link" onPress={() => set('supplierId')('')} />
          </>
        ) : (
          <>
            <Choice value={f.supplierId} onChange={(v) => {
              const s = suppliers.find((x) => x.id === v);
              const zone = activeZones.find((z) => z.id === s?.zone_id);
              setF((x) => ({ ...x, supplierId: v, zoneId: zone?.id ?? x.zoneId, depotId: zone?.default_depot_id ?? x.depotId }));
            }} options={suppliers.map((s) => ({ value: s.id, label: `${s.name}${s.phone ? ` · ${s.phone}` : ''}` }))} />
            {suppliers.length === 0 ? <Muted>Aucun fournisseur sur ce téléphone. Ajoutez-en un : c’est possible sans Internet.</Muted> : null}
            <Button label="➕ Nouveau fournisseur" variant="link" onPress={() => router.push('/fournisseurs/nouveau')} />
          </>
        )}
      </Card>

      <Card>
        <Title>Poids</Title>
        <Field label="Poids brut (kg)" value={f.grossKg} onChangeText={set('grossKg')} keyboardType="decimal-pad"
               error={calc && !calc.ok ? calc.errors.grossKg : null} />
        <Field label="Tare (kg)" value={f.tareKg} onChangeText={set('tareKg')} keyboardType="decimal-pad"
               error={calc && !calc.ok ? calc.errors.tareKg : null} />
        <Stat label="Poids net" value={base?.ok ? formatKg(base.value.netKg) : '—'} icon="scale" />
        <Field label="Taux d’humidité (%)" value={f.humidity} onChangeText={set('humidity')} keyboardType="decimal-pad" placeholder="Ex. 7,5"
               error={calc && !calc.ok ? calc.errors.humidityPct : null} />
      </Card>

      <Card>
        <Title>Prix</Title>
        <Field label="Prix d’achat par kg" value={f.unitPrice} onChangeText={set('unitPrice')} keyboardType="decimal-pad"
               error={calc && !calc.ok ? calc.errors.unitPrice : null} />
        <Choice value={f.currency} onChange={set('currency')} options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        {rule ? <Muted>Prix indicatif {formatPrice(rule.indicativePrice, rule.currency)} · maximum autorisé {formatPrice(rule.maxPrice, rule.currency)}</Muted>
          : <Muted>Aucun prix autorisé défini pour cette zone.</Muted>}
        {check ? (
          <Banner kind={check.level === 'above_max' ? 'error' : check.level === 'above_indicative' ? 'warning' : check.level === 'ok' ? 'success' : 'info'}>
            {tr.labels.priceLevel[check.level]}{check.blocked ? ' — achat interdit.' : check.requiresApproval ? ' — approbation exceptionnelle nécessaire.' : ''}
          </Banner>
        ) : null}
        {check?.requiresApproval ? (
          <>
            {usableApprovals.length > 0 ? (
              <>
                <Muted>Utiliser une approbation déjà accordée</Muted>
                <Choice value={f.approvalId} onChange={set('approvalId')}
                        options={[{ value: '', label: 'Non, demander une approbation' },
                          ...usableApprovals.map((a) => ({ value: a.id, label: `Approuvé jusqu’à ${formatPrice(a.requested_price, a.currency)}` }))]} />
              </>
            ) : null}
            {!f.approvalId ? (
              <Field label="Justification (obligatoire)" value={f.justification} onChangeText={set('justification')}
                     placeholder="Ex. Cacao très sec, forte concurrence" />
            ) : null}
            <Muted>L’achat sera enregistré « en attente d’approbation » jusqu’à la décision du responsable.</Muted>
          </>
        ) : null}
      </Card>

      <Card>
        <Title>Lieu et qualité</Title>
        {!details ? (
          <>
            <Muted>{[activeZones.find((z) => z.id === f.zoneId)?.name ?? 'Sans zone', activeDepots.find((d) => d.id === f.depotId)?.name ?? 'Aucun dépôt', PURCHASE_MODES.find((m) => m.value === f.mode)?.label,
              COCOA_QUALITIES.find((q) => q.value === f.quality)?.label, f.impurities ? 'avec impuretés' : null].filter(Boolean).join(' · ')}</Muted>
            <Button label="📝 Modifier" variant="secondary" onPress={() => setDetails(true)} />
          </>
        ) : (
          <>
            {activeZones.length > 0 ? (
              <>
                <Muted>Zone d’approvisionnement</Muted>
                <Choice value={f.zoneId} onChange={(v) => setF((x) => ({ ...x, zoneId: v,
                  depotId: activeZones.find((z) => z.id === v)?.default_depot_id ?? x.depotId }))}
                        options={[{ value: '', label: 'Sans zone' }, ...activeZones.map((z) => ({ value: z.id, label: z.name }))]} />
              </>
            ) : null}
            {can('zones.manage') ? <Button label="➕ Nouvelle zone" variant="link" onPress={() => router.push('/organisation')} /> : null}
            {activeDepots.length > 0 ? (
              <>
                <Muted>Dépôt de destination</Muted>
                <Choice value={f.depotId} onChange={set('depotId')}
                        options={[{ value: '', label: 'Aucun' }, ...activeDepots.map((d) => ({ value: d.id, label: d.name }))]} />
              </>
            ) : null}
            <Muted>Mode d’achat</Muted>
            <Choice value={f.mode} onChange={set('mode')} options={PURCHASE_MODES.map((m) => ({ ...m }))} />
            <Muted>Qualité du cacao</Muted>
            <Choice value={f.quality} onChange={set('quality')} options={COCOA_QUALITIES.map((q) => ({ ...q }))} />
            <Toggle label="Présence d’impuretés" value={f.impurities} onChange={set('impurities')} />
            <Field label="Observations sur l’état du cacao" value={f.qualityNotes} onChangeText={set('qualityNotes')} />
          </>
        )}
      </Card>

      <Card>
        <Title>Paiement</Title>
        {advances.length > 0 ? (
          <>
            <Toggle label={`Déduire les avances du fournisseur (${advances.length})`} value={f.useAdvances} onChange={set('useAdvances')} />
            {allocations.map((a) => (
              <Muted key={a.advanceId}>Avance {advances.find((x) => x.id === a.advanceId)?.number ?? 'provisoire'} : − {formatAmount(a.amount, f.currency)}</Muted>
            ))}
          </>
        ) : <Muted>Aucune avance à régulariser pour ce fournisseur dans cette devise.</Muted>}
        <Field label="Montant payé maintenant" value={f.payNow} onChangeText={set('payNow')} keyboardType="decimal-pad"
               placeholder="Laisser vide si à crédit" error={calc && !calc.ok ? calc.errors.payments ?? calc.errors.advances : null} />
        {dueAfterAdvances ? (
          <StatRow>
            <Button label="Tout payer" variant="link" onPress={() => set('payNow')(dueAfterAdvances.replace('.', ','))} />
            <Button label="À crédit" variant="link" onPress={() => set('payNow')('')} />
          </StatRow>
        ) : null}
        {f.payNow ? (
          <>
            <Choice value={f.method} onChange={set('method')} options={PAYMENT_METHODS.map((m) => ({ ...m }))} />
            {f.method === 'autre' ? <Field label="Préciser le mode" value={f.methodLabel} onChangeText={set('methodLabel')} /> : null}
            {accounts.filter((a) => a.currency === f.currency && a.status === 'active').length > 0 ? (
              <Choice value={f.accountId} onChange={set('accountId')}
                      options={[{ value: '', label: 'Caisse non précisée' }, ...accounts.filter((a) => a.currency === f.currency && a.status === 'active')
                        .map((a) => ({ value: a.id, label: a.name }))]} />
            ) : null}
            <Field label="Référence (facultatif)" value={f.reference} onChangeText={set('reference')} />
          </>
        ) : null}
        {budgetCheck && !budgetCheck.sufficient ? (
          <Banner kind="warning">Budget insuffisant : il manque {formatAmount(budgetCheck.shortfall, f.currency)}. Le dépassement sera signalé au responsable.</Banner>
        ) : null}
      </Card>

      <Card>
        <Title>Récapitulatif</Title>
        {calc?.ok ? (
          <>
            <StatRow>
              <Stat label="Poids net" value={formatKg(calc.value.netKg)} />
              <Stat label="Montant total" value={formatAmount(calc.value.total, f.currency)} />
            </StatRow>
            <StatRow>
              <Stat label="Avance imputée" value={formatAmount(calc.value.advanceApplied, f.currency)} />
              <Stat label="Payé" value={formatAmount(calc.value.paid, f.currency)} tone="success" />
              <Stat label="Solde à payer" value={formatAmount(calc.value.balance, f.currency)} tone={dec(calc.value.balance).gt(0) ? 'warning' : 'success'} />
            </StatRow>
          </>
        ) : <Muted>Renseignez le poids et le prix pour voir le calcul.</Muted>}
        <Field label="Observations" value={f.notes} onChangeText={set('notes')} multiline />
        {error ? <Banner kind="error">{error}</Banner> : null}
        <Button label="✅ Enregistrer l’achat" onPress={save} loading={busy} disabled={!!check?.blocked} />
      </Card>
    </Screen>
  );
}
