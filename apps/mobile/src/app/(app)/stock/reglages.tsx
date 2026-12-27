import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { errorText, rpc } from '../../../lib/api';
import { useStockData } from '../../../stock/components';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, OnlineOnly, Screen, Title } from '../../../ui/components';
import { parseAmount } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Seuils des alertes de stock (Prompt 6 §12). */
export default function StockSettingsScreen() {
  const { companyId } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const s = useStockData(companyId);
  const cur = s.overview?.settings;
  const [edited, setF] = useState<{ low: string; hours: string; gap: string; days: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const f = edited ?? (cur ? { low: cur.low_stock_kg ?? '', hours: String(cur.transfer_overdue_hours), gap: cur.weight_gap_percent, days: String(cur.old_stock_days) } : { low: '', hours: '48', gap: '2', days: '90' });

  async function save() {
    setMessage(null);
    const low = f.low.trim() ? parseAmount(f.low, 3) : null;
    const gap = parseAmount(f.gap, 2);
    const hours = Number.parseInt(f.hours, 10);
    const days = Number.parseInt(f.days, 10);
    if ((f.low.trim() && low === null) || gap === null || !(hours > 0) || !(days > 0)) return setMessage({ kind: 'error', text: 'Valeurs invalides.' });
    try {
      await rpc('save_stock_settings', { p_company: companyId, p_low_stock_kg: low, p_transfer_overdue_hours: hours, p_weight_gap_percent: gap, p_old_stock_days: days });
      setMessage({ kind: 'success', text: 'Seuils enregistrés.' });
      void sync('manual');
    } catch (e) {
      setMessage({ kind: 'error', text: errorText(e) });
    }
  }

  return (
    <Screen>
      <OnlineOnly />
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>Seuils d’alerte du stock</Title>
        <Field label="Stock sec bas sous (kg, vide = pas d’alerte)" value={f.low} onChangeText={(v) => setF({ ...f, low: v })} keyboardType="decimal-pad" />
        <Field label="Transfert en retard après (heures)" value={f.hours} onChangeText={(v) => setF({ ...f, hours: v })} keyboardType="number-pad" />
        <Field label="Écart de poids important au-delà de (%)" value={f.gap} onChangeText={(v) => setF({ ...f, gap: v })} keyboardType="decimal-pad" />
        <Field label="Stock ancien après (jours)" value={f.days} onChangeText={(v) => setF({ ...f, days: v })} keyboardType="number-pad" />
        <Button label="Enregistrer" disabled={!isOnline} onPress={() => void save()} />
        <Muted>Les alertes s’affichent sur le tableau de bord des stocks.</Muted>
      </Card>
    </Screen>
  );
}
