import { router } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { useFinanceData } from '../../../finance/components';
import { errorText, rpc } from '../../../lib/api';
import { useMembers, memberName } from '../../../team/types';
import { useSync } from '../../../sync/sync-context';
import { Banner, Button, Card, Field, ListItem, Muted, Screen, Subtitle, Tag, Title } from '../../../ui/components';
import { formatAmount, formatDate } from '../../../ui/format';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/**
 * Clôtures de caisse (Prompt 8 §13) : solde théorique, solde compté, écart, justification, validateur.
 * À la validation, le serveur recalcule tout (opérations arrivées entre-temps comprises) ; une clôture validée est figée.
 */
export default function ClosingsScreen() {
  const { companyId, can } = useActiveCompany();
  const { isOnline, sync } = useSync();
  const d = useFinanceData(companyId);
  const members = useMembers(companyId).data;
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const who = (id: string | null) => { const m = members.find((x) => x.user_id === id); return m ? memberName(m) : '—'; };

  async function decide(id: string, approve: boolean) {
    setMsg(null);
    try {
      const r = await rpc<{ status: string; theoretical?: string; gap?: string }>('validate_cash_closing', { p_closing: id, p_approve: approve, p_notes: notes.trim() || null });
      await sync('manual');
      setOpen(null); setNotes('');
      setMsg({ kind: 'success', text: approve ? `Clôture validée. Écart final : ${r.gap ?? '0'}. Les opérations de cette période sont maintenant figées.` : 'Clôture rejetée : le caissier doit recompter.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  const caisses = d.accounts.filter((a) => a.status === 'active' && a.balance !== null);
  return (
    <Screen>
      {msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null}
      <Card>
        <Title>Clôtures de caisse</Title>
        <Muted>Pour clôturer, ouvrez la caisse et saisissez le montant compté.</Muted>
        {can('finance.close') ? caisses.map((a) => (
          <ListItem key={a.id} title={`Clôturer ${a.name} (${a.currency})`} subtitle={a.last_closing ? `Dernière clôture : ${formatDate(a.last_closing)}` : 'Jamais clôturée'}
                    onPress={() => router.push({ pathname: '/finance/compte/[id]', params: { id: a.id } })} />
        )) : null}
      </Card>
      {d.closings.filter((c) => c.id === open).map((c) => {
        const cur = d.account(c.account_id)?.currency ?? '';
        return (
          <Card key={`open-${c.id}`}>
            <Subtitle>{c.number} · {d.accountName(c.account_id)}</Subtitle>
            <Muted>Période du {formatDate(c.period_start)} au {formatDate(c.closing_date)}</Muted>
            <Muted>Solde d’ouverture {formatAmount(c.opening_balance, cur)} + entrées {formatAmount(c.total_in, cur)} − sorties {formatAmount(c.total_out, cur)}</Muted>
            <Muted>Théorique {formatAmount(c.theoretical, cur)} · compté {formatAmount(c.declared, cur)} · écart {formatAmount(c.gap, cur)}</Muted>
            {c.justification ? <Muted>Justification : {c.justification}</Muted> : null}
            <Muted>Clôturée par {who(c.closed_by)}{c.validated_at ? ` · traitée le ${formatDate(c.validated_at)}` : ''}</Muted>
            {c.review_notes ? <Muted>Avis du validateur : {c.review_notes}</Muted> : null}
            {c.status === 'submitted' && can('finance.validate') && isOnline ? (
              <>
                <Field label="Avis / motif" value={notes} onChangeText={setNotes} />
                <Button label="Valider (figer la période)" onPress={() => void decide(c.id, true)} />
                <Button label="Rejeter (recompter)" variant="secondary" onPress={() => void decide(c.id, false)} />
                <Muted>Si un écart existe, il est régularisé par un mouvement tracé pour que le solde suive l’argent réellement compté.</Muted>
              </>
            ) : null}
            <Button label="Fermer" variant="link" onPress={() => setOpen(null)} />
          </Card>
        );
      })}
      <Card>
        {d.closings.map((c) => {
          const cur = d.account(c.account_id)?.currency ?? '';
          return (
            <ListItem key={c.id} title={`${c.number} · ${d.accountName(c.account_id)} · ${formatDate(c.closing_date)}`}
                      subtitle={`Théorique ${formatAmount(c.theoretical, cur)} · compté ${formatAmount(c.declared, cur)} · écart ${formatAmount(c.gap, cur)}`}
                      right={<Tag label={c.status === 'validated' ? 'Validée' : c.status === 'rejected' ? 'Rejetée' : 'À valider'}
                                  tone={c.status === 'validated' ? 'success' : c.status === 'rejected' ? 'danger' : Number(c.gap) !== 0 ? 'danger' : 'warning'} />}
                      onPress={() => setOpen(c.id)} />
          );
        })}
        {d.closings.length === 0 ? <Muted>Aucune clôture.</Muted> : null}
      </Card>
    </Screen>
  );
}
