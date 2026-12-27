import { suggestedPath, TRAINING, TRAINING_RULE, trainingFor, type TrainingPath } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { useActiveCompany } from '../../../auth/session-context';
import { kvGet, kvPut } from '../../../security/local';
import { Banner, Button, Card, ListItem, Muted, Screen, Subtitle, Tag, Toggle } from '../../../ui/components';
import { Select } from '../../../ui/pickers';

export { ErrorScreen as ErrorBoundary } from '../../../ui/error-screen';

/** Formation : leçons et exercices du métier, avec la grille du formateur. L'avancement reste sur ce téléphone. */
export default function TrainingScreen() {
  const db = useSQLiteContext();
  const { userId, can, active } = useActiveCompany();
  const [id, setId] = useState<TrainingPath['id']>(suggestedPath(can, active.company_type));
  const [done, setDone] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const key = `training:${userId}`;
  useEffect(() => { void kvGet<string[]>(db, key, []).then(setDone); }, [db, key]);
  const { path, lessons, exercises } = trainingFor(can, id);
  const mark = (item: string, on: boolean) => {
    const next = on ? [...done.filter((x) => x !== item), item] : done.filter((x) => x !== item);
    setDone(next);
    void kvPut(db, key, next);
  };
  const items = [...lessons.map((l) => `l:${l.id}`), ...exercises.flatMap((e) => e.checks.map((_, i) => `e:${e.id}:${i}`))];
  const count = items.filter((x) => done.includes(x)).length;
  return (
    <Screen>
      <Banner kind="warning">{TRAINING_RULE}</Banner>
      <Card>
        <Subtitle>Votre métier</Subtitle>
        <Select options={TRAINING.map((t) => ({ value: t.id, label: t.title }))} value={id} onChange={setId} />
        <Muted>{path.goal}</Muted>
        <Muted>{`${count} étape(s) terminée(s) sur ${items.length}. L’avancement est gardé sur ce téléphone.`}</Muted>
        {lessons.length < path.lessons.length || exercises.length < path.exercises.length ? <Muted>Les leçons qui demandent d’autres droits que les vôtres ne sont pas affichées.</Muted> : null}
      </Card>
      <Card>
        <Subtitle>1. Leçons</Subtitle>
        {lessons.map((l) => {
          const read = done.includes(`l:${l.id}`);
          return <ListItem key={l.id} icon={read ? 'circle-check' : 'book-open'} title={l.title} subtitle={read ? 'Lue' : l.purpose} onPress={() => { mark(`l:${l.id}`, true); router.push(`/aide/${l.id}` as Href); }} />;
        })}
      </Card>
      <Card>
        <Subtitle>2. Exercices</Subtitle>
        {exercises.length === 0 ? <Muted>Aucun exercice ne correspond à vos droits.</Muted> : null}
        {exercises.map((e) => {
          const ok = e.checks.filter((_, i) => done.includes(`e:${e.id}:${i}`)).length;
          return [
            <ListItem key={e.id} icon="clipboard-list" title={e.title} subtitle={e.task} right={<Tag label={ok === e.checks.length ? 'Réussi' : `${ok} / ${e.checks.length}`} tone={ok === e.checks.length ? 'success' : 'neutral'} />} onPress={() => setOpen(open === e.id ? null : e.id)} />,
            ...(open === e.id ? [
              <Banner key={`${e.id}-r`} kind="info">{`Résultat attendu : ${e.expected}`}</Banner>,
              <Muted key={`${e.id}-g`}>Le formateur coche ce que la personne fait seule :</Muted>,
              ...e.checks.map((c, i) => <Toggle key={`${e.id}-${c}`} label={c} value={done.includes(`e:${e.id}:${i}`)} onChange={(v) => mark(`e:${e.id}:${i}`, v)} />),
              <Button key={`${e.id}-a`} label="Revoir la leçon" variant="link" onPress={() => router.push(`/aide/${e.article}` as Href)} />,
            ] : []),
          ];
        })}
      </Card>
    </Screen>
  );
}
