import { createElement } from 'react';
import Svg, { Circle, Ellipse, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';
import { ICONS } from './icon-data';
import { colors } from './theme';

const TAGS = { path: Path, circle: Circle, ellipse: Ellipse, line: Line, polygon: Polygon, polyline: Polyline, rect: Rect } as const;
export type IconName = keyof typeof ICONS;

/** Icône de l'application : trait régulier, dessinée sur place (aucune police ni image à télécharger). */
export function Icon({ name, size = 24, color = colors.cacao, width = 2 }: { name: string; size?: number; color?: string; width?: number }) {
  const shapes = ICONS[name as IconName] ?? ICONS['circle-help'];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round">
      {shapes.map(([tag, attrs], i) => createElement(TAGS[tag as keyof typeof TAGS] as typeof Path, { key: i, ...(attrs as object) }))}
    </Svg>
  );
}

/** Correspondance entre les anciens pictogrammes des écrans et les icônes : un seul style partout, quel que soit le téléphone. */
const FROM_EMOJI: Record<string, IconName> = {
  '🏷': 'tag', '⚙': 'settings', '🔔': 'bell', '📊': 'chart-column', '👥': 'users', '🧾': 'receipt-text', '🧑‍🌾': 'user-round', '🛒': 'shopping-cart', '🗺': 'map', '🏦': 'landmark',
  '🎯': 'target', '⚖': 'scale', '🤝': 'handshake', '🖨': 'printer', '🔐': 'shield-check', '📝': 'square-pen', '📜': 'scroll-text', '📒': 'notebook-text', '📈': 'trending-up', '📄': 'file-text',
  '💼': 'briefcase', '💵': 'hand-coins', '💱': 'arrow-right-left', '🏬': 'warehouse', '🏢': 'building-2', '➕': 'plus', '☀': 'sun', '🧮': 'calculator', '🧠': 'brain', '🧑‍🤝‍🧑': 'users',
  '🥇': 'medal', '🛻': 'truck', '🛡': 'shield', '🚛': 'truck', '🚚': 'truck', '🕘': 'history', '🔖': 'bookmark', '🔒': 'lock', '🔄': 'refresh-cw', '🔁': 'repeat', '📥': 'download', '📤': 'upload',
  '📗': 'book-open', '📕': 'book-open', '📌': 'pin', '📋': 'clipboard-list', '📉': 'trending-down', '📃': 'file-text', '💳': 'credit-card', '💲': 'circle-dollar-sign', '💰': 'wallet',
  '💬': 'message-circle', '💎': 'gem', '👑': 'crown', '🏛': 'landmark', '🏆': 'trophy', '🎁': 'gift', '🅰': 'split', '⬇': 'arrow-down', '⬆': 'arrow-up', '✅': 'circle-check', '⚠': 'triangle-alert',
  '⏳': 'hourglass', '↩': 'undo-2', '👍': 'thumbs-up', '⏰': 'alarm-clock', '🗄': 'archive', '➡': 'arrow-right', '✔': 'check', '🔕': 'bell-off', '📨': 'send', '💾': 'save', '📎': 'paperclip',
  '🖼': 'image', '📦': 'package', '📱': 'smartphone', '🏠': 'house', '🚨': 'siren', '🌐': 'globe', '📴': 'wifi-off', '✉': 'mail', '🔍': 'search', '📷': 'camera', '🗑': 'trash-2', '💡': 'lightbulb',
  '📅': 'calendar', '🧪': 'droplets', '💧': 'droplets', '⏱': 'hourglass', '❗': 'circle-alert', 'ℹ': 'info', '🌱': 'sprout', '⚡': 'sparkles', '👤': 'user-round', '📞': 'phone', '⭐': 'star', '🚫': 'circle-x', '❌': 'circle-x',
};
/** Sépare un pictogramme placé au début d'un texte : « 🔒 Verrouiller » → icône + « Verrouiller ». */
export function splitIcon(text: string): { icon: IconName | null; text: string } {
  const m = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*/u.exec(text);
  if (!m?.[1]) return { icon: null, text };
  const icon = FROM_EMOJI[m[1].replace(/\uFE0F/g, '')];
  return icon ? { icon, text: text.slice(m[0].length) } : { icon: null, text };
}
export const iconName = (value: string): string => splitIcon(value).icon ?? value;
