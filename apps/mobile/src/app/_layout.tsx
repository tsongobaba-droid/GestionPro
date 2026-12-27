import '../lib/crypto-polyfill';
import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { SessionProvider, useSession } from '../auth/session-context';
import { migrateLocalDb } from '../db/schema';
import { watchGlobalErrors } from '../lib/report-error';
import { AppLock } from '../security/app-lock';
import { SyncProvider } from '../sync/sync-context';
import { Loading } from '../ui/components';
import { colors } from '../ui/theme';

watchGlobalErrors();

function RootNavigator() {
  const { loading, session, active, mustChangePassword, mfaPending, offlineBlocked } = useSession();
  if (loading) return <Loading />;
  const signedIn = !!session;
  const hasCompany = !!active;
  const ready = signedIn && !mfaPending && !offlineBlocked && !mustChangePassword;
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
      {/* Double vérification : code demandé avant tout accès */}
      <Stack.Protected guard={signedIn && mfaPending}>
        <Stack.Screen name="double-verification" options={{ title: 'CACAO PROFIT' }} />
      </Stack.Protected>
      {/* Trop longtemps sans Internet : contact avec le serveur demandé */}
      <Stack.Protected guard={signedIn && !mfaPending && offlineBlocked}>
        <Stack.Screen name="connexion-requise" options={{ title: 'CACAO PROFIT' }} />
      </Stack.Protected>
      {/* Mot de passe provisoire : à remplacer avant tout */}
      <Stack.Protected guard={signedIn && !mfaPending && !offlineBlocked && mustChangePassword}>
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
      {/* Documents légaux : accessibles à tous, même avant l'inscription */}
      <Stack.Screen name="legal/[doc]" options={{ title: 'CACAO PROFIT' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="cacao-profit.db" onInit={migrateLocalDb}>
      <SessionProvider>
        <SyncProvider>
          <StatusBar style="light" />
          <AppLock><RootNavigator /></AppLock>
        </SyncProvider>
      </SessionProvider>
    </SQLiteProvider>
  );
}
