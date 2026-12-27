#!/usr/bin/env node
/**
 * Identité visuelle : produit le logo de l'application, l'icône, l'écran de démarrage et le favicon à partir d'un seul dessin.
 * Usage : node scripts/brand.mjs   (nécessite le paquet @resvg/resvg-js ; son dossier peut être donné dans RESVG_DIR)
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(process.env.RESVG_DIR ? join(process.env.RESVG_DIR, 'x.js') : import.meta.url);
const { Resvg } = require('@resvg/resvg-js');
const mobile = join(import.meta.dirname, '..', 'apps', 'mobile');

/** Dessin sur une grille de 100 : cabosse, barres qui montent, feuille. */
const LOGO = {
  // Cabosse allongée à pointe, inclinée ; ses côtes sont trois barres qui montent.
  pod: 'M50 13 C62 13 74 27 75 47 C76 66 67 83 52 97 C51 98 49 98 48 97 C33 83 24 66 25 47 C26 27 38 13 50 13 Z',
  stem: 'M50 15 C50 10 49 7 46 3',
  leaf: 'M50 9 C55 -3 70 -7 83 -2 C78 11 63 17 50 9 Z',
  bars: [[33, 55, 8, 17], [46, 41, 8, 41], [59, 27, 8, 45]],
  tilt: 16,
};
const bars = (fill) => LOGO.bars.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${fill}"/>`).join('');
const mark = ({ pod, bar, leaf }) => `<g transform="rotate(${LOGO.tilt} 50 55)"><path d="${LOGO.leaf}" fill="${leaf}"/><path d="${LOGO.stem}" stroke="${leaf}" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="${LOGO.pod}" fill="${pod}"/>${bars(bar)}</g>`;
const DARK = { pod: '#E9A93A', bar: '#4A2C1A', leaf: '#8BC34A' };
const LIGHT = { pod: '#E0A32E', bar: '#5D3A24', leaf: '#2A7330' };
const ground = '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6E472E"/><stop offset="1" stop-color="#4A2C1A"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/>';
const place = (inner, scale) => `<g transform="translate(${50 - 51 * scale} ${50 - 48 * scale}) scale(${scale})">${inner}</g>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const png = (file, body, size) => writeFileSync(join(mobile, 'assets', 'images', file), new Resvg(svg(body), { fitTo: { mode: 'width', value: size } }).render().asPng());

mkdirSync(join(mobile, 'assets', 'brand'), { recursive: true });
writeFileSync(join(mobile, 'assets', 'brand', 'logo.svg'), `${svg(place(mark(LIGHT), 0.92))}\n`);
writeFileSync(join(mobile, 'assets', 'brand', 'logo-fond-sombre.svg'), `${svg(place(mark(DARK), 0.92))}\n`);
png('icon.png', ground + place(mark(DARK), 0.74), 1024);
png('android-icon-background.png', ground, 1024);
// Android découpe l'icône (rond, carré…) : le dessin reste dans les 66 % du centre.
png('android-icon-foreground.png', place(mark(DARK), 0.54), 1024);
png('android-icon-monochrome.png', place(`<g transform="rotate(${LOGO.tilt} 50 55)"><mask id="m"><rect x="-20" y="-20" width="140" height="140" fill="#fff"/>${bars('#000')}</mask>
  <path d="${LOGO.leaf}" fill="#fff"/><path d="${LOGO.stem}" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none"/><path d="${LOGO.pod}" fill="#fff" mask="url(#m)"/></g>`, 0.54), 1024);
png('splash-icon.png', place(mark(DARK), 0.9), 600);
png('favicon.png', ground + place(mark(DARK), 0.8), 64);
writeFileSync(join(mobile, 'src', 'ui', 'logo-data.ts'), `/** Dessin du logo sur une grille de 100. Fichier généré par scripts/brand.mjs. */
export const LOGO = {
  pod: '${LOGO.pod}',
  stem: '${LOGO.stem}',
  leaf: '${LOGO.leaf}',
  bars: ${JSON.stringify(LOGO.bars).replace(/,/g, ', ')},
  tilt: ${LOGO.tilt},
} as const;
`);
console.log('✔ Logo, icônes et écran de démarrage générés.');
