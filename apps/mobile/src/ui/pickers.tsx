import { plain } from '@cacao/core';
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { tx } from '../i18n/translate';
import { Icon } from './icon';
import { colors, font, radius, spacing, TOUCH } from './theme';

/** Panneau qui monte du bas de l'écran (liste, calendrier, actions rapides). */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={tx('Fermer')} />
      <SafeAreaView edges={['bottom']} style={styles.sheet} accessibilityViewIsModal>
        <View style={styles.sheetHead}>
          <Text style={{ flex: 1, color: colors.cacao, fontSize: font.large, fontWeight: '800' }}>{tx(title)}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tx('Fermer')} style={styles.round}><Icon name="x" color={colors.muted} /></Pressable>
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

/** Liste déroulante avec recherche (sans accents), adaptée aux longues listes de fournisseurs, zones, dépôts… */
export function Select<T extends string>({ options, value, onChange, placeholder = 'Choisir…' }: { options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const selected = options.find((o) => o.value === value);
  const list = q.trim() ? options.filter((o) => plain(o.label).includes(plain(q))) : options;
  const close = () => { setOpen(false); setQ(''); };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${tx(placeholder)} ${selected ? tx(selected.label) : ''}`} onPress={() => setOpen(true)} style={({ pressed }) => [styles.field, pressed && { opacity: 0.75 }]}>
        <Text style={{ flex: 1, fontSize: font.large, color: selected ? colors.text : colors.muted }} numberOfLines={1}>{tx(selected?.label ?? placeholder)}</Text>
        <Icon name="chevron-down" size={22} color={colors.muted} />
      </Pressable>
      <Sheet visible={open} title={placeholder} onClose={close}>
        {options.length > 8 ? (
          <View style={[styles.field, { marginHorizontal: spacing.lg, marginBottom: spacing.sm }]}>
            <Icon name="search" size={20} color={colors.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder={tx('Rechercher')} placeholderTextColor={colors.muted} style={{ flex: 1, fontSize: font.large, color: colors.text, paddingVertical: 10 }} />
          </View>
        ) : null}
        <FlatList data={list} keyExtractor={(o) => o.value} keyboardShouldPersistTaps="handled" style={{ maxHeight: 420 }} initialNumToRender={15}
                  ListEmptyComponent={<Text style={{ padding: spacing.lg, color: colors.muted }}>{tx('Aucun résultat.')}</Text>}
                  renderItem={({ item }) => {
                    const on = item.value === value;
                    return (
                      <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { onChange(item.value); close(); }} style={({ pressed }) => [styles.option, (on || pressed) && { backgroundColor: colors.cacaoSoft }]}>
                        <Text style={{ flex: 1, fontSize: font.large, color: colors.text, fontWeight: on ? '700' : '400' }}>{tx(item.label)}</Text>
                        {on ? <Icon name="check" color={colors.green} /> : null}
                      </Pressable>
                    );
                  }} />
      </Sheet>
    </>
  );
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS = ['lu', 'ma', 'me', 'je', 've', 'sa', 'di'];
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const today = () => {
  const d = new Date();
  return iso(d.getFullYear(), d.getMonth(), d.getDate());
};
export const readableDate = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}` : '';
};

/** Date choisie dans un calendrier : aucun format à connaître, aucune faute de frappe. */
export function DateField({ label, value, onChange, error, disabled }: { label: string; value: string; onChange: (v: string) => void; error?: string | null | undefined; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState<{ y: number; m: number } | null>(null);
  const base = /^\d{4}-\d{2}/.test(value) ? value : today();
  const { y, m } = month ?? { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 };
  const first = (new Date(y, m, 1).getDay() + 6) % 7; // lundi en premier
  const count = new Date(y, m + 1, 0).getDate();
  const move = (n: number) => { const d = new Date(y, m + n, 1); setMonth({ y: d.getFullYear(), m: d.getMonth() }); };
  const close = () => { setOpen(false); setMonth(null); };
  const pick = (v: string) => { onChange(v); close(); };
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={{ color: colors.text, fontWeight: '600', fontSize: font.body }}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label} : ${readableDate(value) || tx('aucune date')}`} disabled={disabled} onPress={() => setOpen(true)}
                 style={({ pressed }) => [styles.field, error ? { borderColor: colors.danger } : null, (pressed || disabled) && { opacity: 0.6 }]}>
        <Icon name="calendar" size={22} color={colors.muted} />
        <Text style={{ flex: 1, fontSize: font.large, color: value ? colors.text : colors.muted }}>{readableDate(value) || tx('Choisir une date')}</Text>
      </Pressable>
      {error ? <Text style={{ color: colors.danger, fontSize: font.small, fontWeight: '600' }}>{tx(error)}</Text> : null}
      <Sheet visible={open} title={label} onClose={close}>
        <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable onPress={() => move(-1)} accessibilityRole="button" accessibilityLabel={tx('Mois précédent')} style={styles.round}><Icon name="chevron-left" /></Pressable>
            <Text style={{ flex: 1, textAlign: 'center', fontSize: font.large, fontWeight: '700', color: colors.text }}>{MONTHS[m]} {y}</Text>
            <Pressable onPress={() => move(1)} accessibilityRole="button" accessibilityLabel={tx('Mois suivant')} style={styles.round}><Icon name="chevron-right" /></Pressable>
          </View>
          <View style={styles.week}>{DAYS.map((d) => <Text key={d} style={[styles.day, { color: colors.muted, fontSize: font.small }]}>{d}</Text>)}</View>
          <View style={styles.week}>
            {Array.from({ length: first }, (_, i) => <View key={`v${i}`} style={styles.cell} />)}
            {Array.from({ length: count }, (_, i) => {
              const v = iso(y, m, i + 1);
              const on = v === value.slice(0, 10);
              return (
                <Pressable key={v} onPress={() => pick(v)} accessibilityRole="button" accessibilityLabel={readableDate(v)} accessibilityState={{ selected: on }} style={styles.cell}>
                  <View style={[styles.dayBox, on && { backgroundColor: colors.green }, !on && v === today() && { borderWidth: 1.5, borderColor: colors.cacaoLight }]}>
                    <Text style={{ fontSize: font.large, color: on ? colors.white : colors.text, fontWeight: on ? '800' : '500' }}>{i + 1}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingBottom: spacing.md }}>
            <Pressable onPress={() => pick('')} accessibilityRole="button" style={styles.link}><Text style={styles.linkText}>{tx('Effacer')}</Text></Pressable>
            <Pressable onPress={() => pick(today())} accessibilityRole="button" style={styles.link}><Text style={styles.linkText}>{tx('Aujourd’hui')}</Text></Pressable>
          </View>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(43,29,22,0.45)' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingTop: spacing.sm, width: '100%', maxWidth: 720, alignSelf: 'center' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.lg, paddingRight: spacing.sm, minHeight: TOUCH },
  round: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  field: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: TOUCH, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: spacing.md, backgroundColor: colors.white },
  option: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  week: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 2 },
  day: { width: `${100 / 7}%`, textAlign: 'center', fontWeight: '700' },
  dayBox: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  link: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: spacing.md },
  linkText: { color: colors.cacao, fontWeight: '700', fontSize: font.large },
});
