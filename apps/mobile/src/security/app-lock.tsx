import { mustLock } from '@cacao/core';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, View } from 'react-native';
import { useSession } from '../auth/session-context';
import { Banner, Button, Card, Muted, Title } from '../ui/components';
import { colors, spacing } from '../ui/theme';
import { KEYS, kvGet } from './local';

const nowDate = () => new Date();

/** Le téléphone a-t-il une empreinte, un visage ou un code ? */
export async function phoneCanLock(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
}
export async function askUnlock(): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Déverrouiller CACAO PROFIT', cancelLabel: 'Annuler' });
  return r.success;
}

/**
 * Verrouillage de l'application (Prompt 14 §7) : empreinte ou code du téléphone, utilisable sans Internet.
 * L'écran est masqué, pas fermé : une saisie en cours n'est jamais perdue.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const { session, policy, signOut } = useSession();
  const [locked, setLocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const background = useRef<string | null>(null);
  const busy = useRef(false);
  const signedIn = !!session;
  const { app_lock_required: required, app_lock_minutes: minutes } = policy;

  const check = useCallback(async () => {
    if (busy.current) return;
    const enabled = required || (await kvGet<boolean>(db, KEYS.lock, false));
    if (!mustLock(enabled, background.current, nowDate(), minutes) || !(await phoneCanLock())) return;
    setLocked(true);
    busy.current = true;
    const ok = await askUnlock().catch(() => false);
    background.current = nowDate().toISOString();
    busy.current = false;
    setFailed(!ok);
    if (ok) setLocked(false);
  }, [db, required, minutes]);

  useEffect(() => {
    if (!signedIn || Platform.OS === 'web') return;
    void Promise.resolve().then(check);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' && !busy.current) background.current = nowDate().toISOString();
      if (s === 'active') void check();
    });
    return () => sub.remove();
  }, [signedIn, check]);

  const retry = async () => {
    background.current = null;
    await check();
  };
  return (
    <View style={{ flex: 1 }}>
      {children}
      {locked && signedIn ? (
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.cream, justifyContent: 'center', padding: spacing.lg }}>
          <Card>
            <Title>🔒 CACAO PROFIT est verrouillé</Title>
            <Muted>Utilisez l’empreinte ou le code de votre téléphone. Cela marche aussi sans Internet.</Muted>
            {failed ? <Banner kind="warning">Déverrouillage annulé ou refusé.</Banner> : null}
            <Button label="Déverrouiller" onPress={() => void retry()} />
            <Button label="Se déconnecter" variant="link" onPress={() => void signOut()} />
          </Card>
        </View>
      ) : null}
    </View>
  );
}
