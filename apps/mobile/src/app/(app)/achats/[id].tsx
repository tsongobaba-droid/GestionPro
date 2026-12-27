import { COCOA_QUALITIES, dec, PAYMENT_METHODS, type CurrencyCode, type PaymentMethod } from '@cacao/core';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { cacheKey } from '../../../db/cache';
import { useCached } from '../../../db/use-cached';
import { t } from '../../../i18n';
import { errorText, friendlyError, rpc } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { useRemote } from '../../../lib/use-remote';
import { printReceipt, shareReceipt, type ReceiptData } from '../../../purchases/receipt';
import { label, PURCHASE_STATUS, syncTag, useLocal, useRefs } from '../../../purchases/refs';
import {
  addPayment, getPurchase, getSupplier, listPayments, listRegularizations, outstandingAdvances, regularizeAdvance,
} from '../../../purchases/store';
import { useSync } from '../../../sync/sync-context';
import { purchaseAllocations } from '../../../drying/store';
import {
  Banner, Button, Card, Choice, Field, ListItem, Loading, Muted, Screen, Stat, StatRow, Subtitle, Tag, Title, Toggle,
} from '../../../ui/components';
import { formatAmount, formatDateTime, formatKg, formatPrice, parseAmount } from '../../../ui/format';
import type { BudgetRow } from '../index';
import { CommentsCard } from '../../../notifications/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Détail d'un achat : montants, paiements, avances, reçu, justificatifs, corrections. */
export default function PurchaseScreen() {
  const tr = t();
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const { companyId, userId, deviceId, can, active, session } = useActiveCompany();
  const { isOnline, notifyChange, sync } = useSync();
  const { zoneName, depotName } = useRefs(companyId);
  const budgets = useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'))?.value ?? [];
  const p = useLocal((d) => getPurchase(d, id), null, [id]);
  const supplier = useLocal((d) => (p ? getSupplier(d, p.supplier_id) : Promise.resolve(null)), null, [p?.supplier_id]);
  const payments = useLocal((d) => listPayments(d, id), [], [id]);
  const regs = useLocal((d) => listRegularizations(d, { purchaseId: id }), [], [id]);
  const advances = useLocal((d) => (p ? outstandingAdvances(d, p.supplier_id, p.currency) : Promise.resolve([])), [], [p?.supplier_id, p?.currency]);
  const lots = useLocal((d) => purchaseAllocations(d, id), [], [id]);
  const allocatedKg = lots.filter((a) => a.status === 'active').reduce((acc, a) => acc.plus(dec(a.quantity_kg)), dec(0)).toFixed(3);
  const attachments: string[] = p ? (JSON.parse(p.attachments || '[]') as string[]) : [];
  const loadUrls = useCallback(async () => {
    if (!isOnline || attachments.length === 0) return [] as string[];
    const { data } = await supabase.storage.from('purchase-documents').createSignedUrls(attachments, 3600);
    return (data ?? []).map((x) => x.signedUrl).filter((u): u is string => !!u);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, p?.attachments]);
  const urls = useRemote(loadUrls, []);

  const [pay, setPay] = useState({ amount: '', currency: '' as CurrencyCode | '', method: 'especes' as PaymentMethod, reference: '' });
  const [reg, setReg] = useState<{ advanceId: string; amount: string }>({ advanceId: '', amount: '' });
  const [fix, setFix] = useState<null | { gross: string; tare: string; price: string; humidity: string; quality: string; impurities: boolean; notes: string; reason: string }>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [payCancel, setPayCancel] = useState<{ id: string; reason: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!p) return <Loading />;
  const st = syncTag(p);
  const confirmed = p.sync_state === 'synced';
  const mine = p.buyer_id === userId;
  const canPay = (can('finance.payments') || (mine && can('purchases.create'))) && ['validated', 'pending_approval'].includes(p.status) && dec(p.balance).gt(0);
  const canReg = (can('advances.manage') || (mine && can('purchases.create'))) && ['validated', 'pending_approval'].includes(p.status) && dec(p.balance).gt(0);
  const buyerName = mine ? ((session?.user.user_metadata?.full_name as string | undefined) ?? 'Moi')
    : budgets.find((b) => b.buyer_id === p.buyer_id)?.buyer_name ?? 'Acheteur';
  const actor = deviceId ? { companyId, userId, deviceId } : null;

  async function run(action: () => Promise<unknown>, ok: string, online = true) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: ok });
      if (online) await sync('manual'); else notifyChange();
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const receipt = (): ReceiptData => ({
    purchase: p, payments, companyName: active.company_name, logoPath: active.logo_path ?? null,
    supplierName: supplier?.name ?? p.supplier_name ?? '—', supplierCode: supplier?.code ?? null, zoneName: zoneName(p.zone_id), buyerName,
  });

  async function addPhoto() {
    const res = await ImagePicker.launchCameraAsync({ quality: 0.6 }).catch(() => ImagePicker.launchImageLibraryAsync({ quality: 0.6 }));
    const asset = res.assets?.[0];
    if (res.canceled || !asset) return;
    await run(async () => {
      const type = asset.mimeType ?? 'image/jpeg';
      const path = `${companyId}/${p!.id}/${Date.now()}.${type.includes('png') ? 'png' : 'jpg'}`;
      const body = await (await fetch(asset.uri)).arrayBuffer();
      const up = await supabase.storage.from('purchase-documents').upload(path, body, { contentType: type });
      if (up.error) throw new Error(friendlyError(up.error.message));
      await rpc('add_purchase_attachment', { p_purchase: p!.id, p_path: path });
    }, 'Justificatif ajouté.');
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Achat {p.number ?? 'provisoire'}</Title>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {st ? <Tag label={st.label} tone={st.tone} /> : null}
          {confirmed ? <Tag label={PURCHASE_STATUS[p.status].label} tone={PURCHASE_STATUS[p.status].tone} /> : null}
        </View>
        {!confirmed ? <Muted>Enregistré sur ce téléphone. Il ne sera définitif qu’après confirmation par le serveur.</Muted> : null}
        {p.status === 'cancelled' ? <Banner kind="info">Annulé : {p.cancel_reason}</Banner> : null}
        <ListItem title="Fournisseur" subtitle={supplier?.name ?? p.supplier_name ?? '—'}
                  onPress={() => router.push({ pathname: '/fournisseurs/[id]', params: { id: p.supplier_id } })} />
        <ListItem title="Date et heure" subtitle={formatDateTime(p.purchased_at)} />
        <ListItem title="Zone · dépôt" subtitle={`${zoneName(p.zone_id)} · ${depotName(p.depot_id)}`} />
        <ListItem title="Acheteur responsable" subtitle={buyerName} />
        <ListItem title="Mode d’achat" subtitle={label.mode(p.mode)} />
      </Card>

      <Card>
        <Subtitle>Poids et qualité</Subtitle>
        <StatRow>
          <Stat label="Poids brut" value={formatKg(p.gross_kg)} />
          <Stat label="Tare" value={formatKg(p.tare_kg)} />
          <Stat label="Poids net" value={formatKg(p.net_kg)} tone="info" />
        </StatRow>
        <ListItem title="Humidité · qualité" subtitle={`${p.humidity_pct ? `${p.humidity_pct.replace('.', ',')} %` : '—'} · ${label.quality(p.quality)}${p.impurities ? ' · impuretés' : ''}`} />
        {p.quality_notes ? <ListItem title="État du cacao" subtitle={p.quality_notes} /> : null}
      </Card>

      <Card>
        <Subtitle>Prix et montants</Subtitle>
        <ListItem title="Prix unitaire" subtitle={`${formatPrice(p.unit_price, p.currency)} / kg${p.price_level ? ` · ${tr.labels.priceLevel[p.price_level as keyof typeof tr.labels.priceLevel] ?? ''}` : ''}`} />
        {p.max_price ? <Muted>Référence au moment de l’achat : indicatif {formatPrice(p.indicative_price, p.currency)}, maximum {formatPrice(p.max_price, p.currency)}</Muted> : null}
        <StatRow>
          <Stat label="Montant total" value={formatAmount(p.total_amount, p.currency)} />
          <Stat label="Avance imputée" value={formatAmount(p.advance_applied, p.currency)} />
        </StatRow>
        <StatRow>
          <Stat label="Payé" value={formatAmount(p.paid_amount, p.currency)} tone="success" />
          <Stat label="Solde restant" value={formatAmount(p.balance, p.currency)} tone={dec(p.balance).gt(0) ? 'warning' : 'success'} />
        </StatRow>
        {p.notes ? <Muted>{p.notes}</Muted> : null}
        <Button label="Partager le reçu (PDF)" variant="secondary" onPress={() => void shareReceipt(receipt()).catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
        <Button label="Imprimer le reçu" variant="link" onPress={() => void printReceipt(receipt()).catch((e: unknown) => setMessage({ kind: 'error', text: errorText(e) }))} />
      </Card>

      <Card>
        <Subtitle>Historique des paiements ({payments.length})</Subtitle>
        {payments.map((x) => {
          const s = syncTag(x);
          return (
            <View key={x.id}>
              <ListItem title={`${formatAmount(x.amount, x.currency)} · ${label.method(x.method)}`}
                        subtitle={`${formatDateTime(x.paid_at)}${x.exchange_rate ? ` · taux ${x.exchange_rate} → ${formatAmount(x.amount_applied, p.currency)}` : ''}${x.reference ? ` · réf. ${x.reference}` : ''}${x.status === 'cancelled' ? ` · ANNULÉ (${x.cancel_reason ?? ''})` : ''}`}
                        right={s ? <Tag label={s.label.slice(0, 16)} tone={s.tone} />
                          : x.status === 'active' && (can('finance.update') || can('purchases.update')) && isOnline
                            ? <Button label="Annuler" variant="link" onPress={() => setPayCancel({ id: x.id, reason: '' })} /> : undefined} />
              {payCancel?.id === x.id ? (
                <>
                  <Field label="Motif de l’annulation" value={payCancel.reason} onChangeText={(v) => setPayCancel({ id: x.id, reason: v })} />
                  <Button label="Confirmer l’annulation du paiement" variant="secondary" disabled={payCancel.reason.trim().length < 3}
                          onPress={() => void run(() => rpc('cancel_payment', { p_payment: x.id, p_reason: payCancel.reason }).then(() => setPayCancel(null)), 'Paiement annulé.')} />
                </>
              ) : null}
            </View>
          );
        })}
        {payments.length === 0 ? <Muted>Aucun paiement : achat à crédit.</Muted> : null}
        {canPay && actor ? (
          <>
            <Subtitle>Ajouter un paiement</Subtitle>
            <Field label="Montant" value={pay.amount} onChangeText={(v) => setPay({ ...pay, amount: v })} keyboardType="decimal-pad" />
            <Choice value={pay.currency || p.currency} onChange={(v) => setPay({ ...pay, currency: v })}
                    options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
            {(pay.currency || p.currency) !== p.currency ? <Muted>Converti par le serveur au taux de change du jour enregistré par l’entreprise.</Muted> : null}
            <Choice value={pay.method} onChange={(v) => setPay({ ...pay, method: v })} options={PAYMENT_METHODS.map((m) => ({ ...m }))} />
            <Field label="Référence (facultatif)" value={pay.reference} onChangeText={(v) => setPay({ ...pay, reference: v })} />
            <Button label="Enregistrer le paiement" loading={busy} disabled={!parseAmount(pay.amount)}
                    onPress={() => void run(() => addPayment(db, actor, p, { amount: parseAmount(pay.amount) ?? '', method: pay.method,
                      reference: pay.reference, currency: (pay.currency || p.currency) as CurrencyCode })
                      .then(() => setPay({ amount: '', currency: '', method: 'especes', reference: '' })), 'Paiement enregistré.', false)} />
          </>
        ) : null}
      </Card>

      <Card>
        <Subtitle>Avances imputées ({regs.length})</Subtitle>
        {regs.map((r) => (
          <ListItem key={r.id} title={`${formatAmount(r.amount, p.currency)} · avance ${r.advance_number ?? 'provisoire'}`}
                    subtitle={`${formatDateTime(r.created_at)}${r.status === 'cancelled' ? ' · ANNULÉE' : ''}`}
                    right={r.status === 'active' && confirmed && isOnline && (can('advances.manage') || can('purchases.update'))
                      ? <Button label="Annuler" variant="link" onPress={() => void run(() => rpc('cancel_regularization',
                          { p_regularization: r.id, p_reason: 'Imputation annulée depuis le détail de l’achat' }), 'Régularisation annulée.')} /> : undefined} />
        ))}
        {regs.length === 0 ? <Muted>Aucune avance imputée.</Muted> : null}
        {canReg && actor && advances.length > 0 ? (
          <>
            <Subtitle>Régulariser une avance</Subtitle>
            <Choice value={reg.advanceId} onChange={(v) => {
              const a = advances.find((x) => x.id === v);
              const amount = a ? (dec(a.remaining_amount).lt(dec(p.balance)) ? a.remaining_amount : p.balance) : '';
              setReg({ advanceId: v, amount: amount.replace('.', ',') });
            }} options={advances.map((a) => ({ value: a.id, label: `${a.number ?? 'Provisoire'} · reste ${formatAmount(a.remaining_amount, a.currency)}` }))} />
            <Field label="Montant à déduire" value={reg.amount} onChangeText={(v) => setReg({ ...reg, amount: v })} keyboardType="decimal-pad" />
            <Button label="Déduire l’avance" loading={busy} disabled={!reg.advanceId || !parseAmount(reg.amount)}
                    onPress={() => {
                      const a = advances.find((x) => x.id === reg.advanceId);
                      if (a) void run(() => regularizeAdvance(db, actor, p, a, parseAmount(reg.amount) ?? '0').then(() => setReg({ advanceId: '', amount: '' })), 'Avance régularisée.', false);
                    }} />
          </>
        ) : null}
      </Card>

      {lots.length > 0 || (can('drying.manage') && confirmed && p.status === 'validated') ? (
        <Card>
          <Subtitle>Mise en lots de séchage</Subtitle>
          {lots.map((a) => (
            <ListItem key={a.id} title={`${a.lot_number ?? 'Lot provisoire'} · ${formatKg(a.quantity_kg)}`}
                      subtitle={a.status === 'cancelled' ? 'Retiré du lot' : a.sync_state === 'local' ? 'Pas encore envoyé' : undefined}
                      onPress={() => router.push({ pathname: '/sechage/[id]', params: { id: a.lot_id } })} />
          ))}
          <Muted>Réparti : {formatKg(allocatedKg)} sur {formatKg(p.net_kg)}</Muted>
          {can('drying.manage') && confirmed && p.status === 'validated' && dec(allocatedKg).lt(dec(p.net_kg)) ? (
            <Button label="Mettre dans un lot" variant="secondary" onPress={() => router.push({ pathname: '/sechage/ajouter', params: { purchase: p.id } })} />
          ) : null}
        </Card>
      ) : null}

      <Card>
        <Subtitle>Justificatifs ({attachments.length})</Subtitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {urls.data.map((u) => <Image key={u} source={{ uri: u }} style={{ width: 96, height: 96, borderRadius: 6 }} contentFit="cover" />)}
        </View>
        {attachments.length > 0 && !isOnline ? <Muted>Connexion requise pour afficher les photos.</Muted> : null}
        {confirmed && (mine || can('purchases.update')) && p.status !== 'cancelled' ? (
          <Button label="Ajouter une photo ou un document" variant="secondary" disabled={!isOnline || busy} onPress={() => void addPhoto()} />
        ) : !confirmed ? <Muted>Les photos pourront être ajoutées après la synchronisation.</Muted> : null}
      </Card>

      {can('purchases.update') && confirmed && p.status !== 'cancelled' ? (
        <Card>
          <Subtitle>Corriger l’achat</Subtitle>
          {fix ? (
            <>
              <Field label="Poids brut (kg)" value={fix.gross} onChangeText={(v) => setFix({ ...fix, gross: v })} keyboardType="decimal-pad" />
              <Field label="Tare (kg)" value={fix.tare} onChangeText={(v) => setFix({ ...fix, tare: v })} keyboardType="decimal-pad" />
              <Field label="Prix par kg" value={fix.price} onChangeText={(v) => setFix({ ...fix, price: v })} keyboardType="decimal-pad" />
              <Field label="Humidité (%)" value={fix.humidity} onChangeText={(v) => setFix({ ...fix, humidity: v })} keyboardType="decimal-pad" />
              <Choice value={fix.quality} onChange={(v) => setFix({ ...fix, quality: v })} options={COCOA_QUALITIES.map((q) => ({ ...q }))} />
              <Toggle label="Impuretés" value={fix.impurities} onChange={(v) => setFix({ ...fix, impurities: v })} />
              <Field label="Observations" value={fix.notes} onChangeText={(v) => setFix({ ...fix, notes: v })} />
              <Field label="Motif de la correction (obligatoire)" value={fix.reason} onChangeText={(v) => setFix({ ...fix, reason: v })} />
              <Button label="Enregistrer la correction" loading={busy} disabled={!isOnline || fix.reason.trim().length < 3}
                      onPress={() => void run(() => rpc<string>('correct_purchase', {
                        p_purchase: p.id, p_gross: parseAmount(fix.gross, 3), p_tare: parseAmount(fix.tare || '0', 3),
                        p_unit_price: parseAmount(fix.price, 4), p_humidity: fix.humidity ? parseAmount(fix.humidity) : null,
                        p_quality: fix.quality || null, p_impurities: fix.impurities, p_quality_notes: p.quality_notes,
                        p_notes: fix.notes, p_reason: fix.reason,
                      }).then(() => setFix(null)), 'Achat corrigé (historique conservé).')} />
              <Button label="Fermer" variant="link" onPress={() => setFix(null)} />
            </>
          ) : (
            <Button label="Corriger" variant="secondary" disabled={!isOnline}
                    onPress={() => setFix({ gross: p.gross_kg, tare: p.tare_kg, price: p.unit_price, humidity: p.humidity_pct ?? '',
                      quality: p.quality ?? '', impurities: !!p.impurities, notes: p.notes ?? '', reason: '' })} />
          )}
        </Card>
      ) : null}

      {can('purchases.cancel') && confirmed && p.status !== 'cancelled' ? (
        <Card>
          <Subtitle>Annuler l’achat</Subtitle>
          <Muted>Ses paiements et ses imputations d’avances seront annulés avec lui. Rien n’est supprimé.</Muted>
          <Field label="Motif (obligatoire)" value={cancelReason} onChangeText={setCancelReason} />
          <Button label="Annuler l’achat" confirm="Annuler cet achat ? Ses paiements et avances seront annulés aussi. L’historique est conservé." variant="secondary" loading={busy} disabled={!isOnline || cancelReason.trim().length < 3}
                  onPress={() => void run(() => rpc('cancel_purchase', { p_purchase: p.id, p_reason: cancelReason }), 'Achat annulé.')} />
        </Card>
      ) : null}

      {confirmed ? <Card><CommentsCard refType="purchase" refId={p.id} /></Card> : null}
    </Screen>
  );
}
