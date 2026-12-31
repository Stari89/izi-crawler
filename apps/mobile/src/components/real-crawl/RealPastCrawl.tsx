import { Redirect, Stack, useIsFocused } from 'expo-router';
import { View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { GradientCard } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { crawlTitle, useCrawl } from '@/data/crawls';
import { formatDay } from '@/lib/dates';
import { colors, fonts } from '@/theme/tokens';

import { useCrawlHref } from './use-ended-exit';

// The Past crawl of a crawl from the device's database: only what is true of it. The stops, their
// map and "Watch the montage" come with their features.
export function RealPastCrawl({ crawlId }: { crawlId: string }) {
  const data = useCrawl(crawlId);
  const mapHref = useCrawlHref(crawlId, 'map');
  const isFocused = useIsFocused();
  const blank = <View style={{ flex: 1, backgroundColor: colors.background }} />;
  if (data === undefined) return blank;
  if (data === null || data.crawl.sendState === 'refused') return <NotFound what="Crawl" />;
  const { crawl, members } = data;
  // A crawl that is still on has no Past crawl: its own screens show it. Only from the top of
  // the stack: a redirect from beneath would take the place of the screen on top.
  if (crawl.endedAt === null) return isFocused ? <Redirect href={mapHref} /> : blank;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: crawlTitle(crawl) }} />
      <GradientCard>
        <View style={{ gap: 10 }}>
          <Text variant="label">Ended</Text>
          <Text style={{ fontFamily: fonts.display, fontSize: 17 }}>
            {formatDay(crawl.endedAt)}
          </Text>
          <Text variant="muted">
            {`${members.length} ${members.length === 1 ? 'member' : 'members'} · No stops`}
          </Text>
        </View>
      </GradientCard>
    </FormScreen>
  );
}
