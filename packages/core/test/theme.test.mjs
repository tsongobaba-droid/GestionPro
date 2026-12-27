// Contrastes de l'identité visuelle (WCAG AA : 4,5 pour 1 pour le texte) et fonctionnement du mode aperçu (Prompt 15 §2, §11).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const mobile = join(import.meta.dirname, '..', '..', '..', 'apps', 'mobile');
const read = (f) => readFileSync(join(mobile, f), 'utf8');
const theme = read('src/ui/theme.ts');
const c = Object.fromEntries([...theme.matchAll(/(\w+): '(#[0-9A-F]{6})'/gi)].map((m) => [m[1], m[2]]));
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

describe('Prompt 15 — identité visuelle', () => {
  it('tous les textes sont lisibles sur leur fond', () => {
    const pairs = [['text', 'white'], ['text', 'cream'], ['muted', 'white'], ['muted', 'cream'], ['muted', 'cacaoSoft'], ['cacao', 'white'], ['cacao', 'cream'], ['cacao', 'cacaoSoft'], ['white', 'cacao'], ['white', 'green'], ['white', 'gold'],
      ['white', 'danger'], ['green', 'white'], ['green', 'greenLight'], ['danger', 'dangerLight'], ['warning', 'warningLight'], ['info', 'infoLight'], ['gold', 'goldLight']];
    expect(pairs.map(([a, b]) => `${a}/${b} ${contrast(c[a], c[b]).toFixed(2)}`).filter((x) => Number(x.split(' ')[1]) < 4.5)).toEqual([]);
  });
  it('chaque icône utilisée existe', () => {
    const icons = new Set([...read('src/ui/icon-data.ts').matchAll(/^ {2}'([\w-]+)':/gm)].map((m) => m[1]));
    const nav = readFileSync(join(import.meta.dirname, '..', 'src', 'navigation', 'navigation.ts'), 'utf8');
    const used = [...nav.matchAll(/icon: '([\w-]+)'/g), ...read('src/ui/icon.tsx').matchAll(/: '([\w-]+)'[,}]/g), ...read('src/app/(app)/synchronisation.tsx').matchAll(/, '([\w-]+)'\]/g), ...read('src/home/sections.tsx').matchAll(/icon="([\w-]+)"/g),
      ...read('src/app/(app)/profil.tsx').matchAll(/icon="([\w-]+)"/g), ...read('src/ui/components.tsx').matchAll(/name="([\w-]+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(100);
    expect([...new Set(used)].filter((i) => !icons.has(i))).toEqual([]);
  });
  it('le faux serveur ne sert que dans le mode aperçu', () => {
    expect(read('metro.config.js')).toContain("process.env.CACAO_PREVIEW === '1'");
    expect(read('preview/supabase.ts')).not.toMatch(/https?:\/\/(?!localhost)|sb_|createClient/);
  });
});
