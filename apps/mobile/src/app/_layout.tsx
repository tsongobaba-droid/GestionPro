import '../lib/crypto-polyfill';
import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { SessionProvider, useSession } from '../auth/session-context';
import { migrateLocalDb } from '../db/schema';
import { SyncProvider } from '../sync/sync-context';
import { Loading } from '../ui/components';
import { colors } from '../ui/theme';

function RootNavigator() {
  const { loading, session, active, mustChangePassword } = useSession();
  if (loading) return <Loading />;
  const signedIn = !!session;
  const hasCompany = !!active;
  const ready = signedIn && !mustChangePassword;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.cacao },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: '700' },
        contentStyle: { backgroundColor: colors.cream },
      }}
    >
      {/* Non connecté : écrans d'authentification uniquement */}
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
      </Stack.Protected>
      {/* Mot de passe provisoire : à remplacer avant tout */}
      <Stack.Protected guard={signedIn && mustChangePassword}>
        <Stack.Screen name="changer-mot-de-passe" options={{ title: 'CACAO PROFIT' }} />
      </Stack.Protected>
      {/* Connecté sans entreprise : création de l'espace ou invitation */}
      <Stack.Protected guard={ready && !hasCompany}>
        <Stack.Screen name="creer-entreprise" options={{ title: 'CACAO PROFIT' }} />
      </Stack.Protected>
      {/* Connecté avec entreprise : application */}
      <Stack.Protected guard={ready && hasCompany}>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="cacao-profit.db" onInit={migrateLocalDb}>
      <SessionProvider>
        <SyncProvider>
          <StatusBar style="light" />
          <RootNavigator />
        </SyncProvider>
      </SessionProvider>
    </SQLiteProvider>
  );
}
