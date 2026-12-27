// Liste des textes français affichés par l'application, prête à être traduite (Prompt 15 §12).
// Usage : npm run i18n:extract [-- fichier.json]. Format : { "texte français": "" }, à remplir puis à donner à registerCatalog().
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';

const root = join(import.meta.dirname, '..');
const out = process.argv[2] ?? join(root, 'prive', 'textes-a-traduire.json');
const PROPS = new Set(['label', 'title', 'subtitle', 'hint', 'placeholder', 'confirm', 'description', 'accessibilityLabel', 'message', 'text']);
const found = new Set();
const add = (s) => {
  const t = s.replace(/\s+/g, ' ').trim();
  if (/\p{L}{2,}/u.test(t)) found.add(t);
};
const literals = (n) => {
  if (ts.isStringLiteralLike(n)) add(n.text);
  else if (ts.isConditionalExpression(n)) { literals(n.whenTrue); literals(n.whenFalse); }
  else if (ts.isParenthesizedExpression(n)) literals(n.expression);
};
const visit = (n) => {
  if (ts.isJsxText(n)) add(n.text);
  else if (ts.isJsxAttribute(n) && PROPS.has(n.name.getText()) && n.initializer) literals(ts.isJsxExpression(n.initializer) && n.initializer.expression ? n.initializer.expression : n.initializer);
  else if (ts.isJsxExpression(n) && n.expression && !ts.isJsxAttribute(n.parent)) literals(n.expression);
  else if (ts.isPropertyAssignment(n) && PROPS.has(n.name.getText())) literals(n.initializer);
  ts.forEachChild(n, visit);
};
const files = ['apps/mobile/src/**/*.{ts,tsx}', 'packages/core/src/**/*.ts'].flatMap((p) => globSync(p, { cwd: root }));
for (const f of files) visit(ts.createSourceFile(f, readFileSync(join(root, f), 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(Object.fromEntries([...found].sort((a, b) => a.localeCompare(b, 'fr')).map((t) => [t, ''])), null, 2) + '\n');
console.log(`${found.size} textes trouvés dans ${files.length} fichiers.`);
