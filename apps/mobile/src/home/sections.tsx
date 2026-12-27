import { budgetAlert, dec, selectPriceRule, weightLabel, type BudgetAlert, type PriceRule } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { BudgetRow } from '../app/(app)/index';
import { useActiveCompany } from '../auth/session-context';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { t } from '../i18n';
import { tx } from '../i18n/translate';
import { useLocal } from '../purchases/refs';
import { listSuppliers } from '../purchases/store';
import { STAFF_CACHE, type BuyerSummary } from '../staff/store';
import { Card, ListItem, Muted, Stat, StatRow, Subtitle } from '../ui/components';
import { formatAmount, formatDateTime, formatKg, formatPrice } from '../ui/format';
import { Icon } from '../ui/icon';
import { colors, font, radius, spacing } from '../ui/theme';
import type { HomeSummary, MoneyLine } from './store';

const go = (href: string) => () => router.push(href as Href);
export const weight = (kg: string) => {
  const w = weightLabel(kg);
  return `${w.value.replace('.', ',')} ${w.unit}`;
};
/** Une ligne par devise : jamais de total qui mélange FC et USD. */
/** Montants d'accueil : les francs s'affichent sans centimes, qui n'existent pas en pratique (les écrans détaillés restent exacts). */
const money = (list: MoneyLine[] | undefined) => {
  const l = (list ?? []).filter((x) => !dec(x.amount).isZero());
  return l.length ? l.map((x) => (x.currency === 'CDF' ? formatAmount(x.amount, x.currency).replace(/,\d+/, '') : formatAmount(x.amount, x.currency)).replace(/ /g, '\u00a0')).join('\n') : '0';
};

/** Grand chiffre de l'accueil : icône, libellé, valeur, précision éventuelle. */
function Kpi({ icon, label, value, detail, tone = 'neutral', href }: { icon: string; label: string; value: string; detail?: string; tone?: 'neutral' | 'good' | 'bad' | 'warn'; href: string }) {
  const fg = tone === 'good' ? colors.green : tone === 'bad' ? colors.danger : tone === 'warn' ? colors.warning : colors.cacao;
  const longest = Math.max(...value.split('\n').map((l) => l.length));
  const small = longest > 10 || value.includes('\n');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${tx(label)} : ${value} ${detail ?? ''}`} onPress={go(href)} style={({ pressed }) => [styles.kpi, pressed && { opacity: 0.75 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name={icon} size={18} color={fg} />
        <Text style={{ color: colors.muted, fontSize: font.small, fontWeight: '600', flexShrink: 1 }}>{tx(label)}</Text>
      </View>
      <Text style={{ color: fg, fontSize: longest > 12 ? font.body : small ? font.large : font.figure, fontWeight: '800', lineHeight: small ? 23 : 30 }}>{value}</Text>
      {detail ? <Text style={{ color: colors.muted, fontSize: font.small }}>{tx(detail)}</Text> : null}
    </Pressable>
  );
}

/** Direction et finance : la journée, le cacao, l'argent, le résultat. Seules les parties autorisées sont renvoyées par le serveur. */
export function ManagerHome({ s, at }: { s: HomeSummary | null; at: string | null }) {
  if (!s) return <Card><Muted>Les chiffres du jour s’afficheront après la première synchronisation avec Internet.</Muted></Card>;
  const n = (x: number, one: string, many: string) => `${x} ${tx(x > 1 ? many : one)}`;
  return (
    <>
      {s.purchases || s.sales || s.finance ? (
        <>
          <Subtitle>Aujourd’hui</Subtitle>
          <View style={styles.grid}>
            {s.purchases ? <Kpi icon="shopping-cart" label="Cacao acheté" value={weight(s.purchases.kg)} detail={n(s.purchases.count, 'achat', 'achats')} href="/achats" /> : null}
            {s.purchases ? <Kpi icon="banknote" label="Montant des achats" value={money(s.purchases.amounts)} href="/achats" /> : null}
            {s.sales ? <Kpi icon="handshake" label="Ventes" value={money(s.sales.amounts)} detail={`${weight(s.sales.kg)} · ${n(s.sales.count, 'vente', 'ventes')}`} tone={s.sales.count ? 'good' : 'neutral'} href="/ventes/liste" /> : null}
            {s.finance ? <Kpi icon="receipt-text" label="Dépenses" value={money(s.finance.expenses_today)} href="/finance/operations" /> : null}
          </View>
        </>
      ) : null}
      {s.stock ? (
        <>
          <Subtitle>Votre cacao</Subtitle>
          <View style={styles.grid}>
            <Kpi icon="warehouse" label="Cacao sec en stock" value={weight(s.stock.dry)} href="/stock" />
            <Kpi icon="droplets" label="Cacao humide en stock" value={weight(s.stock.wet)} href="/stock" />
            <Kpi icon="sun" label="En séchage" value={weight(s.stock.drying)} detail={n(s.stock.lots_open, 'lot en cours', 'lots en cours')} href="/sechage" />
            <Kpi icon="truck" label="En route" value={weight(s.stock.transit)} detail={s.stock.transfers_to_receive ? n(s.stock.transfers_to_receive, 'à recevoir', 'à recevoir') : undefined} href="/stock/transferts" />
          </View>
        </>
      ) : null}
      {s.finance ? (
        <>
          <Subtitle>Votre argent</Subtitle>
          <View style={styles.grid}>
            <Kpi icon="wallet" label="Trésorerie" value={money(s.finance.treasury)} detail="caisses, banques, Mobile Money" href="/finance/comptes" />
            <Kpi icon="trending-up" label="On vous doit" value={money(s.finance.receivables)} href="/finance/creances" />
            <Kpi icon="trending-down" label="Vous devez" value={money(s.finance.debts)} tone={money(s.finance.debts) === '0' ? 'neutral' : 'warn'} href="/finance/dettes" />
          </View>
        </>
      ) : null}
      {s.result?.length ? (
        <Card>
          <Subtitle>Résultat du mois</Subtitle>
          {s.result.map((r) => (
            <StatRow key={r.currency}>
              <Stat label={`Estimé (${r.currency === 'CDF' ? 'FC' : r.currency})`} value={formatAmount(r.estimated, r.currency)} tone="info" icon="chart-column" onPress={go('/finance/resultats')} />
              <Stat label="Réalisé" value={formatAmount(r.realized, r.currency)} tone={dec(r.realized).lt(0) ? 'danger' : 'success'} icon="circle-check" onPress={go('/finance/resultats')} />
            </StatRow>
          ))}
          <Muted>Estimé : toutes les ventes du mois avec les coûts connus. Réalisé : seulement les ventes livrées dont les coûts sont définitifs.</Muted>
        </Card>
      ) : null}
      {at ? <Muted>Chiffres du {formatDateTime(at)}</Muted> : null}
    </>
  );
}

const TONE: Record<BudgetAlert, 'success' | 'warning' | 'danger' | 'info'> = { ok: 'success', low: 'warning', exhausted: 'danger', exceeded: 'danger', needs_allocation: 'info' };

/** Acheteur de terrain : son argent, son prix autorisé, ses achats. Tout vient du téléphone, même sans Internet. */
export function BuyerHome() {
  const { companyId, userId, active } = useActiveCompany();
  const budgets = (useCached<BudgetRow[]>(cacheKey(companyId, 'budgets'))?.value ?? []).filter((b) => b.buyer_id === userId && b.currency);
  const rules = useCached<PriceRule[]>(cacheKey(companyId, 'price_rules'))?.value ?? [];
  const summary = useCached<BuyerSummary>(cacheKey(companyId, STAFF_CACHE.summary))?.value;
  const suppliers = useLocal((db) => listSuppliers(db, companyId), [], [companyId]);
  const today = useLocal((db) => db.getAllAsync<{ net_kg: string }>(
    "SELECT net_kg FROM purchases WHERE company_id = ? AND buyer_id = ? AND status IN ('validated','pending_approval') AND purchased_at >= ?",
    [companyId, userId, new Date(new Date().setHours(0, 0, 0, 0)).toISOString()]), [], [companyId, userId]);
  const recent = useLocal((db) => db.getAllAsync<{ id: string; number: string | null; supplier_name: string | null; net_kg: string; total_amount: string; currency: string; purchased_at: string; sync_state: string }>(
    `SELECT p.id, p.number, s.name AS supplier_name, p.net_kg, p.total_amount, p.currency, p.purchased_at, p.sync_state FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.company_id = ? AND p.buyer_id = ? ORDER BY p.purchased_at DESC LIMIT 4`, [companyId, userId]), [], [companyId, userId]);
  const rule = selectPriceRule(rules, { currency: active.default_currency, userId, roleId: active.role_id, zoneId: null, date: new Date().toISOString().slice(0, 10) });
  const kg = today.reduce((a, p) => a.plus(dec(p.net_kg)), dec(0)).toFixed();
  const justify = (summary?.cash ?? []).filter((c) => dec(c.to_justify).gt(0));
  return (
    <>
      <Card>
        <Subtitle>Mon argent</Subtitle>
        {budgets.length === 0 ? <Muted>Aucun budget ne vous est confié pour le moment.</Muted> : budgets.map((b) => (
          <StatRow key={b.currency}>
            <Stat label={t().labels.budgetAlert[budgetAlert({ amount: b.allocated, used: b.used })]} value={formatAmount(b.remaining, b.currency)} tone={TONE[b.alert]} icon="wallet" onPress={go('/budgets')} />
            <Stat label="Déjà utilisé" value={formatAmount(b.used, b.currency)} onPress={go('/budgets')} />
          </StatRow>
        ))}
        {justify.length ? <Stat label="À justifier" value={justify.map((c) => formatAmount(c.to_justify, c.currency)).join(' + ')} tone="warning" icon="receipt-text" onPress={go('/personnel/mon-espace')} /> : null}
      </Card>
      <View style={styles.grid}>
        <Kpi icon="tag" label="Prix maximum par kg" value={rule?.maxPrice ? formatPrice(rule.maxPrice, rule.currency) : 'Non fixé'} href="/prix" />
        <Kpi icon="scale" label="Acheté aujourd’hui" value={weight(kg)} detail={`${today.length} ${tx(today.length > 1 ? 'achats' : 'achat')}`} tone={today.length ? 'good' : 'neutral'} href="/achats" />
        <Kpi icon="users" label="Mes fournisseurs" value={String(suppliers.filter((s) => s.status === 'active').length)} href="/fournisseurs" />
      </View>
      {recent.length ? (
        <Card>
          <Subtitle>Mes derniers achats</Subtitle>
          {recent.map((p) => (
            <ListItem key={p.id} icon={p.sync_state === 'local' ? 'cloud-upload' : 'shopping-cart'} title={`${p.supplier_name ?? '—'} · ${formatKg(p.net_kg)}`}
                      subtitle={`${formatAmount(p.total_amount, p.currency)} · ${formatDateTime(p.purchased_at)}${p.sync_state === 'local' ? ` · ${tx('pas encore envoyé')}` : ''}`} onPress={go(`/achats/${p.id}`)} />
          ))}
        </Card>
      ) : null}
    </>
  );
}

/** Responsable de dépôt : ce qu'il a, ce qui entre, ce qui sort, ce qui arrive. */
export function DepotHome({ s, at }: { s: HomeSummary | null; at: string | null }) {
  const k = s?.stock;
  if (!k) return <Card><Muted>Votre stock s’affichera après la première synchronisation avec Internet.</Muted></Card>;
  if (k.depots === 0) return <Card><Muted>Aucun dépôt ne vous est affecté. Demandez à votre responsable.</Muted></Card>;
  return (
    <>
      <Subtitle>Mon stock</Subtitle>
      <View style={styles.grid}>
        <Kpi icon="warehouse" label="Cacao sec" value={weight(k.dry)} href="/stock" />
        <Kpi icon="droplets" label="Cacao humide" value={weight(k.wet)} href="/stock" />
        <Kpi icon="sun" label="En séchage" value={weight(k.drying)} detail={`${k.lots_open} ${tx(k.lots_open > 1 ? 'lots présents' : 'lot présent')}`} href="/stock" />
        <Kpi icon="arrow-left-right" label="Transferts en cours" value={String(k.transfers_open)} detail={k.transfers_to_receive ? `${k.transfers_to_receive} ${tx('à recevoir')}` : undefined} tone={k.transfers_to_receive ? 'warn' : 'neutral'} href="/stock/transferts" />
      </View>
      <Subtitle>Aujourd’hui</Subtitle>
      <View style={styles.grid}>
        <Kpi icon="arrow-down" label="Entrées" value={weight(k.in_today)} tone="good" href="/stock/mouvements" />
        <Kpi icon="arrow-up" label="Sorties" value={weight(k.out_today)} href="/stock/mouvements" />
      </View>
      {at ? <Muted>Chiffres du {formatDateTime(at)}</Muted> : null}
    </>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  kpi: { flexGrow: 1, flexBasis: '46%', backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 4, minHeight: 92 },
});
