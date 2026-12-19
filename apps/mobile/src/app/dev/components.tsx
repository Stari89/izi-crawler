import { Stack } from 'expo-router';
import {
  Beer,
  CalendarClock,
  ListOrdered,
  Footprints,
  Map,
  MapPinCheck,
  MessageCircle,
  Play,
  QrCode,
  Route,
  Search,
  Send,
  Users,
} from 'lucide-react-native';
import * as React from 'react';
import { ScrollView, View } from 'react-native';

import { CrawlLists } from '@/components/CrawlLists';
import { HomeCard } from '@/components/HomeCard';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Divider } from '@/components/ui/divider';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { LinkLine } from '@/components/ui/link-line';
import { ListRow } from '@/components/ui/list-row';
import { Badge, LiveDot, Pill, SosPill } from '@/components/ui/pill';
import { SheetRow } from '@/components/ui/sheet-row';
import { Skeleton } from '@/components/ui/skeleton';
import { SosFill } from '@/components/ui/sunset';
import { Switch } from '@/components/ui/switch';
import { TabBar, type TabItem } from '@/components/ui/tab-bar';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { SosBannerView } from '@/components/SosBanner';
import { colors, fonts } from '@/theme/tokens';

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
  const [switchOn, setSwitchOn] = React.useState(true);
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
        <Button
          label="Outline, gradient icon"
          variant="outline"
          icon={Send}
          gradientIcon
          onPress={noop}
        />
        <Button label="Outline disabled" variant="outline" onPress={noop} disabled />
        <Button label="Ghost" variant="ghost" onPress={noop} />
        <Button label="Ghost disabled" variant="ghost" onPress={noop} disabled />
        <View className="flex-row flex-wrap items-center gap-3">
          <Button label="Small primary" size="sm" onPress={noop} />
          <Button label="Small outline" size="sm" variant="outline" onPress={noop} />
          <Button label="Small ghost" size="sm" variant="ghost" onPress={noop} />
          <Button label="" accessibilityLabel="Send" icon={Send} onPress={noop} />
        </View>
      </Section>

      <Section title="Fields and links">
        <TextField label="Your name" placeholder="What do we call you?" />
        <TextField
          placeholder="Search venues"
          leading={<Search size={18} color={colors.mutedForeground} />}
        />
        <TextField variant="code" defaultValue="K7QM2P" />
        <Divider label="or" />
        <LinkLine prefix="New here?" label="Create an account" onPress={noop} />
        <LinkLine label="Not now" muted onPress={noop} />
      </Section>

      <Section title="Cards">
        <Card>
          <Text variant="body">A plain card</Text>
        </Card>
        <ListRow title="Saturday pub run" subtitle="6 stops" onPress={noop} />
        <ListRow title="Old town classics" onPress={noop} />
      </Section>

      <Section title="Home card">
        <HomeCard
          state="active"
          name="Friday in Ljubljana"
          line="Stop 3 of 6 · Lajbah · 7 people"
          onBack={noop}
        />
        <HomeCard
          state="today"
          name="Saturday pub run"
          time="20:00"
          line="6 stops · 5 people"
          isAdmin
          onStart={noop}
          onOpen={noop}
        />
        <HomeCard state="idle" onStart={noop} />
      </Section>

      <Section title="Crawl lists">
        <CrawlLists planned={[]} past={[]} onOpenPlanned={noop} onOpenPast={noop} />
      </Section>

      <Section title="Gradient text and icons">
        <GradientText style={{ fontFamily: fonts.bodySemibold, fontSize: 16 }}>
          Gradient text
        </GradientText>
        <View className="flex-row items-center gap-3">
          <GradientIcon icon={Beer} size={24} />
          <GradientIcon icon={Map} size={24} strokeWidth={1.75} />
          <GradientIcon icon={Users} size={24} />
        </View>
      </Section>

      <Section title="Switch">
        <View className="flex-row items-center gap-4">
          <Switch value={switchOn} onValueChange={setSwitchOn} accessibilityLabel="Demo switch" />
          <Switch
            value={!switchOn}
            onValueChange={(v) => setSwitchOn(!v)}
            accessibilityLabel="Demo switch, inverted"
          />
          <Switch value onValueChange={noop} accessibilityLabel="On, disabled" disabled />
        </View>
      </Section>

      <Section title="Sheet rows">
        <SheetRow
          primary
          icon={Play}
          title="Start a crawl"
          subtitle="Right now, one tap"
          onPress={noop}
        />
        <SheetRow
          icon={CalendarClock}
          title="Plan a crawl"
          subtitle="Pick a date and a route"
          onPress={noop}
        />
        <SheetRow
          icon={QrCode}
          title="Join a crawl"
          subtitle="Scan a QR code or type a code"
          onPress={noop}
        />
      </Section>

      <Section title="Avatars">
        <View className="flex-row items-center gap-3">
          <Avatar name="damjan" />
          <Avatar name="Ana" size="sm" />
          <Avatar name="Nik" dimmed />
        </View>
      </Section>

      <Section title="Pills">
        <View className="flex-row flex-wrap items-center gap-3">
          <Pill label="Pill" />
          <Pill label="battery 8%" tone="warn" />
          <Badge count={3} />
          <Badge count={150} />
          <SosPill onPress={noop} />
          <LiveDot />
        </View>
      </Section>

      <Section title="SOS red">
        <SosFill
          style={{ borderRadius: 16, height: 64, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text variant="label" style={{ color: colors.white }}>
            SOS red
          </Text>
        </SosFill>
      </Section>

      <Section title="SOS banner">
        <SosBannerView sender="Luka" distanceLine="350 m away" />
      </Section>

      <Section title="Tab bars">
        <TabBar
          tabs={homeTabs}
          activeKey={homeKey}
          onTabPress={setHomeKey}
          center={{ label: 'Crawl!', icon: Footprints, onPress: noop }}
        />
        <TabBar
          tabs={crawlTabs}
          activeKey={crawlKey}
          onTabPress={setCrawlKey}
          center={{ label: 'Check in', icon: MapPinCheck, onPress: noop }}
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
