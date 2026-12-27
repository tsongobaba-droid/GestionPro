import {
  CONFIDENCE_LABELS, RECOMMENDATION_NOTE, RISK_LABELS, type Confidence, type Recommendation, type RiskAssessment, type RiskLevel,
} from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../auth/session-context';
import { cacheKey } from '../db/cache';
import { useCached } from '../db/use-cached';
import { Chips } from '../analytics/components';
import { useSync } from '../sync/sync-context';
import { Card, Field, Subtitle, Tag } from '../ui/components';
import { Icon } from '../ui/icon';
import { colors, font, radius, spacing } from '../ui/theme';
import { tx, txNode } from '../i18n/translate';
import { INTEL_CACHE, intelOp, type IntelContext } from './store';

export { Chips };

/** Nombre saisi au clavier (virgule ou point) → texte décimal, ou null s'il est vide ou invalide. */
export function toNum(input: string): string | null {
  const s = input.trim().replace(/[\s\u202f]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null;
}
/** Valeur affichée avec virgule (2 décimales par défaut). */
export function fmt(v: string | null | undefined, digits = 2): string {
  if (v === null || v === undefined || v === '') return 'non disponible';
  const n = Number(v);
  if (!Number.isFinite(n)) return 'non disponible';
  return n.toLocaleString('fr-FR', { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits });
}
/** Phrases produites par les calculs : nombres écrits à la française (69.8 → 69,8). */
export const frText = (s: string) => s.replace(/(\d)\.(\d)/g, '$1,$2');
export const cur = (c: string) => (c === 'CDF' ? 'FC' : c);
export const amount = (v: string | null | undefined, c: string) => (v === null || v === undefined ? 'non disponible' : `${fmt(v)} ${cur(c)}`);
export const unitPrice = (v: string | null | undefined, c: string) => (v === null || v === undefined ? 'non disponible' : `${fmt(v, 4)} ${cur(c)}/kg`);
export const kgs = (v: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : `${fmt(v, 3)} kg`);
export const pcts = (v: string | null | undefined) => (v === null || v === undefined ? 'non disponible' : `${fmt(v)} %`);

/** État simple d'un formulaire de calculateur (valeurs texte saisies). */
export function useForm<T extends Record<string, string>>(initial: T) {
  const [f, setF] = useState<T>(initial);
  const set = (k: keyof T) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  return { f, set, setF };
}

export function NumField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const bad = value.trim() !== '' && toNum(value) === null;
  return <Field label={label} value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder={hint} error={bad ? 'Nombre invalide' : null} />;
}

export const CURRENCIES = [{ value: 'USD', label: 'USD' }, { value: 'CDF', label: 'FC' }] as const;
export type Cur = (typeof CURRENCIES)[number]['value'];

/** Indique clairement si l'écran marche hors connexion ou s'il lui faut Internet. */
export function Availability({ offline }: { offline: boolean }) {
  return <Tag label={offline ? '📴 Fonctionne hors connexion' : '🌐 Connexion nécessaire'} tone={offline ? 'success' : 'info'} />;
}

export function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, gap: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.cacaoSoft }}>
      <Text style={{ color: colors.muted, fontSize: font.body, flex: 1 }}>{tx(label)}</Text>
      <Text style={{ color: colors.text, fontSize: strong ? font.large : font.body, fontWeight: strong ? '800' : '600', textAlign: 'right', flexShrink: 1 }}>{value}</Text>
    </View>
  );
}

/** Nature d'un résultat : théorique (formule), estimé (corrigé par l'historique ou prévu), réel (pesé, payé). Texte, icône et couleur. */
export type Nature = 'theoretical' | 'estimated' | 'real';
const NATURE: Record<Nature, { label: string; text: string; icon: string; fg: string; bg: string }> = {
  theoretical: { label: 'Théorique', text: 'Calculé avec l’humidité seulement', icon: 'calculator', fg: colors.info, bg: colors.infoLight },
  estimated: { label: 'Estimé', text: 'Prévision : le résultat réel peut être différent', icon: 'lightbulb', fg: colors.gold, bg: colors.goldLight },
  real: { label: 'Réel', text: 'Pesé, vendu ou payé', icon: 'circle-check', fg: colors.green, bg: colors.greenLight },
};
/** Bloc de résultats d'une même nature : on ne confond jamais une prévision et un fait. */
export function ResultBlock({ nature, children }: { nature: Nature; children: ReactNode }) {
  const n = NATURE[nature];
  return (
    <View style={{ borderLeftWidth: 5, borderLeftColor: n.fg, backgroundColor: colors.white, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: n.bg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
        <Icon name={n.icon} size={20} color={n.fg} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: n.fg, fontWeight: '800', fontSize: font.body + 1 }}>{tx(n.label)}</Text>
          <Text style={{ color: n.fg, fontSize: font.small }}>{tx(n.text)}</Text>
        </View>
      </View>
      <View style={{ padding: spacing.md }}>{children}</View>
    </View>
  );
}
/** La réponse d'abord : un grand chiffre et sa signification. */
export function Verdict({ label, value, detail, good }: { label: string; value: string; detail?: string | null; good: boolean | null }) {
  const bg = good === null ? colors.cacao : good ? colors.green : colors.danger;
  return (
    <View accessible accessibilityLabel={`${tx(label)} : ${value}. ${detail ?? ''}`} style={{ backgroundColor: bg, borderRadius: radius.md, padding: spacing.lg, gap: 4 }}>
      <Text style={{ color: colors.white, fontSize: font.body, fontWeight: '600' }}>{tx(label)}</Text>
      <Text style={{ color: colors.white, fontSize: 30, fontWeight: '900' }}>{value}</Text>
      {detail ? <Text style={{ color: colors.white, fontSize: font.body - 1 }}>{tx(detail)}</Text> : null}
    </View>
  );
}

export function Explain({ children }: { children: ReactNode }) {
  return <Text style={{ color: colors.muted, fontSize: font.small, lineHeight: 19 }}>{txNode(children)}</Text>;
}

export const THEORETICAL_NOTE = 'Calcul théorique : les pertes réelles peuvent varier selon les impuretés, les fèves défectueuses, la manutention et les conditions de séchage. Une estimation n’est jamais une garantie.';

/** Contexte historique (rendement corrigé, prix moyens) : copie locale, rafraîchie à chaque synchronisation. */
export function useIntelContext(currency: string): { ctx: IntelContext | null; at: string | null } {
  const { companyId } = useActiveCompany();
  const c = useCached<Record<string, IntelContext>>(cacheKey(companyId, INTEL_CACHE.context));
  return { ctx: c?.value[currency] ?? null, at: c?.at ?? null };
}

const RISK_TONE: Record<RiskLevel, 'success' | 'info' | 'warning' | 'danger'> = { low: 'success', moderate: 'info', high: 'warning', very_high: 'danger' };
export function RiskTag({ level }: { level: RiskLevel | null | undefined }) {
  return level ? <Tag label={`Risque ${RISK_LABELS[level].toLowerCase()}`} tone={RISK_TONE[level]} /> : <Tag label="Risque non évalué" />;
}
export function ConfidenceTag({ c }: { c: Confidence }) {
  return <Tag label={`Confiance : ${CONFIDENCE_LABELS[c]}`} tone={c === 'high' ? 'success' : c === 'medium' ? 'info' : 'neutral'} />;
}

export function RiskCard({ risk }: { risk: RiskAssessment }) {
  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Subtitle>Analyse des risques</Subtitle>
        <RiskTag level={risk.level} />
      </View>
      {risk.factors.map((f) => (
        <View key={f.code} style={{ paddingVertical: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>{f.label}</Text>
            <RiskTag level={f.level} />
          </View>
          <Text style={{ color: colors.muted, fontSize: font.small }}>{frText(f.explanation)}</Text>
        </View>
      ))}
      {risk.notEvaluated.length ? <Explain>Non évalué (donnée absente, rien n’est inventé) : {risk.notEvaluated.join(' ; ')}.</Explain> : null}
      <Explain>{risk.explanation}</Explain>
    </Card>
  );
}

export function RecommendationsCard({ recs }: { recs: Recommendation[] }) {
  if (!recs.length) return null;
  return (
    <Card>
      <Subtitle>Recommandations</Subtitle>
      {recs.map((r, i) => (
        <View key={`${r.code}-${i}`} style={{ paddingVertical: spacing.sm, borderBottomWidth: i < recs.length - 1 ? 1 : 0, borderColor: colors.border }}>
          <Text style={{ color: colors.cacao, fontWeight: '800' }}>{i === 0 ? '' : '• '}{r.label}</Text>
          <Text style={{ color: colors.text }}>{frText(r.reason)}</Text>
          {r.data.length ? <Text style={{ color: colors.muted, fontSize: font.small }}>Données : {frText(r.data.join(' · '))}</Text> : null}
          <Text style={{ color: colors.muted, fontSize: font.small }}>Hypothèses : {frText(r.assumptions.join(' · '))}</Text>
          {r.risks.length ? <Text style={{ color: colors.muted, fontSize: font.small }}>Risques : {r.risks.join(', ')}</Text> : null}
          <View style={{ marginTop: 4 }}><ConfidenceTag c={r.confidence} /></View>
        </View>
      ))}
      <Explain>{RECOMMENDATION_NOTE}</Explain>
    </Card>
  );
}

/** Pastille « en ligne / hors ligne » et date de la copie locale du contexte. */
export function ContextInfo({ at }: { at: string | null }) {
  const { isOnline } = useSync();
  return (
    <Explain>
      {at ? `Historique copié le ${new Date(at).toLocaleString('fr-FR')}.` : 'Historique pas encore copié sur ce téléphone : synchronisez une fois avec Internet.'}
      {isOnline ? '' : ' Vous êtes hors connexion : les calculs utilisent cette copie.'}
    </Explain>
  );
}

/** Enregistre une simulation dans la file d'envoi (hors connexion possible ; privée par défaut). */
export function useSaveSimulation() {
  const db = useSQLiteContext();
  const { companyId, userId, deviceId } = useActiveCompany();
  const { notifyChange } = useSync();
  return async (payload: Record<string, unknown>) => {
    const id = await intelOp(db, { companyId, userId, deviceId: deviceId ?? '' }, 'simulation.save', payload);
    notifyChange();
    return id;
  };
}
