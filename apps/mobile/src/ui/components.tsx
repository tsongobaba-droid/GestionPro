import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { tx, txNode } from '../i18n/translate';
import { useSync, type ConnectionState } from '../sync/sync-context';
import { DateField, Select } from './pickers';
import { Icon, iconName, splitIcon } from './icon';
import { colors, font, radius, shadow, spacing, TOUCH } from './theme';

/**
 * Composants communs de CACAO PROFIT. Tous les écrans passent par ici : même apparence, mêmes tailles à toucher,
 * mêmes messages, textes traduits au même endroit.
 */
export function Screen({ children, scroll = true, onRefresh, refreshing = false, noHeader = false }: { children: ReactNode; scroll?: boolean; noHeader?: boolean; onRefresh?: () => void; refreshing?: boolean }) {
  const content = <View style={styles.content}>{children}</View>;
  return (
    <SafeAreaView style={styles.screen} edges={noHeader ? ['top', 'bottom', 'left', 'right'] : ['bottom', 'left', 'right']}>
      {scroll ? (
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
                    refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.cacao]} /> : undefined}>
          {content}
        </ScrollView>
      ) : content}
    </SafeAreaView>
  );
}

function Heading({ children, style, size }: { children: ReactNode; style: object; size: number }) {
  const s = typeof children === 'string' ? splitIcon(children) : { icon: null, text: '' };
  if (!s.icon) return <Text style={style} accessibilityRole="header">{txNode(children)}</Text>;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Icon name={s.icon} size={size} />
      <Text style={[style, { flexShrink: 1 }]} accessibilityRole="header">{tx(s.text)}</Text>
    </View>
  );
}
export function Title({ children }: { children: ReactNode }) {
  return <Heading style={styles.title} size={24}>{children}</Heading>;
}
export function Subtitle({ children }: { children: ReactNode }) {
  return <Heading style={styles.subtitle} size={20}>{children}</Heading>;
}
export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{txNode(children)}</Text>;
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
  /** Question posée avant une action sensible. */
  confirm?: string;
}) {
  const { label, onPress, variant = 'primary', disabled, loading, confirm } = props;
  const [asking, setAsking] = useState(false);
  const inactive = disabled || loading;
  const s = splitIcon(label);
  const fg = variant === 'primary' ? colors.white : colors.cacao;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tx(s.text)}
        accessibilityState={{ disabled: !!inactive, busy: !!loading }}
        onPress={confirm ? () => setAsking(true) : onPress}
        disabled={inactive}
        style={({ pressed }) => [
          styles.button,
          variant === 'secondary' && styles.buttonSecondary,
          variant === 'link' && styles.buttonLink,
          inactive && styles.buttonDisabled,
          pressed && !inactive && { opacity: 0.75 },
        ]}
      >
        {loading ? <ActivityIndicator color={fg} /> : (
          <>
            {s.icon ? <Icon name={s.icon} size={20} color={fg} /> : null}
            <Text style={[styles.buttonText, { color: fg }, variant === 'link' && { fontWeight: '600' }]}>{tx(s.text)}</Text>
          </>
        )}
      </Pressable>
      {confirm ? <Confirm visible={asking} question={confirm} action={s.text} onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onPress(); }} /> : null}
    </>
  );
}

/** Fenêtre de confirmation : la question, l'action nommée clairement, et une sortie sans risque. */
export function Confirm(props: { visible: boolean; question: string; action: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.dialog} accessibilityViewIsModal>
          <Icon name="circle-help" size={32} color={colors.warning} />
          <Text style={{ color: colors.text, fontSize: font.large, textAlign: 'center' }}>{tx(props.question)}</Text>
          <View style={{ alignSelf: 'stretch', gap: spacing.sm }}>
            <Button label={props.action} onPress={props.onConfirm} />
            <Button label="Annuler" variant="secondary" onPress={props.onCancel} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const DATE_HINT = /\s*\(?AAAA-MM-JJ(?:,\s*)?/;
type FieldProps = TextInputProps & { label: string; error?: string | null | undefined };
/** Champ de saisie. Un champ de date (« AAAA-MM-JJ ») ouvre un calendrier au lieu du clavier. */
export function Field(props: FieldProps) {
  if (!DATE_HINT.test(props.label) || !props.onChangeText) return <TextField {...props} />;
  const rest = props.label.replace(DATE_HINT, '\u0001').replace('\u0001)', '').replace('\u0001', ' (');
  return <DateField label={tx(rest)} value={props.value ?? ''} onChange={props.onChangeText} error={props.error} disabled={props.editable === false} />;
}
function TextField(props: FieldProps) {
  const { label, error, style, secureTextEntry, placeholder, editable, ...input } = props;
  const [visible, setVisible] = useState(false);
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={styles.label}>{tx(label)}</Text>
      <View style={[styles.inputBox, focus && { borderColor: colors.cacao, borderWidth: 2 }, error ? { borderColor: colors.danger } : null, editable === false && { backgroundColor: colors.cacaoSoft }]}>
        <TextInput
          placeholderTextColor={colors.muted}
          accessibilityLabel={tx(label)}
          style={[styles.input, input.multiline && { minHeight: 88, textAlignVertical: 'top' }, style]}
          {...(secureTextEntry ? { autoCapitalize: 'none' as const, autoCorrect: false } : null)}
          {...input}
          editable={editable}
          placeholder={placeholder ? tx(placeholder) : undefined}
          onFocus={(e) => { setFocus(true); input.onFocus?.(e); }}
          onBlur={(e) => { setFocus(false); input.onBlur?.(e); }}
          secureTextEntry={!!secureTextEntry && !visible}
        />
        {secureTextEntry ? (
          <Pressable onPress={() => setVisible((v) => !v)} accessibilityRole="button" accessibilityLabel={tx(visible ? 'Masquer' : 'Afficher')} style={styles.inputAction}>
            <Icon name={visible ? 'eye-off' : 'eye'} size={22} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{tx(error)}</Text> : null}
    </View>
  );
}

const BANNER = {
  error: [colors.dangerLight, colors.danger, 'circle-alert'], info: [colors.infoLight, colors.info, 'info'],
  success: [colors.greenLight, colors.green, 'circle-check'], warning: [colors.warningLight, colors.warning, 'triangle-alert'],
} as const;
/** Message : ce qui s'est passé et, quand c'est possible, ce que l'on peut faire. */
export function Banner({ kind, children }: { kind: 'error' | 'info' | 'success' | 'warning'; children: ReactNode }) {
  const [bg, fg, icon] = BANNER[kind];
  const plan = typeof children === 'string' && /votre formule/i.test(children) && /Abonnement/.test(children);
  return (
    <View style={[styles.banner, { backgroundColor: bg, borderLeftColor: fg }]} accessibilityLiveRegion={kind === 'error' ? 'assertive' : 'polite'}>
      <Icon name={plan ? 'gem' : icon} size={22} color={fg} />
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Text style={{ color: fg, fontSize: font.body, lineHeight: 21 }}>{txNode(children)}</Text>
        {plan ? <Button label="Voir les formules" variant="secondary" onPress={() => router.push('/abonnement')} /> : null}
      </View>
    </View>
  );
}

/** Choix unique : pastilles pour peu d'options, liste déroulante avec recherche au-delà. */
export function Choice<T extends string>(props: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const { options, value, onChange } = props;
  if (options.length > 6) return <Select options={options} value={value} onChange={onChange} />;
  const long = options.some((o) => o.label.length > 26);
  return (
    <View style={{ gap: spacing.sm, flexDirection: long ? 'column' : 'row', flexWrap: long ? 'nowrap' : 'wrap' }} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        const s = splitIcon(o.label);
        return (
          <Pressable key={o.value} accessibilityRole="radio" accessibilityState={{ selected, checked: selected }} accessibilityLabel={tx(s.text)} onPress={() => onChange(o.value)}
                     style={({ pressed }) => [styles.choice, selected && styles.choiceSelected, pressed && { opacity: 0.75 }]}>
            {selected ? <Icon name="check" size={18} color={colors.white} /> : s.icon ? <Icon name={s.icon} size={18} /> : null}
            <Text style={{ color: selected ? colors.white : colors.text, fontWeight: '600', fontSize: font.body, flexShrink: 1 }}>{tx(s.text)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const CONNECTION: Record<ConnectionState | 'failed' | 'waiting', { bg: string; fg: string; icon: string }> = {
  online: { bg: colors.greenLight, fg: colors.green, icon: 'cloud-check' },
  offline: { bg: colors.warningLight, fg: colors.warning, icon: 'wifi-off' },
  syncing: { bg: colors.infoLight, fg: colors.info, icon: 'refresh-cw' },
  failed: { bg: colors.dangerLight, fg: colors.danger, icon: 'cloud-alert' },
  waiting: { bg: colors.goldLight, fg: colors.gold, icon: 'cloud-upload' },
};
/** État de connexion : connecté et à jour, hors connexion, envoi en cours, échec, ou opérations en attente. */
export function ConnectionBadge({ compact = false }: { compact?: boolean }) {
  const { connection, unsent, lastLog } = useSync();
  const state = connection !== 'online' ? connection : lastLog?.error ? 'failed' : unsent > 0 ? 'waiting' : 'online';
  const s = CONNECTION[state];
  const label = `${t().network[state]}${unsent > 0 ? ` · ${unsent} ${t().network.pending}` : ''}`;
  return (
    <Pressable onPress={() => router.push('/synchronisation')} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={[styles.badge, { backgroundColor: s.bg }]}>
      <Icon name={s.icon} size={16} color={s.fg} />
      {compact ? (unsent > 0 ? <Text style={{ color: s.fg, fontWeight: '800', fontSize: font.small }}>{unsent}</Text> : null)
        : <Text style={{ color: s.fg, fontWeight: '700', fontSize: font.small }}>{label}</Text>}
    </Pressable>
  );
}

export function Loading({ label = 'Chargement…' }: { label?: string }) {
  return (
    <View style={{ flexGrow: 1, minHeight: 160, justifyContent: 'center', alignItems: 'center', gap: spacing.md, backgroundColor: colors.cream }}>
      <ActivityIndicator size="large" color={colors.cacao} />
      <Muted>{label}</Muted>
    </View>
  );
}

/** Écran ou liste vide : dit pourquoi c'est vide et propose la suite. */
export function Empty({ icon = 'inbox', title, text, action, onAction }: { icon?: string; title: string; text?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl }}>
      <View style={styles.emptyIcon}><Icon name={icon} size={30} color={colors.cacaoLight} /></View>
      <Text style={{ color: colors.text, fontWeight: '700', fontSize: font.large, textAlign: 'center' }}>{tx(title)}</Text>
      {text ? <Text style={[styles.muted, { textAlign: 'center' }]}>{tx(text)}</Text> : null}
      {action && onAction ? <Button label={action} onPress={onAction} /> : null}
    </View>
  );
}

/** Accès refusé par le rôle : explique à qui demander. */
export function Denied() {
  return <Card><Empty icon="lock" title="Accès non autorisé" text="Votre rôle ne donne pas accès à cette partie. Demandez au propriétaire ou à l’administrateur de votre entreprise." /></Card>;
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';
const TONES: Record<Tone, [string, string]> = {
  neutral: [colors.cacaoSoft, colors.cacao],
  success: [colors.greenLight, colors.green],
  warning: [colors.warningLight, colors.warning],
  danger: [colors.dangerLight, colors.danger],
  info: [colors.infoLight, colors.info],
};

/** Petite étiquette de statut (Actif, Désactivé, En attente…). */
export function Tag({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const [bg, fg] = TONES[tone];
  const s = splitIcon(label);
  return (
    <View style={[styles.tag, { backgroundColor: bg }]}>
      {s.icon ? <Icon name={s.icon} size={14} color={fg} /> : null}
      <Text style={{ color: fg, fontSize: font.small, fontWeight: '700', flexShrink: 1 }}>{tx(s.text)}</Text>
    </View>
  );
}

/** Ligne de liste cliquable : titre, sous-titre, élément à droite. */
export function ListItem(props: { title: string; subtitle?: string | null; right?: ReactNode; onPress?: () => void; icon?: string }) {
  const body = (
    <View style={styles.listItem}>
      {props.icon ? <View style={styles.listIcon}><Icon name={iconName(props.icon)} size={20} /></View> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: font.body + 1 }}>{tx(props.title)}</Text>
        {props.subtitle ? <Text style={styles.muted}>{tx(props.subtitle)}</Text> : null}
      </View>
      {props.right ? <View style={{ flexShrink: 0, maxWidth: '42%', alignItems: 'flex-end' }}>{props.right}</View> : null}
      {props.onPress ? <Icon name="chevron-right" size={20} color={colors.cacaoLight} /> : null}
    </View>
  );
  if (!props.onPress) return body;
  return (
    <Pressable accessibilityRole="button" onPress={props.onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>
      {body}
    </Pressable>
  );
}

/** Longue liste affichée par morceaux : rapide sur un petit téléphone, « Afficher plus » pour la suite. */
export function Paged<T>({ items, render, step = 25, empty }: { items: readonly T[]; render: (item: T, index: number) => ReactNode; step?: number; empty?: ReactNode }) {
  const [shown, setShown] = useState(step);
  if (items.length === 0) return <>{empty ?? null}</>;
  const rest = items.length - shown;
  return (
    <>
      {items.slice(0, shown).map(render)}
      {rest > 0 ? <Button label={`Afficher plus (${rest})`} variant="secondary" onPress={() => setShown(shown + step)} /> : null}
    </>
  );
}

/** Interrupteur avec libellé (permissions, options). */
export function Toggle(props: { label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: string }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={tx(props.label)} accessibilityState={{ checked: props.value, disabled: !!props.disabled }} disabled={props.disabled}
               onPress={() => props.onChange(!props.value)} style={[styles.listItem, props.disabled && { opacity: 0.55 }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontSize: font.body }}>{tx(props.label)}</Text>
        {props.hint ? <Text style={[styles.muted, { fontSize: font.small }]}>{tx(props.hint)}</Text> : null}
      </View>
      <Switch value={props.value} onValueChange={props.onChange} disabled={props.disabled}
              trackColor={{ true: colors.green, false: colors.border }} thumbColor={colors.white} />
    </Pressable>
  );
}

/** Tuile chiffrée du tableau de bord. */
export function Stat(props: { label: string; value: string; tone?: Tone; onPress?: () => void; icon?: string }) {
  const [bg, fg] = TONES[props.tone ?? 'neutral'];
  return (
    <Pressable onPress={props.onPress} disabled={!props.onPress} accessibilityLabel={`${tx(props.label)} : ${props.value}`} accessibilityRole={props.onPress ? 'button' : 'text'}
               style={({ pressed }) => [styles.stat, { backgroundColor: bg }, pressed && { opacity: 0.75 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {props.icon ? <Icon name={props.icon} size={16} color={fg} /> : null}
        <Text style={{ color: colors.text, fontSize: font.small, flexShrink: 1 }}>{tx(props.label)}</Text>
      </View>
      <Text style={{ color: fg, fontSize: props.value.length > 10 ? font.large : font.figure - 3, fontWeight: '800' }}>{props.value}</Text>
    </Pressable>
  );
}
export function StatRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{children}</View>;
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

/** Grande tuile : une image, un nom, un chiffre éventuel. Facile à toucher. */
export function Tile(props: { icon: string; label: string; hint?: string | null; badge?: string | null; onPress: () => void; tone?: 'cacao' | 'green' | 'gold' }) {
  const bg = props.tone === 'green' ? colors.green : props.tone === 'gold' ? colors.gold : colors.cacaoSoft;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${tx(props.label)}${props.badge ? `, ${props.badge}` : ''}`} onPress={props.onPress}
               style={({ pressed }) => [styles.tile, pressed && { opacity: 0.75 }]}>
      <View style={[styles.tileIcon, { backgroundColor: bg }]}>
        <Icon name={iconName(props.icon)} size={26} color={props.tone && props.tone !== 'cacao' ? colors.white : colors.cacao} />
      </View>
      <Text style={{ color: colors.text, fontSize: font.body + 1, fontWeight: '700', textAlign: 'center' }}>{tx(props.label)}</Text>
      {props.hint ? <Text style={{ color: colors.muted, fontSize: font.small, textAlign: 'center' }}>{tx(props.hint)}</Text> : null}
      {props.badge ? (
        <View style={styles.tileBadge}><Text style={{ color: colors.white, fontSize: font.small, fontWeight: '800' }}>{props.badge}</Text></View>
      ) : null}
    </Pressable>
  );
}

/** Grille de tuiles, deux par ligne. */
export function TileGrid({ children }: { children: ReactNode }) {
  return <View style={styles.tileGrid}>{children}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.cream },
  content: { padding: spacing.lg, gap: spacing.md, width: '100%', maxWidth: 720, alignSelf: 'center' },
  title: { fontSize: font.title, fontWeight: '800', color: colors.cacao },
  subtitle: { fontSize: font.large, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted, fontSize: font.body - 1, lineHeight: 20 },
  card: { backgroundColor: colors.white, borderRadius: radius.md, padding: spacing.lg, gap: spacing.md, borderWidth: 1, borderColor: colors.border, ...shadow },
  button: {
    backgroundColor: colors.cacao, paddingVertical: 12, paddingHorizontal: spacing.lg, borderRadius: radius.md, minHeight: TOUCH, flexDirection: 'row', gap: spacing.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  buttonSecondary: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.cacaoLight },
  buttonLink: { backgroundColor: 'transparent', minHeight: 44, paddingVertical: 8 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { fontWeight: '700', fontSize: font.body + 1, textAlign: 'center', flexShrink: 1 },
  label: { color: colors.text, fontWeight: '600', fontSize: font.body },
  inputBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.sm, minHeight: TOUCH },
  input: { flex: 1, minWidth: 0, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: font.large, color: colors.text },
  inputAction: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  error: { color: colors.danger, fontSize: font.small, fontWeight: '600' },
  banner: { flexDirection: 'row', gap: spacing.md, borderLeftWidth: 4, borderRadius: radius.sm, padding: spacing.md },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.full, paddingHorizontal: spacing.lg, paddingVertical: 8,
    backgroundColor: colors.white,
  },
  choiceSelected: { backgroundColor: colors.green, borderColor: colors.green },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, minWidth: 40, justifyContent: 'center', paddingHorizontal: 10, borderRadius: radius.full, alignSelf: 'flex-start' },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.cacaoSoft, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.full, alignSelf: 'flex-start' },
  listItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, minHeight: TOUCH, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  listIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cacaoSoft, alignItems: 'center', justifyContent: 'center' },
  stat: { flexGrow: 1, flexShrink: 1, minWidth: '45%', maxWidth: '100%', borderRadius: radius.sm, padding: spacing.md, gap: 4 },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.md },
  tile: {
    width: '48%', minHeight: 124, borderRadius: radius.md, padding: spacing.md, alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.border, ...shadow,
  },
  tileIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  tileBadge: { position: 'absolute', top: 8, right: 8, minWidth: 24, alignItems: 'center', backgroundColor: colors.danger, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2 },
  backdrop: { flex: 1, backgroundColor: 'rgba(43,29,22,0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  dialog: { backgroundColor: colors.white, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.lg, alignItems: 'center', width: '100%', maxWidth: 420 },
});
