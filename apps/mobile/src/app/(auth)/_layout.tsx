import { Stack } from 'expo-router';
import { colors } from '../../ui/theme';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.cacao },
        headerTintColor: colors.white,
        contentStyle: { backgroundColor: colors.cream },
      }}
    >
      <Stack.Screen name="index" options={{ title: 'CACAO PROFIT' }} />
      <Stack.Screen name="inscription" options={{ title: 'Créer un compte' }} />
      <Stack.Screen name="mot-de-passe" options={{ title: 'Mot de passe oublié' }} />
    </Stack>
  );
}
