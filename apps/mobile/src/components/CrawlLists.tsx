import { View } from 'react-native';

import { ListRow } from '@/components/ui/list-row';
import { Text } from '@/components/ui/text';

type CrawlRow = { id: string; name: string; line: string };

type CrawlListsProps = {
  planned: CrawlRow[];
  past: CrawlRow[];
  onOpenPlanned: (id: string) => void;
  onOpenPast: (id: string) => void;
};

function Group({
  title,
  rows,
  onOpen,
}: {
  title: string;
  rows: CrawlRow[];
  onOpen: (id: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <View className="gap-2">
      <Text variant="label">{title}</Text>
      {rows.map((row) => (
        <ListRow key={row.id} title={row.name} subtitle={row.line} onPress={() => onOpen(row.id)} />
      ))}
    </View>
  );
}

export function CrawlLists({ planned, past, onOpenPlanned, onOpenPast }: CrawlListsProps) {
  if (planned.length === 0 && past.length === 0) {
    return <Text variant="muted">Planned and past crawls will show up here.</Text>;
  }
  return (
    <View className="gap-5">
      <Group title="Planned" rows={planned} onOpen={onOpenPlanned} />
      <Group title="Past" rows={past} onOpen={onOpenPast} />
    </View>
  );
}
