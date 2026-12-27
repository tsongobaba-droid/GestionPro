import { dec, newId, toFixedString } from '@cacao/core';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useSession } from '../../auth/session-context';
import { enqueue } from '../../db/outbox-store';
import { useLocalQuery } from '../../db/use-local-query';
import { t } from '../../i18n';
import { errorText, rpc } from '../../lib/api';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Field, Muted, Screen, Title } from '../../ui/components';
import { colors } from '../../ui/theme';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

interface RateRow {
  id: string;
  rate: string;
  rate_date: string;
  sync_state: 'local' | 'synced';
  cancelled_at: string | null;
  op_status: string | null;
  server_message: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);

/** Valide une saisie décimale positive sans jamais passer par un nombre flottant. */
function parseRate(input: string): string | null {
  const s = input.trim().replace(',', '.');
  if (!/^\d+(\.\d{1,8})?$/.test(s)) return null;
  return dec(s).gt(0) ? toFixedString(s, 8) : null;
}

function formatRate(rate: string): string {
  return dec(rate).toDecimalPlaces(8).toString().replace('.', ',');
}

export default function ExchangeRatesScreen() {
  const tr = t();
  const db = useSQLiteContext();
  const { session, active, deviceId, can } = useSession();
  const { notifyChange, version, isOnline } = useSync();
  const [rate, setRate] = useState('');
  const [date, setDate] = useState(today());
  const [errors, setErrors] = useState<{ rate?: string | null; date?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const allowed = can('exchange_rates.manage');
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const companyId = active?.company_id ?? null;
  const query = useCallback(async (): Promise<RateRow[]> => {
    if (!companyId) return [];
    void version; // relance la requête après chaque modification ou synchronisation
    return db.getAllAsync<RateRow>(
      `SELECT r.id, r.rate, r.rate_date, r.sync_state, r.cancelled_at,
              o.status AS op_status, o.server_message
         FROM exchange_rates r LEFT JOIN outbox o ON o.id = r.id
        WHERE r.company_id = ? AND r.from_currency = 'USD' AND r.to_currency = 'CDF'
        ORDER BY r.rate_date DESC, r.created_at DESC`,
      [companyId],
    );
  }, [db, companyId, version]);
  const rows = useLocalQuery(query, []);

  async function save() {
    const parsed = parseRate(rate);
    const e = { rate: parsed ? null : tr.rates.invalidRate, date: DATE_RE.test(date) ? null : tr.rates.invalidDate };
    setErrors(e);
    if (!parsed || e.date || !active || !session || !deviceId) return;
    setBusy(true);
    const id = newId();
    const now = new Date().toISOString();
    // Écriture locale + file d'envoi dans la MÊME transaction : rien ne peut être perdu.
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO exchange_rates (id, company_id, from_currency, to_currency, rate, rate_date, created_at, sync_state)
         VALUES (?, ?, 'USD', 'CDF', ?, ?, ?, 'local')`,
        [id, active.company_id, parsed, date, now],
      );
      await enqueue(db, {
        id, // l'identifiant de l'opération = celui du taux (idempotence)
        companyId: active.company_id,
        userId: session.user.id,
        deviceId,
        type: 'exchange_rate.create',
        payload: { id, from_currency: 'USD', to_currency: 'CDF', rate: parsed, rate_date: date },
      });
    });
    setRate('');
    setBusy(false);
    notifyChange();
  }

  /** Un taux faux est annulé avec un motif, jamais effacé : les opérations déjà faites gardent le taux de leur date. */
  async function cancelRate(id: string) {
    setBusy(true);
    setMessage(null);
    try {
      await rpc('cancel_exchange_rate', { p_rate: id, p_reason: reason });
      await db.runAsync('UPDATE exchange_rates SET cancelled_at = ? WHERE id = ?', [new Date().toISOString(), id]);
      setCancelling(null);
      setReason('');
      setMessage({ kind: 'success', text: 'Taux annulé. Enregistrez maintenant le bon taux.' });
      notifyChange();
    } catch (x) {
      setMessage({ kind: 'error', text: errorText(x) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      {message ? <Banner kind={message.kind}>{message.text}</Banner> : null}
      <Card>
        <Title>{tr.rates.title}</Title>
        <Muted>{tr.rates.intro}</Muted>
        {allowed ? (
          <>
            <Field label={tr.rates.rate} value={rate} onChangeText={setRate} keyboardType="decimal-pad"
                   placeholder="2850" error={errors.rate} />
            <Field label={tr.rates.date} value={date} onChangeText={setDate} error={errors.date} />
            <Button label={tr.rates.add} onPress={save} loading={busy} />
          </>
        ) : (
          <Banner kind="info">{tr.rates.noPermission}</Banner>
        )}
      </Card>

      {rows.length === 0 ? <Muted>{tr.rates.empty}</Muted> : null}
      {rows.map((r) => {
        const status =
          r.sync_state === 'synced'
            ? { label: tr.rates.confirmed, color: colors.green }
            : r.op_status === 'rejected'
              ? { label: `${tr.sync.rejected} : ${r.server_message ?? ''}`, color: colors.danger }
              : r.op_status === 'conflict'
                ? { label: `${tr.sync.conflict} : ${r.server_message ?? ''}`, color: colors.warning }
                : { label: tr.rates.local, color: colors.warning };
        return (
          <Card key={r.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>
                1 USD = {formatRate(r.rate)} FC
              </Text>
              <Text style={{ color: colors.muted }}>{r.rate_date}</Text>
            </View>
            <Text style={{ color: status.color, fontSize: 13 }}>
              {r.cancelled_at ? 'Annulé' : status.label}
            </Text>
            {allowed && isOnline && r.sync_state === 'synced' && !r.cancelled_at && cancelling !== r.id
              ? <Button label="Annuler ce taux (erreur de saisie)" variant="link" onPress={() => { setCancelling(r.id); setReason(''); }} /> : null}
            {cancelling === r.id ? (
              <>
                <Field label="Motif de l’annulation" value={reason} onChangeText={setReason} maxLength={200} />
                <Button label="Confirmer l’annulation" variant="secondary" loading={busy} disabled={reason.trim().length < 3} onPress={() => void cancelRate(r.id)} />
                <Button label="Retour" variant="link" onPress={() => setCancelling(null)} />
              </>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
