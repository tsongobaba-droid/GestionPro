import { FINANCE_EXPLANATIONS } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { ACCOUNT_KIND_LABEL, useFinanceData } from '../../../finance/components';
import { errorText, rpc } from '../../../lib/api';
import { useMembers, memberName } from '../../../team/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Choice, Field, Muted, OnlineOnly, Screen, Stat, StatRow, Subtitle, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Amt { currency: string; amount: string }
interface Dash {
  from: string; to: string;
  balances: { kind: string; currency: string; balance: string; count: number }[];
  flows: { nature: string; currency: string; amount: string }[];
  unassigned_out: Amt[];
  receivables: (Amt & { type: string })[];
  debts: (Amt & { type: string; count: number })[];
  pending_entries: number;
  stock_value: Amt[];
  result: { currency: string; revenue: string; gross_margin: string; net_result: string; unknown_cost_sales: number }[];
  evolution: { date: string; currency: string; balance: string }[];
  alerts: { kind: string; level: 'error' | 'warning' | 'info'; text: string }[];
  explanations: Record<string, string>;
}
const IN = ['sale_payment', 'income', 'obligation_in', 'loan_in'];
const OUT = ['supplier_payment', 'advance', 'expense', 'obligation_out', 'loan_out'];
const LABEL: Record<string, string> = { customers: 'Clients', advances: 'Avances fournisseurs', other: 'Autres', purchases: 'Fournisseurs (achats)', expenses: 'Dépenses non payées', loans: 'Emprunts' };
const startOf = (p: string) => {
  const d = new Date();
  if (p === 'day') return d.toISOString().slice(0, 10);
  if (p === 'week') { d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
  if (p === 'month') return d.toISOString().slice(0, 8) + '01';
  return d.toISOString().slice(0, 4) + '-01-01';
};

/** Tableau de bord financier (Prompt 8 §17) avec filtres et alertes (§19). En ligne : chiffres du serveur, jamais provisoires. */
export default function FinanceDashboardScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline } = useSync();
  const d = useFinanceData(companyId);
  const members = useMembers(companyId).data;
  const [period, setPeriod] = useState('month');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filters, setFilters] = useState({ kind: '', currency: '', account_id: '', responsible_id: '' });
  const [dash, setDash] = useState<Dash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setError(null);
    setBusy(true);
    try {
      setDash(await rpc<Dash>('finance_dashboard', { p_company: companyId, p_from: period === 'custom' ? from || null : startOf(period),
        p_to: period === 'custom' ? to || null : null, p_filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  const flowTotal = (natures: string[], cur: string) => (dash?.flows ?? []).filter((f) => natures.includes(f.nature) && f.currency === cur).reduce((n, f) => n + Number(f.amount), 0);
  const currencies = [...new Set((dash?.balances ?? []).map((b) => b.currency).concat((dash?.flows ?? []).map((f) => f.currency)))];
  // Évolution : on affiche quelques points (début, milieu, fin) par devise.
  const evo = (cur: string) => { const pts = (dash?.evolution ?? []).filter((e) => e.currency === cur); return pts.length ? [pts[0]!, pts[Math.floor(pts.length / 2)]!, pts[pts.length - 1]!] : []; };

  return (
    <Screen>
      {error ? <Banner kind="error">{error}</Banner> : null}
      <Card>
        <Title>Tableau financier</Title>
        <Choice value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Aujourd’hui' }, { value: 'week', label: 'Cette semaine' }, { value: 'month', label: 'Ce mois' },
          { value: 'year', label: 'Cette année' }, { value: 'custom', label: 'Choisir les dates' }]} />
        {period === 'custom' ? (<><Field label="Du (AAAA-MM-JJ)" value={from} onChangeText={setFrom} /><Field label="Au (AAAA-MM-JJ)" value={to} onChangeText={setTo} /></>) : null}
        <Muted>Type de compte</Muted>
        <Choice value={filters.kind} onChange={(v) => setFilters({ ...filters, kind: v, account_id: '' })} options={[{ value: '', label: 'Tous' }, { value: 'caisse', label: 'Caisses' }, { value: 'banque', label: 'Banques' }, { value: 'mobile_money', label: 'Mobile Money' }]} />
        <Muted>Devise</Muted>
        <Choice value={filters.currency} onChange={(v) => setFilters({ ...filters, currency: v })} options={[{ value: '', label: 'Toutes' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }]} />
        <Muted>Compte</Muted>
        <Choice value={filters.account_id} onChange={(v) => setFilters({ ...filters, account_id: v })} options={[{ value: '', label: 'Tous' },
          ...d.accounts.filter((a) => !filters.kind || a.kind === filters.kind).map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }))]} />
        <Muted>Responsable</Muted>
        <Choice value={filters.responsible_id} onChange={(v) => setFilters({ ...filters, responsible_id: v })} options={[{ value: '', label: 'Tous' },
          ...members.filter((m) => m.status === 'active').map((m) => ({ value: m.user_id, label: memberName(m) }))]} />
        <Button label="Afficher" onPress={() => void load()} loading={busy} />
      </Card>
      {dash ? (
        <>
          {dash.alerts.length ? (
            <Card>
              <Subtitle>Alertes ({dash.alerts.length})</Subtitle>
              {dash.alerts.slice(0, 20).map((a, i) => <Banner key={i} kind={a.level === 'error' ? 'error' : a.level === 'warning' ? 'warning' : 'info'}>{a.text}</Banner>)}
            </Card>
          ) : null}
          <Card>
            <Subtitle>Trésorerie disponible</Subtitle>
            {dash.balances.map((b) => (
              <StatRow key={`${b.kind}-${b.currency}`}><Stat label={`${ACCOUNT_KIND_LABEL[b.kind]} (${b.count})`} value={formatAmount(b.balance, b.currency)} tone={Number(b.balance) < 0 ? 'danger' : 'success'} /></StatRow>
            ))}
            {dash.unassigned_out.map((u) => <Muted key={u.currency}>Paiements en espèces sans caisse indiquée sur la période : {formatAmount(u.amount, u.currency)} (hors soldes).</Muted>)}
            <Muted>{FINANCE_EXPLANATIONS.treasury}</Muted>
          </Card>
          {currencies.map((cur) => (
            <Card key={cur}>
              <Subtitle>Entrées et sorties ({cur}) du {formatDate(dash.from)} au {formatDate(dash.to)}</Subtitle>
              <StatRow>
                <Stat label="Entrées" value={formatAmount(flowTotal(IN, cur).toFixed(2), cur)} tone="success" />
                <Stat label="Sorties" value={formatAmount(flowTotal(OUT, cur).toFixed(2), cur)} tone="warning" />
              </StatRow>
              <StatRow>
                <Stat label="Encaissements clients" value={formatAmount(flowTotal(['sale_payment'], cur).toFixed(2), cur)} />
                <Stat label="Paiements fournisseurs" value={formatAmount(flowTotal(['supplier_payment'], cur).toFixed(2), cur)} />
              </StatRow>
              <StatRow>
                <Stat label="Avances versées" value={formatAmount(flowTotal(['advance'], cur).toFixed(2), cur)} />
                <Stat label="Dépenses payées" value={formatAmount(flowTotal(['expense'], cur).toFixed(2), cur)} />
              </StatRow>
              {evo(cur).map((p) => <Muted key={p.date}>Solde total au {formatDate(p.date)} : {formatAmount(p.balance, cur)}</Muted>)}
            </Card>
          ))}
          <Card>
            <Subtitle>Créances et dettes</Subtitle>
            {dash.receivables.map((r) => <Stat key={`r-${r.type}-${r.currency}`} label={`On vous doit · ${LABEL[r.type] ?? r.type}`} value={formatAmount(r.amount, r.currency)} tone="info" />)}
            {dash.debts.map((r) => <Stat key={`d-${r.type}-${r.currency}`} label={`Vous devez · ${LABEL[r.type] ?? r.type} (${r.count})`} value={formatAmount(r.amount, r.currency)} tone="warning" />)}
            {dash.pending_entries ? <Muted>{dash.pending_entries} dépense(s) en attente de validation.</Muted> : null}
            <Muted>{FINANCE_EXPLANATIONS.receivables}</Muted>
            <Muted>{FINANCE_EXPLANATIONS.debts}</Muted>
          </Card>
          <Card>
            <Subtitle>Stock et résultat</Subtitle>
            {dash.stock_value.map((s) => <Stat key={s.currency} label="Valeur du stock (au coût)" value={formatAmount(s.amount, s.currency)} />)}
            {dash.result.map((r) => (
              <StatRow key={r.currency}>
                <Stat label={`Chiffre d’affaires (${r.currency})`} value={formatAmount(r.revenue, r.currency)} tone="info" />
                <Stat label="Marge brute" value={formatAmount(r.gross_margin, r.currency)} />
                <Stat label="Résultat net estimé" value={formatAmount(r.net_result, r.currency)} tone={Number(r.net_result) >= 0 ? 'success' : 'danger'} />
              </StatRow>
            ))}
            <Muted>{FINANCE_EXPLANATIONS.stock}</Muted>
            <Muted>{FINANCE_EXPLANATIONS.revenue}</Muted>
            <Muted>{FINANCE_EXPLANATIONS.profit}</Muted>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
