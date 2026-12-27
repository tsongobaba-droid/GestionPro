import { dec, yieldForecast, type YieldForecast } from '@cacao/core';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import {
  Availability, ConfidenceTag, ContextInfo, Explain, kgs, NumField, Row, THEORETICAL_NOTE, toNum, useForm, useIntelContext, useSaveSimulation,
} from '../../../intelligence/components';
import { Banner, Button, Card, Screen, Subtitle, Toggle } from '../../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Calculateur de rendement (Prompt 11 §7) : A théorique, B corrigé par l'historique, C réel — hors connexion. */
export default function YieldCalculator() {
  const { active } = useActiveCompany();
  const { ctx, at } = useIntelContext(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const { f, set } = useForm({ wet: '', moisture: '', target: '8', real: '' });
  const [useHistory, setUseHistory] = useState(true);
  const [saved, setSaved] = useState(false);
  const save = useSaveSimulation();
  const wet = toNum(f.wet), m = toNum(f.moisture), t = toNum(f.target);
  let r: YieldForecast | null = null;
  let error: string | null = null;
  if (wet && m && t) {
    try {
      const factor = useHistory ? ctx?.correction.factor ?? null : null;
      r = yieldForecast(wet, m, t, [], toNum(f.real));
      if (factor) {
        // Facteur calculé par le serveur sur vos lots réels (Σ réel ÷ Σ théorique), copié pour le travail hors connexion.
        const corrected = dec(r.theoreticalKg).times(factor).toFixed(3);
        r = { ...r, correctedKg: corrected, theoreticalVsCorrectedKg: dec(corrected).minus(r.theoreticalKg).toFixed(3) };
      }
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
  }
  const corr = ctx?.correction;
  return (
    <Screen>
      <Card>
        <Availability offline />
        <NumField label="Poids humide (kg)" value={f.wet} onChange={set('wet')} />
        <NumField label="Humidité initiale (%)" value={f.moisture} onChange={set('moisture')} />
        <NumField label="Humidité cible (%)" value={f.target} onChange={set('target')} />
        <NumField label="Poids sec réel, après pesée (facultatif)" value={f.real} onChange={set('real')} />
        <Toggle label="Estimation corrigée par mon historique" value={useHistory} onChange={setUseHistory} hint={corr?.explanation ?? 'Historique non copié sur ce téléphone.'} />
        <ContextInfo at={at} />
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {r ? (
        <Card>
          <Subtitle>Trois niveaux, à ne pas confondre</Subtitle>
          <Row label="A. Poids sec théorique (formule)" value={kgs(r.theoreticalKg)} strong />
          <Row label="Perte théorique" value={kgs(r.theoreticalLossKg)} />
          <Row label="B. Estimation corrigée (historique)" value={r.correctedKg ? kgs(r.correctedKg) : 'historique insuffisant'} strong />
          {r.theoreticalVsCorrectedKg ? <Row label="Écart B − A" value={kgs(r.theoreticalVsCorrectedKg)} /> : null}
          <Row label="C. Poids réel" value={r.realKg ? kgs(r.realKg) : 'pas encore pesé'} strong />
          {r.theoreticalVsRealKg ? <Row label="Écart C − A" value={kgs(r.theoreticalVsRealKg)} /> : null}
          {corr?.factor && useHistory ? <ConfidenceTag c={corr.confidence} /> : null}
          {!corr?.factor ? <Explain>Moins de 3 lots terminés avec un poids théorique : seule la formule théorique est utilisée.</Explain> : null}
          <Explain>Formule : poids sec = poids humide × (100 − humidité initiale) ÷ (100 − humidité cible). Exemple : 1 000 kg à 12 % → 8 % = 956,52 kg (perte 43,48 kg). {THEORETICAL_NOTE}</Explain>
          <Button label="💾 Enregistrer" variant="secondary" onPress={() => void save({ kind: 'yield', quantity_kg: wet, moisture_pct: m, target_moisture: t,
            predicted_dry_kg: r?.correctedKg ?? r?.theoreticalKg, yield_source: r?.correctedKg ? 'corrected' : 'theoretical', results: r }).then(() => setSaved(true))} />
          {saved ? <Banner kind="success">Enregistré (envoi à la prochaine synchronisation).</Banner> : null}
        </Card>
      ) : null}
    </Screen>
  );
}
