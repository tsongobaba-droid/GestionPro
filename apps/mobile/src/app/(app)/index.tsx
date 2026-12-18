import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useSession } from '../../auth/session-context';
import { t } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { useSync } from '../../sync/sync-context';
import { Banner, Button, Card, Muted, Screen, Title } from '../../ui/components';
import { colors } from '../../ui/theme';

export default function HomeScreen() {
  const tr = t();
  const { session, active } = useSession();
  const { unsent, isOnline } = useSync();
  const [logoutBlocked, setLogoutBlocked] = useState(false);
  const name = (session?.user.user_metadata?.full_name as string | undefined) ?? session?.user.email ?? '';

  async function signOut() {
    // Ne jamais perdre une opération non synchronisée.
    if (unsent > 0) return setLogoutBlocked(true);
    await supabase.auth.signOut();
  }

  if (!active) return null;

  return (
    <Screen>
      <Card>
        <Muted>{tr.home.welcome},</Muted>
        <Title>{name}</Title>
        <Text style={{ color: colors.text }}>
          {tr.home.company} : <Text style={{ fontWeight: '700' }}>{active.company_name}</Text>
          {' · '}
          {tr.company.types[active.company_type]}
        </Text>
        <Text style={{ color: colors.text }}>
          {tr.home.role} : <Text style={{ fontWeight: '700' }}>{active.role_name}</Text>
        </Text>
      </Card>

      {!isOnline ? <Banner kind="warning">{tr.sync.offlineHint}</Banner> : null}

      <Card>
        <Title>{tr.home.gestion}</Title>
        <Button label={tr.home.rates} variant="secondary" onPress={() => router.push('/taux')} />
        <Button
          label={`${tr.home.sync}${unsent > 0 ? ` (${unsent} ${tr.sync.waiting})` : ''}`}
          variant="secondary"
          onPress={() => router.push('/synchronisation')}
        />
        <Muted>{tr.home.comingSoon}</Muted>
      </Card>

      <Card>
        <Title>{tr.home.intelligence}</Title>
        <Muted>{tr.home.comingSoon}</Muted>
      </Card>

      {logoutBlocked ? <Banner kind="error">{tr.auth.unsyncedLogout}</Banner> : null}
      <Button label={tr.auth.signOut} variant="link" onPress={signOut} />
    </Screen>
  );
}
