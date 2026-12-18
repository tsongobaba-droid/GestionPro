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
    </Stack>
  );
}
