import type { BudgetAlert } from '@cacao/core';
import { useCallback, useState } from 'react';
import { useActiveCompany } from '../../auth/session-context';
import { cacheKey } from '../../db/cache';
import { useCached } from '../../db/use-cached';
import { t } from '../../i18n';
import { errorText, friendlyError, rpc } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useRemote } from '../../lib/use-remote';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../ui/components';
import { formatAmount, formatDate, parseAmount } from '../../ui/format';
import type { BudgetRow } from './index';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface Budget {
  id: string; buyer_id: string; amount: string; used_amount: string; remaining_amount: string; currency: 'USD' | 'CDF';
  allocated_on: string; reason: string; status: 'active' | 'closed' | 'cancelled'; alert_threshold_pct: string;
}
const TONE: Record<BudgetAlert, 'success' | 'warning' | 'danger' | 'info'> = {
  ok: 'success', low: 'warning', exhausted: 'danger', exceeded: 'danger', needs_allocation: 'info',
};

/**
 * Budgets des acheteurs (Prompt 3 §10). Une somme confiée à un acheteur est une
 * ALLOCATION DE FONDS, pas une dépense : elle n'apparaît pas dans les dépenses.
 */
export default function BudgetsScreen() {
  const tr = t();
  const { companyId, can, userId, active } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const cached = useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'));
  const summary = cached?.value ?? [];
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('buyer_budgets')
      .select('id, buyer_id, amount:amount::text, used_amount:used_amount::text, remaining_amount:remaining_amount::text, currency, allocated_on, reason, status, alert_threshold_pct:alert_threshold_pct::text')
      .eq('company_id', companyId).order('allocated_on', { ascending: false }).limit(200);
    if (error) throw new Error(friendlyError(error.message));
    return (data ?? []) as Budget[];
  }, [companyId]);
  const budgets = useRemote(load, []);
  const [form, setForm] = useState({ buyer: '', amount: '', currency: active.default_currency as 'USD' | 'CDF', reason: '', threshold: '20' });
  const [closing, setClosing] = useState<{ id: string; reason: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const buyers = [...new Map(summary.map((b) => [b.buyer_id, b.buyer_name ?? '?'])).entries()];
  const nameOf = (id: string) => (id === userId ? 'Moi' : summary.find((b) => b.buyer_id === id)?.buyer_name ?? '—');

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text: success });
      budgets.reload();
      void sync('manual'); // met à jour la synthèse locale (hors connexion)
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  function allocate() {
    const amount = parseAmount(form.amount);
    if (!form.buyer || !amount || form.reason.trim().length < 3) {
      return setMessage({ kind: 'error', text: 'Choisissez l’acheteur, un montant positif (2 décimales max.) et un motif.' });
    }
    void run(() => rpc('allocate_budget', { p_company: companyId, p_buyer: form.buyer, p_amount: amount,
      p_currency: form.currency, p_reason: form.reason, p_threshold: form.threshold || '20' }).then(() =>
      setForm({ ...form, amount: '', reason: '' })), 'Budget attribué.');
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Synthèse</Title>
        <Muted>Une somme confiée à un acheteur est une allocation de fonds, pas une dépense de l’entreprise.</Muted>
        {cached ? <Muted>Mis à jour le {new Date(cached.at).toLocaleString('fr-FR')}{!isOnline ? ' (hors connexion)' : ''}</Muted> : null}
        {summary.map((b) => (
          <ListItem key={`${b.buyer_id}-${b.currency ?? 'none'}`}
                    title={b.buyer_id === userId ? 'Mon budget' : (b.buyer_name ?? '—')}
                    subtitle={b.currency ? `Attribué ${formatAmount(b.allocated, b.currency)} · utilisé ${formatAmount(b.used, b.currency)} · reste ${formatAmount(b.remaining, b.currency)}` : null}
                    right={<Tag label={tr.labels.budgetAlert[b.alert]} tone={TONE[b.alert]} />} />
        ))}
        {summary.length === 0 ? <Muted>Aucun budget à afficher. Synchronisez pour mettre à jour.</Muted> : null}
      </Card>

      {can('budgets.manage') ? (
        <Card>
          <Title>Attribuer un budget</Title>
          {!isOnline ? <Banner kind="warning">Connexion Internet requise.</Banner> : null}
          <Muted>Acheteur</Muted>
          <Choice value={form.buyer} onChange={(v) => setForm({ ...form, buyer: v })}
                  options={buyers.map(([id, name]) => ({ value: id, label: id === userId ? `${name} (moi)` : name }))} />
          <Field label="Montant attribué" value={form.amount} onChangeText={(v) => setForm({ ...form, amount: v })} keyboardType="decimal-pad"
                 placeholder="Ex. 1500 ou 1500,50" />
          <Choice value={form.currency} onChange={(v) => setForm({ ...form, currency: v })}
                  options={[{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
          <Field label="Motif" value={form.reason} onChangeText={(v) => setForm({ ...form, reason: v })} placeholder="Ex. Campagne de janvier, zone Oicha" />
          <Field label="Alerte « presque épuisé » quand il reste (%)" value={form.threshold}
                 onChangeText={(v) => setForm({ ...form, threshold: v.replace(/\D/g, '').slice(0, 3) })} keyboardType="number-pad" />
          <Button label="Attribuer" onPress={allocate} loading={busy} disabled={!isOnline} />
        </Card>
      ) : null}

      <Card>
        <Title>Historique des budgets</Title>
        {budgets.error ? <Banner kind="warning">{budgets.error}</Banner> : null}
        {budgets.data.map((b) => (
          <Card key={b.id}>
            <ListItem title={`${nameOf(b.buyer_id)} · ${formatAmount(b.amount, b.currency)}`}
                      subtitle={`${formatDate(b.allocated_on)} · ${b.reason}\nUtilisé ${formatAmount(b.used_amount, b.currency)} · reste ${formatAmount(b.remaining_amount, b.currency)}`}
                      right={<Tag label={b.status === 'active' ? 'Actif' : b.status === 'closed' ? 'Clôturé' : 'Annulé'}
                                  tone={b.status === 'active' ? 'success' : 'neutral'} />} />
            {can('budgets.manage') && b.status === 'active' ? (
              closing?.id === b.id ? (
                <>
                  <Field label="Motif (obligatoire)" value={closing.reason} onChangeText={(v) => setClosing({ id: b.id, reason: v })} />
                  <Button label="Clôturer" variant="secondary" disabled={closing.reason.trim().length < 3 || !isOnline} loading={busy}
                          onPress={() => void run(() => rpc('close_budget', { p_budget: b.id, p_status: 'closed', p_reason: closing.reason }).then(() => setClosing(null)), 'Budget clôturé.')} />
                  {b.used_amount === '0.00' ? (
                    <Button label="Annuler (erreur de saisie)" variant="link" disabled={closing.reason.trim().length < 3 || !isOnline}
                            onPress={() => void run(() => rpc('close_budget', { p_budget: b.id, p_status: 'cancelled', p_reason: closing.reason }).then(() => setClosing(null)), 'Budget annulé.')} />
                  ) : null}
                </>
              ) : <Button label="Clôturer ou annuler" variant="link" onPress={() => setClosing({ id: b.id, reason: '' })} />
            ) : null}
          </Card>
        ))}
        {budgets.data.length === 0 && !budgets.loading ? <Muted>Aucun budget.</Muted> : null}
      </Card>
      <Subtitle> </Subtitle>
    </Screen>
  );
}
