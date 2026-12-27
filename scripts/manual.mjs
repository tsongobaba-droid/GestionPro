#!/usr/bin/env node
/** Écrit docs/manuel-utilisation.md et docs/formation.md à partir de l'aide de l'application (source unique). */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const core = new URL('../packages/core/src/help/', import.meta.url);
const { MANUAL, HELP_TOPICS } = await import(new URL('manual.ts', core).href);
const { ANSWERS } = await import(new URL('answers.ts', core).href);
const { EXERCISES, TRAINING, TRAINING_RULE } = await import(new URL('training.ts', core).href);
const list = (items) => items.map((x) => `- ${x}`).join('\n');
const title = (id) => MANUAL.find((a) => a.id === id)?.title ?? id;

export function manualMarkdown() {
  const topics = Object.entries(HELP_TOPICS);
  const chapters = topics.map(([key, label]) => `## ${label}\n\n${MANUAL.filter((a) => a.topic === key).map((a) => `### ${a.title}

**À quoi ça sert.** ${a.purpose}

**Quand l'utiliser.** ${a.when}

**Où aller.** ${a.access}

**Étapes**

${a.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

**À renseigner**

${list(a.fields)}

**Résultat attendu.** ${a.result}

**Erreurs à éviter**

${list(a.mistakes)}
`).join('\n')}`);
  const answers = [['faq', 'Questions fréquentes'], ['error', 'Messages d’erreur et solutions'], ['tip', 'Conseils']]
    .map(([kind, label]) => `## ${label}\n\n${ANSWERS.filter((a) => a.kind === kind).map((a) => `**${a.q}**\n\n${a.a}\n`).join('\n')}`);
  return `# Manuel d'utilisation de CACAO PROFIT

Les mots entre « » sont ceux des écrans. Ce manuel est aussi dans l'application, même sans Internet : Profil → Aide.

<!-- Fichier produit par « npm run docs:manuel » : modifier packages/core/src/help, pas ce fichier. -->

${[...chapters, ...answers].join('\n')}`;
}
export function trainingMarkdown() {
  return `# Formation par profil

${TRAINING_RULE}

<!-- Fichier produit par « npm run docs:manuel ». -->

## Parcours

${TRAINING.map((t) => `### ${t.title}\n\n${t.goal}\n\n**Leçons**\n\n${t.lessons.map((l, i) => `${i + 1}. ${title(l)}`).join('\n')}\n\n**Exercices :** ${t.exercises.map((e) => EXERCISES.find((x) => x.id === e).title).join(' · ')}\n`).join('\n')}
## Exercices (données fictives)

${EXERCISES.map((e) => `### ${e.title}\n\n${e.task}\n\n**Résultat attendu.** ${e.expected}\n`).join('\n')}
## Grille du formateur

Personne : ____________ Profil : ____________ Date : ____________ Formateur : ____________

| Exercice | À vérifier | Seul | Avec aide | À revoir |
|---|---|---|---|---|
${EXERCISES.flatMap((e) => e.checks.map((c, i) => `| ${i ? '' : e.title} | ${c} | | | |`)).join('\n')}

Une opération est maîtrisée quand toutes ses lignes sont cochées « Seul ».
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const docs = join(import.meta.dirname, '..', 'docs');
  writeFileSync(join(docs, 'manuel-utilisation.md'), manualMarkdown());
  writeFileSync(join(docs, 'formation.md'), trainingMarkdown());
  console.log('Manuel et formation écrits dans docs/.');
}
