import type * as React from 'react';
import { View } from 'react-native';

import { GradientCard } from '@/components/ui/card';
import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { crawlTitle } from '@/data/crawls';

export type InviteCardCrawl = {
  name: string | null;
  startedAt: string;
  startedByName: string | null;
  memberCount: number;
};

// "Started by Ana · 3 members". A starter who is gone or has no name is left out, and so is a
// count of nobody (a crawl that went with its last member).
export function inviteCardLine({ startedByName, memberCount }: InviteCardCrawl): string | null {
  const parts = [
    startedByName === null ? null : `Started by ${startedByName}`,
    memberCount < 1 ? null : memberCount === 1 ? '1 member' : `${memberCount} members`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' · ');
}

// All that someone who is not in a crawl sees of it: its name, who started it and how many are
// in it (someone who was removed from it and asks again gets the name only: see
// `inviteCardLine`). The same card on the join page and while waiting to be let in. `label` is "Live now"
// with its dot unless the caller knows less, or more.
export function InviteCard({
  crawl,
  label = 'Live now',
  live = label === 'Live now',
  children,
}: {
  crawl: InviteCardCrawl;
  label?: string;
  live?: boolean;
  children?: React.ReactNode;
}) {
  const line = inviteCardLine(crawl);
  return (
    <GradientCard className="gap-3">
      <View className="flex-row items-center gap-2">
        {live ? <LiveDot /> : null}
        <Text variant="label">{label}</Text>
      </View>
      <Text variant="display" style={{ fontSize: 20 }} numberOfLines={2}>
        {crawlTitle(crawl)}
      </Text>
      {line !== null && <Text variant="muted">{line}</Text>}
      {children ? <View style={{ marginTop: 2 }}>{children}</View> : null}
    </GradientCard>
  );
}
