import type * as React from 'react';
import { View } from 'react-native';

import { GradientCard } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import type { Crawl } from '@/sample/types';

function statusLabel(crawl: Crawl): string {
  if (crawl.status === 'active') return 'Live now';
  if (crawl.status === 'planned') return `Planned · ${crawl.when}`;
  return 'Ended';
}

export function CrawlIntroCard({ crawl, children }: { crawl: Crawl; children?: React.ReactNode }) {
  return (
    <GradientCard className="gap-3">
      <View className="flex-row items-center gap-2">
        {crawl.status === 'active' ? <LiveDot /> : null}
        <Text variant="label">{statusLabel(crawl)}</Text>
      </View>
      <Text variant="display" style={{ fontSize: 20 }} numberOfLines={2}>
        {crawl.name}
      </Text>
      <Text variant="muted">{`Started by ${crawl.admin} · ${crawl.members.length} members`}</Text>
      {children ? <View style={{ marginTop: 2 }}>{children}</View> : null}
    </GradientCard>
  );
}
