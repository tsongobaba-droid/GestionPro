import { Text, View } from 'react-native';
import Svg, { G, Path, Rect } from 'react-native-svg';
import { LOGO } from './logo-data';
import { colors, font, spacing } from './theme';

/**
 * Logo CACAO PROFIT : une cabosse de cacao (le produit) dont les côtes deviennent des barres qui montent (la
 * rentabilité) ; la feuille rappelle le planteur. Même dessin que l'icône de l'application (scripts/brand.mjs).
 */
export function LogoMark({ size = 48, onDark = false }: { size?: number; onDark?: boolean }) {
  const leaf = onDark ? '#8BC34A' : colors.green;
  return (
    <Svg width={size} height={size} viewBox="-4 -6 108 108">
      <G transform={`rotate(${LOGO.tilt} 50 55)`}>
        <Path d={LOGO.leaf} fill={leaf} />
        <Path d={LOGO.stem} stroke={leaf} strokeWidth={4} strokeLinecap="round" fill="none" />
        <Path d={LOGO.pod} fill={onDark ? '#E9A93A' : colors.amber} />
        {LOGO.bars.map(([x, y, w, h]) => <Rect key={x} x={x} y={y} width={w} height={h} rx={4} fill={onDark ? '#4A2C1A' : colors.cacao} />)}
      </G>
    </Svg>
  );
}

export function Wordmark({ size = 48, onDark = false, signature = false }: { size?: number; onDark?: boolean; signature?: boolean }) {
  const fg = onDark ? colors.white : colors.cacao;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }} accessible accessibilityRole="image" accessibilityLabel="CACAO PROFIT, par KING TECH SOLUTIONS">
      <LogoMark size={size} onDark={onDark} />
      <View>
        <Text style={{ color: fg, fontWeight: '900', fontSize: size * 0.42, letterSpacing: 0.5 }} maxFontSizeMultiplier={1.2}>CACAO <Text style={{ color: onDark ? '#F2C879' : colors.green }}>PROFIT</Text></Text>
        {signature ? <Text style={{ color: onDark ? '#EADBCB' : colors.muted, fontSize: font.small, fontWeight: '600' }}>par KING TECH SOLUTIONS</Text> : null}
      </View>
    </View>
  );
}
