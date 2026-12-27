import { limitUsage } from '@cacao/core';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { errorText, rpc } from '../lib/api';
import { useRemote } from '../lib/use-remote';
import { Banner, Card, Loading, Muted, OnlineOnly, Screen } from '../ui/components';
import { colors, spacing } from '../ui/theme';
import { useSync } from '../sync/sync-context';

/** Lance une action serveur : bouton occupé, message de réussite ou d'erreur, rechargement. */
export function useAction(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  async function run(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ kind: 'success', text: ok ?? (typeof r === 'string' ? r : 'Enregistré.') });
      onDone?.();
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run, fail: (text: string) => setMsg({ kind: 'error', text }), banner: msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : null };
}

/** Charge une fonction serveur ; `args` doit être stable en contenu (comparé en JSON). */
export function useRpc<T>(fn: string, args: Record<string, unknown> = {}) {
  const key = JSON.stringify(args);
  const load = useCallback(() => rpc<T>(fn, JSON.parse(key) as Record<string, unknown>), [fn, key]);
  return useRemote(load, null as T | null);
}

/** Écran en ligne : gère l'absence d'Internet, l'erreur et le chargement avant d'afficher le contenu. */
export function RemoteState({ remote }: { remote: { data: unknown; error: string | null } }) {
  const { isOnline } = useSync();
  if (!isOnline) return <Screen><OnlineOnly /></Screen>;
  if (remote.error) return <Screen><Banner kind="error">{remote.error}</Banner></Screen>;
  return <Screen><Loading /></Screen>;
}

export function KeyValue({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Text style={{ color: colors.muted, flex: 1 }}>{label}</Text>
      <Text style={{ color: colors.text, fontWeight: strong ? '800' : '600', textAlign: 'right', flexShrink: 1 }}>{value}</Text>
    </View>
  );
}

/** Usage par rapport à la limite de la formule : texte + barre (jamais la couleur seule). */
export function LimitLine({ label, used, max }: { label: string; used: number; max: number | null }) {
  const u = limitUsage(used, max);
  return (
    <View style={{ gap: 4, paddingVertical: 4 }}>
      <KeyValue label={label} value={max === null ? `${used} (illimité)` : `${used} sur ${max}${u.reached ? ' — limite atteinte' : ''}`} />
      {u.pct !== null ? (
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.border }}>
          <View style={{ height: 6, borderRadius: 3, width: `${Math.min(100, u.pct)}%`, backgroundColor: u.reached ? colors.danger : colors.green }} />
        </View>
      ) : null}
    </View>
  );
}

export function Empty({ children }: { children: string }) {
  return <Card><Muted>{children}</Muted></Card>;
}
