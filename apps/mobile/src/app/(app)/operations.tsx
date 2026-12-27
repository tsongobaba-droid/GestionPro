import { menuFor, searchMenu, type MenuItem } from '@cacao/core';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useActiveCompany } from '../../auth/session-context';
import { Card, Empty, Field, ListItem, Screen, Subtitle } from '../../ui/components';

export { ErrorScreen as ErrorBoundary } from '../../ui/error-screen';

/** CACAO PROFIT GESTION : toutes les fonctions autorisées, rangées par métier, avec recherche (Prompt 15 §3, §5). */
export default function OperationsScreen() {
  const { can } = useActiveCompany();
  const [q, setQ] = useState('');
  const found = searchMenu(can, q);
  const row = (m: MenuItem) => <ListItem key={m.key} icon={m.icon} title={m.label} subtitle={m.hint} onPress={() => router.push(m.href as Href)} />;
  return (
    <Screen>
      <Field label="Chercher une fonction" value={q} onChangeText={setQ} placeholder="Ex. séchage, dettes, transport" returnKeyType="search" />
      {q.trim() ? (
        <Card>{found.length ? found.map(row) : <Empty icon="search" title="Rien trouvé" text="Essayez un autre mot, ou parcourez les catégories." action="Effacer la recherche" onAction={() => setQ('')} />}</Card>
      ) : menuFor(can).map((g) => (
        <Card key={g.group}>
          <Subtitle>{g.label}</Subtitle>
          {g.items.map(row)}
        </Card>
      ))}
    </Screen>
  );
}
