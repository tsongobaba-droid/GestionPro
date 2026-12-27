import { useState } from 'react';
import { Text, View } from 'react-native';
import { useActiveCompany } from '../../../auth/session-context';
import { Availability, Chips, CURRENCIES, Explain, type Cur } from '../../../intelligence/components';
import { errorText, rpc } from '../../../lib/api';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, OnlineOnly, Screen, Subtitle } from '../../../ui/components';
import { colors } from '../../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

interface Answer { intent: string; currency: string; facts: string[]; estimates: string[]; recommendations: string[]; missing: string[]; note: string }
const EXAMPLES = ['Quel est mon rendement de séchage ?', 'Quelle zone est la plus rentable ?', 'Quels fournisseurs sont les plus fiables ?',
  'Combien puis-je acheter avec ma trésorerie ?', 'Quel prix maximum payer ?', 'Quel prix de vente viser ?'];

function Block({ title, items, color }: { title: string; items: string[]; color: string }) {
  if (!items.length) return null;
  return (
    <View style={{ marginTop: 8 }}>
      <Text style={{ fontWeight: '800', color }}>{title}</Text>
      {items.map((t, i) => <Text key={i} style={{ color: colors.text, marginTop: 2 }}>• {t}</Text>)}
    </View>
  );
}

/** Assistant d'analyse (Prompt 11 §13) : moteur interne, données de l'entreprise uniquement, jamais de chiffre inventé. */
export default function AssistantScreen() {
  const { companyId, active } = useActiveCompany();
  const { isOnline } = useSync();
  const [currency, setCurrency] = useState<Cur>(active.default_currency === 'CDF' ? 'CDF' : 'USD');
  const [q, setQ] = useState('');
  const [history, setHistory] = useState<{ q: string; a: Answer }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;

  async function ask(question: string) {
    if (question.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      const a = await rpc<Answer>('intelligence_assistant', { p_company: companyId, p_question: question.trim(), p_currency: currency });
      setHistory((h) => [{ q: question.trim(), a }, ...h].slice(0, 10));
      setQ('');
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  return (
    <Screen>
      <Card>
        <Availability offline={false} />
        <Chips options={CURRENCIES} value={currency} onChange={setCurrency} />
        <Field label="Votre question" value={q} onChangeText={setQ} placeholder="Ex. : quelle zone est la plus rentable ?" multiline />
        <Button label="Demander" onPress={() => void ask(q)} loading={busy} disabled={q.trim().length < 3} />
        <Subtitle>Exemples</Subtitle>
        {EXAMPLES.map((e) => <Button key={e} label={e} variant="link" onPress={() => void ask(e)} />)}
        <Explain>L’assistant répond seulement avec les données de votre entreprise que votre rôle permet de voir. Il sépare les faits, les estimations et les recommandations, et dit quand une donnée manque. Vos questions sont enregistrées dans le journal des analyses.</Explain>
      </Card>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {history.map(({ q: question, a }, i) => (
        <Card key={`${i}-${question}`}>
          <Text style={{ fontWeight: '800', color: colors.cacao }}>❓ {question}</Text>
          <Block title="📌 Faits (vos données)" items={a.facts} color={colors.text} />
          <Block title="📐 Estimations" items={a.estimates} color={colors.info} />
          <Block title="👉 Recommandations" items={a.recommendations} color={colors.green} />
          <Block title="⚠️ Données manquantes" items={a.missing} color={colors.warning} />
          <Explain>{a.note}</Explain>
        </Card>
      ))}
    </Screen>
  );
}
