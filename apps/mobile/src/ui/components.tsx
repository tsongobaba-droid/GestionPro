import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Switch,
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
  const { label, error, style, secureTextEntry, ...input } = props;
  const [visible, setVisible] = useState(false);
  return (
    <View style={{ marginBottom: spacing.md }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={styles.label}>{label}</Text>
        {secureTextEntry ? (
          <Pressable onPress={() => setVisible((v) => !v)} accessibilityRole="button" hitSlop={8}>
            <Text style={[styles.label, { color: colors.green }]}>{visible ? 'Masquer' : 'Afficher'}</Text>
          </Pressable>
        ) : null}
      </View>
      <TextInput
        placeholderTextColor={colors.muted}
        style={[styles.input, error ? { borderColor: colors.danger } : null, style]}
        {...(secureTextEntry ? { autoCapitalize: 'none' as const, autoCorrect: false } : null)}
        {...input}
        secureTextEntry={!!secureTextEntry && !visible}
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
export function ConnectionBadge({ compact = false }: { compact?: boolean }) {
  const { connection, unsent } = useSync();
  const s = CONNECTION_STYLE[connection];
  const label = t().network[connection];
  return (
    <View style={[styles.badge, { backgroundColor: s.bg }]} accessibilityLabel={label}>
      <View style={[styles.dot, { backgroundColor: s.fg }]} />
      {compact ? (unsent > 0 ? <Text style={{ color: s.fg, fontWeight: '700', fontSize: 12 }}>{unsent}</Text> : null) : <Text style={{ color: s.fg, fontWeight: '600', fontSize: 12 }}>
        {label}
        {unsent > 0 ? ` · ${unsent}` : ''}
      </Text>}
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

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
const TONES: Record<Tone, [string, string]> = {
  neutral: [colors.cream, colors.muted],
  success: [colors.greenLight, colors.green],
  warning: [colors.warningLight, colors.warning],
  danger: [colors.dangerLight, colors.danger],
  info: [colors.infoLight, colors.info],
};

/** Petite étiquette de statut (Actif, Désactivé, En attente…). */
export function Tag({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const [bg, fg] = TONES[tone];
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '700' }}>{label}</Text>
    </View>
  );
}

/** Ligne de liste cliquable : titre, sous-titre, élément à droite. */
export function ListItem(props: { title: string; subtitle?: string | null; right?: ReactNode; onPress?: () => void }) {
  const body = (
    <View style={styles.listItem}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{props.title}</Text>
        {props.subtitle ? <Text style={styles.muted}>{props.subtitle}</Text> : null}
      </View>
      {props.right}
      {props.onPress ? <Text style={{ color: colors.muted, fontSize: 18 }}>›</Text> : null}
    </View>
  );
  if (!props.onPress) return body;
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>
      {body}
    </Pressable>
  );
}

/** Interrupteur avec libellé (permissions, options). */
export function Toggle(props: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <View style={[styles.listItem, props.disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text }}>{props.label}</Text>
        {props.hint ? <Text style={[styles.muted, { fontSize: 12 }]}>{props.hint}</Text> : null}
      </View>
      <Switch value={props.value} onValueChange={props.onChange} disabled={props.disabled}
              trackColor={{ true: colors.green, false: colors.border }} thumbColor={colors.white} />
    </View>
  );
}

/** Tuile chiffrée du tableau de bord. */
export function Stat(props: { label: string; value: string; tone?: Tone; onPress?: () => void }) {
  const [bg, fg] = TONES[props.tone ?? 'neutral'];
  return (
    <Pressable onPress={props.onPress} disabled={!props.onPress} style={[styles.stat, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: 20, fontWeight: '800' }}>{props.value}</Text>
      <Text style={{ color: colors.text, fontSize: 13 }}>{props.label}</Text>
    </Pressable>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{children}</View>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  return <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginTop: spacing.sm }}>{children}</Text>;
}

/** Bandeau standard des écrans de gestion qui nécessitent Internet. */
export function OnlineOnly() {
  const { isOnline } = useSync();
  if (isOnline) return null;
  return (
    <Banner kind="warning">
      Cette action nécessite une connexion Internet. Les informations affichées peuvent dater de la dernière synchronisation.
    </Banner>
  );
}

const styles = StyleSheet.create({
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.md },
  tile: {
    width: '48%', minHeight: 118, borderRadius: radius.lg, padding: spacing.md, alignItems: 'center', justifyContent: 'center', gap: 4,
    borderWidth: 1, borderColor: colors.border, elevation: 2,
  },
  tileBadge: { position: 'absolute', top: 8, right: 8, backgroundColor: colors.danger, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  listItem: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
  },
  stat: { flexGrow: 1, flexBasis: '45%', borderRadius: radius.md, padding: spacing.md, gap: 2 },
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

/** Grande tuile de l'accueil : une image, un nom, un chiffre éventuel. Facile à toucher. */
export function Tile(props: { icon: string; label: string; hint?: string | null; badge?: string | null; onPress: () => void; tone?: 'cacao' | 'green' | 'gold' }) {
  const bg = props.tone === 'green' ? colors.green : props.tone === 'gold' ? colors.gold : colors.white;
  const fg = props.tone ? colors.white : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={props.label} onPress={props.onPress}
               style={({ pressed }) => [styles.tile, { backgroundColor: bg }, pressed && { opacity: 0.75 }]}>
      <Text style={{ fontSize: 34 }}>{props.icon}</Text>
      <Text style={{ color: fg, fontSize: 16, fontWeight: '800', textAlign: 'center' }}>{props.label}</Text>
      {props.hint ? <Text style={{ color: props.tone ? colors.white : colors.muted, fontSize: 12, textAlign: 'center' }}>{props.hint}</Text> : null}
      {props.badge ? (
        <View style={styles.tileBadge}><Text style={{ color: colors.white, fontSize: 12, fontWeight: '800' }}>{props.badge}</Text></View>
      ) : null}
    </Pressable>
  );
}

/** Grille de tuiles, deux par ligne. */
export function TileGrid({ children }: { children: ReactNode }) {
  return <View style={styles.tileGrid}>{children}</View>;
}
