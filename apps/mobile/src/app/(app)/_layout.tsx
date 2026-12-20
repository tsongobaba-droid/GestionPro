import { Stack } from 'expo-router';
import { View } from 'react-native';
import { ConnectionBadge } from '../../ui/components';
import { colors } from '../../ui/theme';

export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.cacao },
        headerTintColor: colors.white,
        headerTitleStyle: { fontWeight: '700' },
        contentStyle: { backgroundColor: colors.cream },
        headerRight: () => (
          <View style={{ marginRight: 4 }}>
            <ConnectionBadge />
          </View>
        ),
      }}
    >
      <Stack.Screen name="index" options={{ title: 'CACAO PROFIT' }} />
      <Stack.Screen name="taux" options={{ title: 'Taux de change' }} />
      <Stack.Screen name="synchronisation" options={{ title: 'Synchronisation' }} />
      <Stack.Screen name="entreprise" options={{ title: 'Entreprise' }} />
      <Stack.Screen name="utilisateurs/index" options={{ title: 'Utilisateurs' }} />
      <Stack.Screen name="utilisateurs/nouveau" options={{ title: 'Nouvel utilisateur' }} />
      <Stack.Screen name="utilisateurs/[id]" options={{ title: 'Utilisateur' }} />
      <Stack.Screen name="roles/index" options={{ title: 'Rôles et permissions' }} />
      <Stack.Screen name="roles/[id]" options={{ title: 'Rôle' }} />
      <Stack.Screen name="organisation" options={{ title: 'Zones et dépôts' }} />
      <Stack.Screen name="budgets" options={{ title: 'Budgets' }} />
      <Stack.Screen name="prix" options={{ title: 'Prix autorisés' }} />
      <Stack.Screen name="activite" options={{ title: 'Historique' }} />
    </Stack>
  );
}
