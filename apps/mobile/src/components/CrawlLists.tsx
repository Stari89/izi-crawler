import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListRow } from '@/components/ui/list-row';
import { Text } from '@/components/ui/text';
import { fonts } from '@/theme/tokens';

type CrawlRow = { id: string; name: string; line: string };

// A crawl whose start the server would not take. Not a crawl the person is in.
export type NotSentCrawl = { id: string; name: string; reason: string };

type CrawlListsProps = {
  // Shown above the lists, with no heading. Not red: red is for SOS.
  notSent?: NotSentCrawl[];
  onDiscard?: (id: string) => void;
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

function NotSentRow({ crawl, onDiscard }: { crawl: NotSentCrawl; onDiscard: () => void }) {
  return (
    <Card testID={`not-sent-${crawl.id}`}>
      <Text variant="body" style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>
        {crawl.name}
      </Text>
      <View className="flex-row items-center gap-3" style={{ marginTop: 6 }}>
        <Text variant="muted" style={{ flex: 1, minWidth: 0, fontSize: 12.5 }}>
          {`Not sent: ${crawl.reason}`}
        </Text>
        <Button
          variant="outline"
          size="sm"
          label="Discard"
          accessibilityLabel={`Discard ${crawl.name}`}
          onPress={onDiscard}
        />
      </View>
    </Card>
  );
}

export function CrawlLists({
  notSent = [],
  onDiscard,
  planned,
  past,
  onOpenPlanned,
  onOpenPast,
}: CrawlListsProps) {
  const isEmpty = planned.length === 0 && past.length === 0;
  return (
    <View className="gap-5">
      {notSent.length > 0 && (
        <View className="gap-2">
          {notSent.map((crawl) => (
            <NotSentRow key={crawl.id} crawl={crawl} onDiscard={() => onDiscard?.(crawl.id)} />
          ))}
        </View>
      )}
      {isEmpty && <Text variant="muted">Planned and past crawls will show up here.</Text>}
      <Group title="Planned" rows={planned} onOpen={onOpenPlanned} />
      <Group title="Past" rows={past} onOpen={onOpenPast} />
    </View>
  );
}
