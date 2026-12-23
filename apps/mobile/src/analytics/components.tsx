import { DATA_STATUSES, PERIOD_PRESETS, periodRange, type PeriodPreset } from '@cacao/core';
import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useActiveCompany } from '../auth/session-context';
import { rpc } from '../lib/api';
import { useRemote } from '../lib/use-remote';
import { useRefs } from '../purchases/refs';
import { supabase } from '../lib/supabase';
import { Banner, Button, Card, Field, Muted, Subtitle, Tag } from '../ui/components';
import { formatAmount, formatDate, formatKg } from '../ui/format';
import { colors, radius, spacing } from '../ui/theme';

/**
 * Tableau de bord général et analyses (Prompt 10) : filtres communs, petits graphiques adaptés au
 * téléphone, statut de fiabilité des chiffres et export des rapports (PDF et Excel).
 * Toutes les analyses sont calculées par le serveur, qui revérifie les permissions.
 */

export const ACCOUNT_KIND: Record<string, string> = { caisse: 'Caisse', banque: 'Banque', mobile_money: 'Mobile Money' };
export const todayIso = () => new Date().toISOString().slice(0, 10);
export type Amount = { currency: string; amount: string };
export const CURRENCY_FILTER = [{ value: '', label: 'Toutes devises' }, { value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }] as const;

/** Une valeur numérique serveur (texte) → nombre pour un graphique uniquement (jamais pour un calcul). */
export const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? 0 : Number(v));
export const pct = (v: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : `${v.replace('.', ',')} %`);
export const money = (v: string | null | undefined, cur: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : formatAmount(v, cur));
export const perKg = (v: string | null | undefined, cur: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : `${formatAmount(v, cur)}/kg`);
export const kg = (v: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : formatKg(v));

// ---------------------------------------------------------------------
// Filtres : période prédéfinie ou personnalisée, dépôt, zone, devise
// ---------------------------------------------------------------------
export interface Filters { preset: PeriodPreset; from: string; to: string; depot: string; zone: string; currency: string; buyer: string; customer: string; quality: string }

export function useFilters(initial: PeriodPreset = 'this_month') {
  const [f, setF] = useState<Filters>(() => ({ preset: initial, ...periodRange(initial === 'custom' ? 'this_month' : initial, todayIso()), depot: '', zone: '', currency: '', buyer: '', customer: '', quality: '' }));
  const set = useCallback((patch: Partial<Filters>) => setF((cur) => {
    const next = { ...cur, ...patch };
    if (patch.preset && patch.preset !== 'custom') Object.assign(next, periodRange(patch.preset, todayIso()));
    return next;
  }), []);
  const params = { depot_id: f.depot || null, zone_id: f.zone || null, currency: f.currency || null, buyer_id: f.buyer || null, customer_id: f.customer || null, quality: f.quality || null };
  return { f, set, params };
}

export function Chips<T extends string>(props: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.sm }}>
      {props.options.map((o) => {
        const on = o.value === props.value;
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => props.onChange(o.value)}
            style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.lg, borderWidth: 1, borderColor: on ? colors.cacao : colors.border, backgroundColor: on ? colors.cacao : colors.white }}>
            <Text style={{ color: on ? colors.white : colors.text, fontWeight: '600', fontSize: 13 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function FilterCard(props: { filters: ReturnType<typeof useFilters>; depot?: boolean; zone?: boolean; currency?: boolean; period?: boolean; extra?: ReactNode }) {
  const { companyId } = useActiveCompany();
  const refs = useRefs(companyId);
  const { f, set } = props.filters;
  const [open, setOpen] = useState(false);
  const summary = [props.period === false ? null : `${formatDate(f.from)} → ${formatDate(f.to)}`, f.depot ? refs.depotName(f.depot) : null, f.zone ? refs.zoneName(f.zone) : null,
    f.currency ? (f.currency === 'CDF' ? 'FC' : f.currency) : null].filter(Boolean).join(' · ');
  return (
    <Card>
      {props.period === false ? null : <Chips value={f.preset} onChange={(v) => set({ preset: v })} options={PERIOD_PRESETS.filter((p) => ['today', 'this_week', 'this_month', 'last_month', 'this_year', 'custom'].includes(p.value) || open)} />}
      {f.preset === 'custom' && props.period !== false ? (
        <>
          <Field label="Du (AAAA-MM-JJ)" value={f.from} onChangeText={(v) => set({ from: v })} />
          <Field label="Au (AAAA-MM-JJ)" value={f.to} onChangeText={(v) => set({ to: v })} />
        </>
      ) : null}
      <Muted>{summary || 'Toute l’entreprise'}</Muted>
      <Button label={open ? 'Masquer les filtres' : 'Plus de filtres'} variant="link" onPress={() => setOpen(!open)} />
      {open ? (
        <>
          {props.depot !== false && refs.activeDepots.length > 1 ? (
            <><Muted>Dépôt</Muted><Chips value={f.depot} onChange={(v) => set({ depot: v })} options={[{ value: '', label: 'Tous' }, ...refs.activeDepots.map((d) => ({ value: d.id, label: d.name }))]} /></>
          ) : null}
          {props.zone !== false && refs.activeZones.length > 0 ? (
            <><Muted>Zone</Muted><Chips value={f.zone} onChange={(v) => set({ zone: v })} options={[{ value: '', label: 'Toutes' }, ...refs.activeZones.map((z) => ({ value: z.id, label: z.name }))]} /></>
          ) : null}
          {props.currency !== false ? <><Muted>Devise</Muted><Chips value={f.currency} onChange={(v) => set({ currency: v })} options={CURRENCY_FILTER} /></> : null}
          {props.extra}
        </>
      ) : null}
    </Card>
  );
}

/** Charge une partie des analyses (achats, séchage, stocks, ventes, finance, rentabilité, acheteurs, zones). */
export function useSection<T>(section: string, filters: ReturnType<typeof useFilters>) {
  const { companyId } = useActiveCompany();
  const { f, params } = filters;
  const key = JSON.stringify(params);
  const load = useCallback(
    () => rpc<T & Restrictable>('analytics_section', { p_company: companyId, p_section: section, p_from: f.from, p_to: f.to, p_filters: JSON.parse(key) as object }),
    [companyId, section, f.from, f.to, key],
  );
  return useRemote(load, null as (T & Restrictable) | null);
}

// ---------------------------------------------------------------------
// Statut de fiabilité, partie non autorisée, note explicative
// ---------------------------------------------------------------------
export interface Restrictable { restricted?: boolean; status?: string; note?: string }
const STATUS_TONE: Record<string, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = { confirmed: 'success', estimated: 'info', provisional: 'warning', incomplete: 'warning', unavailable: 'neutral' };
export function StatusTag({ status }: { status: string | null | undefined }) {
  if (!status) return null;
  return <Tag label={DATA_STATUSES.find((s) => s.value === status)?.label ?? status} tone={STATUS_TONE[status] ?? 'neutral'} />;
}
export function Restricted({ data }: { data: Restrictable | null | undefined }) {
  if (!data?.restricted) return null;
  return <Banner kind="info">{data.note ?? 'Vous n’avez pas l’autorisation de consulter cette partie.'}</Banner>;
}
export function Note({ children }: { children: ReactNode }) {
  return <Text style={{ color: colors.muted, fontSize: 12, fontStyle: 'italic', marginTop: spacing.xs }}>{children}</Text>;
}
export function SectionHeader({ title, status }: { title: string; status?: string | null }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
      <View style={{ flex: 1 }}><Subtitle>{title}</Subtitle></View>
      <StatusTag status={status} />
    </View>
  );
}
export function Line({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, gap: spacing.sm }}>
      <Text style={{ color: colors.muted, flex: 1 }}>{label}</Text>
      <Text style={{ color: onPress ? colors.info : colors.text, fontWeight: '700', textAlign: 'right' }}>{value}{onPress ? ' ›' : ''}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------
// Graphiques légers (barres horizontales et colonnes) adaptés à Android
// ---------------------------------------------------------------------
export interface Bar { label: string; value: number; display: string }
export function BarChart({ bars, color = colors.cacaoLight, empty = 'Aucune donnée sur la période.' }: { bars: Bar[]; color?: string; empty?: string }) {
  if (!bars.length) return <Muted>{empty}</Muted>;
  const max = Math.max(...bars.map((b) => Math.abs(b.value)), 0.0001);
  return (
    <View style={{ gap: 6, marginVertical: spacing.xs }}>
      {bars.map((b, i) => (
        <View key={`${b.label}-${i}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: colors.text, fontSize: 13, flex: 1 }} numberOfLines={1}>{b.label}</Text>
            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>{b.display}</Text>
          </View>
          <View style={{ height: 8, backgroundColor: colors.cream, borderRadius: 4, overflow: 'hidden' }}>
            <View style={{ width: `${Math.max(2, (Math.abs(b.value) / max) * 100)}%`, height: 8, backgroundColor: b.value < 0 ? colors.danger : color, borderRadius: 4 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Évolution dans le temps (colonnes), pour une seule devise ou une seule unité à la fois. */
export function ColumnChart({ points, color = colors.green }: { points: { label: string; value: number }[]; color?: string }) {
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.value), 0.0001);
  return (
    <View style={{ marginVertical: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 90, gap: 2 }}>
        {points.map((p, i) => (
          <View key={i} style={{ flex: 1, height: `${Math.max(3, (p.value / max) * 100)}%`, backgroundColor: color, borderTopLeftRadius: 3, borderTopRightRadius: 3 }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.muted, fontSize: 11 }}>{points[0]?.label}</Text>
        <Text style={{ color: colors.muted, fontSize: 11 }}>{points[points.length - 1]?.label}</Text>
      </View>
    </View>
  );
}

export const shortDate = (iso: string) => formatDate(iso).slice(0, 5);
export const currencies = (rows: { currency: string }[]) => [...new Set(rows.map((r) => r.currency))];

// ---------------------------------------------------------------------
// Rapports (PDF / Excel)
// ---------------------------------------------------------------------
export interface AnalyticsReport {
  title: string; company: string; from: string; to: string; generated_at: string;
  columns: string[]; rows: (string | null)[][]; indicators: (string | null)[][]; observations: string[]; summary: string;
}
const esc = (s: string | null | undefined) => (s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** Rapport de gestion complet : entreprise, période, date de génération, indicateurs, tableau, observations, synthèse. */
export function reportHtml(r: AnalyticsReport, logoPath: string | null) {
  const logo = logoPath ? supabase.storage.from('company-logos').getPublicUrl(logoPath).data.publicUrl : null;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:Helvetica,Arial,sans-serif;color:#222;padding:24px;font-size:12px}
    header{display:flex;align-items:center;gap:12px;border-bottom:2px solid #5a3a1b;padding-bottom:8px}
    header img{width:56px;height:56px;object-fit:cover;border-radius:6px} h1{font-size:18px;margin:0} h2{font-size:14px;margin:16px 0 6px;color:#4E342E}
    table{width:100%;border-collapse:collapse} th,td{padding:4px;border-bottom:1px solid #eee;text-align:left;vertical-align:top} th{background:#f6efe7}
    .ind td:last-child{text-align:right;font-weight:700} .sum{background:#f5efe6;padding:8px;border-radius:6px}
  </style></head><body>
    <header>${logo ? `<img src="${esc(logo)}"/>` : ''}<div><h1>${esc(r.company)}</h1><div>${esc(r.title)}</div>
      <div>Période du ${esc(formatDate(r.from))} au ${esc(formatDate(r.to))} · généré le ${esc(new Date(r.generated_at).toLocaleString('fr-FR'))}</div></div></header>
    ${r.indicators.length ? `<h2>Indicateurs</h2><table class="ind">${r.indicators.map((i) => `<tr><td>${esc(i[0])}</td><td>${esc(i[1] ?? 'non disponible')}</td></tr>`).join('')}</table>` : ''}
    <h2>Détail</h2>
    ${r.rows.length ? `<table><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${r.rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v ?? '—')}</td>`).join('')}</tr>`).join('')}</table>` : '<p>Aucune ligne sur la période.</p>'}
    ${r.observations.length ? `<h2>Observations</h2><ul>${r.observations.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <h2>Synthèse</h2><p class="sum">${esc(r.summary)}</p>
    <p style="font-size:10px;color:#777;margin-top:24px">CACAO PROFIT — KING TECH SOLUTIONS. Les chiffres « non disponibles » manquent de données : ils ne sont jamais estimés au hasard.</p>
  </body></html>`;
}

/** Lignes du fichier Excel : indicateurs, tableau, observations et synthèse dans un seul CSV. */
export function reportCsvRows(r: AnalyticsReport): { headers: string[]; rows: string[][] } {
  const width = Math.max(r.columns.length, 2);
  const pad = (row: string[]) => [...row, ...Array<string>(Math.max(0, width - row.length)).fill('')];
  const rows: string[][] = [
    pad([r.company, r.title]), pad([`Du ${formatDate(r.from)} au ${formatDate(r.to)}`, `Généré le ${new Date(r.generated_at).toLocaleString('fr-FR')}`]), pad([]),
    ...r.indicators.map((i) => pad([i[0] ?? '', i[1] ?? 'non disponible'])), pad([]),
    r.columns, ...r.rows.map((row) => pad(row.map((v) => v ?? ''))), pad([]),
    ...r.observations.map((o) => pad(['Observation', o])), pad(['Synthèse', r.summary]),
  ];
  return { headers: pad(['CACAO PROFIT', 'Rapport de gestion']), rows };
}

export function useAnalyticsRpc<T>(fn: string, args: Record<string, unknown>) {
  const key = JSON.stringify(args);
  const load = useCallback(() => rpc<T>(fn, JSON.parse(key) as Record<string, unknown>), [fn, key]);
  return useRemote(load, null as T | null);
}

export { formatAmount, formatKg };
