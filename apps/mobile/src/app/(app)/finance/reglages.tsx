import { EXPENSE_GROUPS, INCOME_GROUPS } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useFinanceData } from '../../../finance/components';
import { errorText, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, ListItem, Muted, OnlineOnly, Screen, Subtitle, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

const LINES = [{ value: 'operating', label: 'Charges de fonctionnement' }, { value: 'logistics', label: 'Coûts directs (logistique)' },
  { value: 'drying_storage', label: 'Coûts directs (séchage, stockage)' }, { value: 'financial', label: 'Charges financières' }];

/** Réglages financiers (Prompt 8 §6, §19) : seuils d'approbation et d'alerte, échéances, catégories personnalisées. */
export default function FinanceSettingsScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useFinanceData(companyId);
  const s = d.settings;
  const [f, setF] = useState({ approval_usd: s?.approval_usd ?? '', approval_cdf: s?.approval_cdf ?? '', large_expense_usd: s?.large_expense_usd ?? '',
    large_expense_cdf: s?.large_expense_cdf ?? '', due_soon_days: String(s?.due_soon_days ?? 7), advance_age_days: String(s?.advance_age_days ?? 30) });
  const [c, setC] = useState({ kind: 'expense', label: '', grp: 'fonctionnement', pl_line: 'operating' });
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function saveSettings() {
    setMsg(null);
    for (const k of ['approval_usd', 'approval_cdf', 'large_expense_usd', 'large_expense_cdf'] as const) {
      if (f[k].trim() && parseAmount(f[k], 2) === null) return setMsg({ kind: 'error', text: 'Montant invalide dans les seuils.' });
    }
    try {
      await rpc('save_finance_settings', { p_company: companyId, p_data: f });
      await sync('manual');
      setMsg({ kind: 'success', text: 'Réglages enregistrés.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function addCategory() {
    setMsg(null);
    if (c.label.trim().length < 2) return setMsg({ kind: 'error', text: 'Nom de la catégorie obligatoire.' });
    const code = 'perso_' + c.label.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    try {
      await rpc('save_finance_category', { p_company: companyId, p_data: { ...c, code, label: c.label.trim(), pl_line: c.kind === 'income' ? 'none' : c.pl_line } });
      await sync('manual');
      setC({ ...c, label: '' });
      setMsg({ kind: 'success', text: 'Catégorie ajoutée.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const groups = c.kind === 'income' ? INCOME_GROUPS : EXPENSE_GROUPS;
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      {can('finance.validate') ? (
        <Card>
          <Title>Seuils et alertes</Title>
          <Muted>Une dépense égale ou supérieure au seuil d’approbation attend la validation d’un responsable avant d’être payée.</Muted>
          <Field label="Seuil d’approbation (USD)" value={f.approval_usd} onChangeText={set('approval_usd')} keyboardType="decimal-pad" />
          <Field label="Seuil d’approbation (FC)" value={f.approval_cdf} onChangeText={set('approval_cdf')} keyboardType="decimal-pad" />
          <Field label="Alerte « dépense importante » (USD)" value={f.large_expense_usd} onChangeText={set('large_expense_usd')} keyboardType="decimal-pad" />
          <Field label="Alerte « dépense importante » (FC)" value={f.large_expense_cdf} onChangeText={set('large_expense_cdf')} keyboardType="decimal-pad" />
          <Field label="Prévenir combien de jours avant une échéance" value={f.due_soon_days} onChangeText={set('due_soon_days')} keyboardType="number-pad" />
          <Field label="Avance non régularisée : alerte après (jours)" value={f.advance_age_days} onChangeText={set('advance_age_days')} keyboardType="number-pad" />
          <Muted>Le seuil de solde faible se règle sur chaque caisse ou compte.</Muted>
          <Button label="Enregistrer les réglages" onPress={() => void saveSettings()} />
        </Card>
      ) : null}
      {can('finance.update') ? (
        <Card>
          <Title>Catégories personnalisées</Title>
          <Choice value={c.kind} onChange={(v) => setC({ ...c, kind: v, grp: v === 'income' ? 'autre' : 'fonctionnement' })} options={[{ value: 'expense', label: 'Dépense' }, { value: 'income', label: 'Recette' }]} />
          <Field label="Nom" value={c.label} onChangeText={(v) => setC({ ...c, label: v })} />
          <Muted>Famille</Muted>
          <Choice value={c.grp} onChange={(v) => setC({ ...c, grp: v })} options={groups.map((g) => ({ value: g.value, label: g.label }))} />
          {c.kind === 'expense' ? (
            <>
              <Muted>Où la compter dans le résultat</Muted>
              <Choice value={c.pl_line} onChange={(v) => setC({ ...c, pl_line: v })} options={LINES} />
            </>
          ) : <Muted>Une recette personnalisée n’est jamais comptée comme chiffre d’affaires.</Muted>}
          <Button label="Ajouter la catégorie" variant="secondary" onPress={() => void addCategory()} />
          <Subtitle>Vos catégories</Subtitle>
          {d.categories.filter((x) => x.company_id).map((x) => <ListItem key={x.id} title={x.label} subtitle={`${x.kind === 'income' ? 'Recette' : 'Dépense'} · ${x.grp}`} />)}
          {d.categories.filter((x) => x.company_id).length === 0 ? <Muted>Aucune pour l’instant.</Muted> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
