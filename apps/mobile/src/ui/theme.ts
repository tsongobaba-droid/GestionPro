/**
 * Identité visuelle CACAO PROFIT (Prompt 15 §2). Tous les écrans utilisent ces valeurs, jamais de couleur en dur.
 * Contrastes vérifiés dans packages/core/test/theme.test.mjs (texte normal : au moins 4,5 pour 1).
 */
export const colors = {
  cacao: '#5D3A24', // brun cacao : couleur principale
  cacaoDark: '#3E2617',
  cacaoLight: '#8A6148',
  cacaoSoft: '#F1E6DC',
  green: '#2A7330', // vert naturel : couleur secondaire et confirmations
  greenLight: '#E6F3E7',
  gold: '#8A5700', // ambre lisible avec du texte blanc
  goldLight: '#FBF0DA',
  amber: '#E0A32E', // accent du logo, jamais pour du texte
  cream: '#FAF5EE', // arrière-plan doux
  white: '#FFFFFF',
  text: '#2B1D16',
  muted: '#6B5A50',
  border: '#E3D7CB',
  danger: '#B3261E',
  dangerLight: '#FCEBEA',
  warning: '#A84300',
  warningLight: '#FFF1E2',
  info: '#1558A8',
  infoLight: '#E7F0FB',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const radius = { sm: 10, md: 14, lg: 20, full: 999 } as const;
/** Tailles de texte : 13 au minimum, pour rester lisible dehors et sur un petit écran. */
export const font = { small: 13, body: 15, large: 17, title: 22, figure: 24 } as const;
/** Hauteur minimale d'un élément à toucher. */
export const TOUCH = 48;
export const shadow = { elevation: 2, shadowColor: '#3E2617', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } } as const;
