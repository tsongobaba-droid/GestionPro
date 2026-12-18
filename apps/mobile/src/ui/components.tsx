import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { useSync, type ConnectionState } from '../sync/sync-context';
import { colors, radius, spacing } from './theme';

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  const content = <View style={styles.content}>{children}</View>;
  return (
    <SafeAreaView style={styles.screen} edges={['bottom', 'left', 'right']}>
      {scroll ? <ScrollView keyboardShouldPersistTaps="handled">{content}</ScrollView> : content}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

type ButtonVariant = 'primary' | 'secondary' | 'link';

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
}) {
  const { label, onPress, variant = 'primary', disabled, loading } = props;
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!inactive }}
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [
        styles.button,
        variant === 'secondary' && styles.buttonSecondary,
        variant === 'link' && styles.buttonLink,
        inactive && styles.buttonDisabled,
        pressed && !inactive && { opacity: 0.8 },
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.white : colors.cacao} />
      ) : (
        <Text
          style={[
            styles.buttonText,
            variant !== 'primary' && { color: colors.cacao },
            variant === 'link' && { textDecorationLine: 'underline', fontWeight: '500' },
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string; error?: string | null | undefined }) {
  const { label, error, style, ...input } = props;
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        style={[styles.input, error ? { borderColor: colors.danger } : null, style]}
        {...input}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export function Banner({ kind, children }: { kind: 'error' | 'info' | 'success' | 'warning'; children: ReactNode }) {
  const palette = {
    error: [colors.dangerLight, colors.danger],
    info: [colors.infoLight, colors.info],
    success: [colors.greenLight, colors.green],
    warning: [colors.warningLight, colors.warning],
  }[kind];
  return (
    <View style={[styles.banner, { backgroundColor: palette[0], borderColor: palette[1] }]}>
      <Text style={{ color: palette[1] }}>{children}</Text>
    </View>
  );
}

export function Choice<T extends string>(props: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
      {props.options.map((o) => {
        const selected = o.value === props.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => props.onChange(o.value)}
            style={[styles.choice, selected && styles.choiceSelected]}
          >
            <Text style={{ color: selected ? colors.white : colors.text, fontWeight: '600' }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const CONNECTION_STYLE: Record<ConnectionState, { bg: string; fg: string }> = {
  online: { bg: colors.greenLight, fg: colors.green },
  offline: { bg: colors.warningLight, fg: colors.warning },
  syncing: { bg: colors.infoLight, fg: colors.info },
};

/** Indicateur des trois états exigés par le cahier : en ligne / hors ligne / synchronisation. */
export function ConnectionBadge() {
  const { connection, unsent } = useSync();
  const s = CONNECTION_STYLE[connection];
  const label = t().network[connection];
  return (
    <View style={[styles.badge, { backgroundColor: s.bg }]} accessibilityLabel={label}>
      <View style={[styles.dot, { backgroundColor: s.fg }]} />
      <Text style={{ color: s.fg, fontWeight: '600', fontSize: 12 }}>
        {label}
        {unsent > 0 ? ` · ${unsent}` : ''}
      </Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={[styles.screen, { justifyContent: 'center', alignItems: 'center' }]}>
      <ActivityIndicator size="large" color={colors.cacao} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: 22, fontWeight: '700', color: colors.cacao },
  muted: { color: colors.muted, fontSize: 14 },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  button: {
    backgroundColor: colors.cacao,
    paddingVertical: 14,
    borderRadius: radius.md,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.cacao },
  buttonLink: { backgroundColor: 'transparent', minHeight: 40, paddingVertical: 8 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: colors.white, fontWeight: '700', fontSize: 16 },
  label: { color: colors.text, fontWeight: '600', marginBottom: spacing.xs },
  input: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.text,
  },
  error: { color: colors.danger, marginTop: spacing.xs, fontSize: 13 },
  banner: { borderWidth: 1, borderRadius: radius.sm, padding: spacing.md },
  choice: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.md,
    backgroundColor: colors.white,
  },
  choiceSelected: { backgroundColor: colors.green, borderColor: colors.green },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
