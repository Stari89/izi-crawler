import { Stack } from 'expo-router';
import { Beer, ListOrdered, Map, MessageCircle, Plus, Route, Users } from 'lucide-react-native';
import * as React from 'react';
import { ScrollView, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Card, GradientCard } from '@/components/ui/card';
import { ListRow } from '@/components/ui/list-row';
import { Badge, LiveDot, Pill, SosPill } from '@/components/ui/pill';
import { Skeleton } from '@/components/ui/skeleton';
import { TabBar, type TabItem } from '@/components/ui/tab-bar';
import { Text } from '@/components/ui/text';

const noop = () => {};

const homeTabs: TabItem[] = [
  { key: 'crawls', label: 'Crawls', icon: Beer },
  { key: 'routes', label: 'Routes', icon: Route },
];

const crawlTabs: TabItem[] = [
  { key: 'map', label: 'Map', icon: Map },
  { key: 'stops', label: 'Stops', icon: ListOrdered },
  { key: 'chat', label: 'Chat', icon: MessageCircle, badge: 3 },
  { key: 'crew', label: 'Crew', icon: Users },
];

const observerTabs: TabItem[] = [
  { key: 'map', label: 'Map', icon: Map },
  { key: 'stops', label: 'Stops', icon: ListOrdered },
  { key: 'chat', label: 'Chat', icon: MessageCircle },
  { key: 'crew', label: 'Crew', icon: Users },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-3">
      <Text variant="label">{title}</Text>
      {children}
    </View>
  );
}

export default function ComponentsScreen() {
  const [homeKey, setHomeKey] = React.useState('crawls');
  const [crawlKey, setCrawlKey] = React.useState('map');
  const [observerKey, setObserverKey] = React.useState('map');

  return (
    <ScrollView className="bg-background flex-1" contentContainerClassName="gap-6 p-4 pb-10">
      <Stack.Screen options={{ title: 'Components' }} />

      <Section title="Text">
        <Text variant="display">Display</Text>
        <Text variant="title">Title</Text>
        <Text variant="body">Body</Text>
        <Text variant="muted">Muted</Text>
        <Text variant="label">Label</Text>
      </Section>

      <Section title="Buttons">
        <Button label="Primary" onPress={noop} />
        <Button label="Primary disabled" onPress={noop} disabled />
        <Button label="Outline" variant="outline" onPress={noop} />
        <Button label="Outline disabled" variant="outline" onPress={noop} disabled />
        <Button label="Ghost" variant="ghost" onPress={noop} />
        <Button label="Ghost disabled" variant="ghost" onPress={noop} disabled />
      </Section>

      <Section title="Cards">
        <GradientCard className="gap-2">
          <View className="flex-row items-center gap-2">
            <LiveDot />
            <Text variant="label">Live now</Text>
          </View>
          <Text variant="display">Friday in Ljubljana</Text>
          <Text variant="muted">Stop 3 of 6 · Lajbah · 7 people</Text>
          <Button label="Back to crawl" onPress={noop} />
        </GradientCard>
        <Card>
          <Text variant="body">A plain card</Text>
        </Card>
        <ListRow title="Saturday pub run" subtitle="6 stops" onPress={noop} />
        <ListRow title="Old town classics" onPress={noop} />
      </Section>

      <Section title="Pills">
        <View className="flex-row flex-wrap items-center gap-3">
          <Pill label="Pill" />
          <Badge count={3} />
          <Badge count={150} />
          <SosPill onPress={noop} />
          <LiveDot />
        </View>
      </Section>

      <Section title="Tab bars">
        <TabBar
          tabs={homeTabs}
          activeKey={homeKey}
          onTabPress={setHomeKey}
          center={{ label: 'New', icon: Plus, onPress: noop }}
        />
        <TabBar
          tabs={crawlTabs}
          activeKey={crawlKey}
          onTabPress={setCrawlKey}
          center={{ label: 'Check in', onPress: noop, wide: true }}
        />
        <TabBar tabs={observerTabs} activeKey={observerKey} onTabPress={setObserverKey} />
      </Section>

      <Section title="Skeletons">
        <Skeleton shape="line" />
        <Skeleton shape="title" width="60%" />
        <Skeleton shape="button" />
        <Skeleton shape="circle" width={48} />
        <Skeleton shape="pill" width={96} />
        <Card className="gap-2">
          <Skeleton shape="pill" width={80} />
          <Skeleton shape="title" width="70%" />
          <Skeleton shape="line" width="50%" />
          <Skeleton shape="button" />
        </Card>
        <View className="gap-3">
          <View className="items-center">
            <Skeleton shape="pill" width={120} />
          </View>
          <Skeleton shape="line" width="65%" height={40} />
          <View className="items-end">
            <Skeleton shape="line" width="55%" height={40} />
          </View>
          <Skeleton shape="line" width="70%" height={140} />
        </View>
      </Section>
    </ScrollView>
  );
}
