import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { fixturesEnabled } from '@/data/fixtures/enabled';
import { screenList } from '@/dev/screen-list';
import { Text } from '@/components/ui/text';
import { ACTIVE_CRAWL_ID, setSampleSos, useSampleSos, type SampleSos } from '@/sample';
import { colors, fonts } from '@/theme/tokens';

const sosTabs = ['Off', 'Theirs', 'Mine'] as const;
type SosTab = (typeof sosTabs)[number];

function toState(tab: string | undefined): SampleSos | null {
  if (tab === 'off') return { kind: 'off' };
  if (tab === 'theirs' || tab === 'mine') return { kind: tab, crawlId: ACTIVE_CRAWL_ID };
  return null;
}

// A screen of a crawl that only a fixture holds has nothing to show in a build without fixtures.
const screens = screenList.filter((s) => fixturesEnabled || !s.needsFixture);
const groups = [...new Set(screens.map((s) => s.group))];

export default function AllScreensScreen() {
  const sos = useSampleSos();
  const { sos: sosParam } = useLocalSearchParams<{ sos?: string }>();
  const tab: SosTab = sos.kind === 'theirs' ? 'Theirs' : sos.kind === 'mine' ? 'Mine' : 'Off';

  // The deep link /dev?sos=theirs sets the sample SOS once.
  useEffect(() => {
    const next = toState(sosParam);
    if (next) setSampleSos(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.container}
    >
      <Stack.Screen options={{ title: 'All screens' }} />
      <View style={styles.section}>
        <Text variant="label">Sample SOS</Text>
        <SegmentedTabs
          tabs={sosTabs}
          value={tab}
          onChange={(t) => setSampleSos(toState(t.toLowerCase())!)}
        />
      </View>
      {groups.map((group) => (
        <View key={group} style={styles.section}>
          <Text variant="label">{group}</Text>
          <CardRows>
            {screens
              .filter((s) => s.group === group)
              .map((s) => (
                <Link key={`${s.path}#${s.variant ?? ''}`} href={s.href} asChild>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={s.title}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      paddingVertical: 14,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodyMedium, fontSize: 14.5 }}
                    >
                      {s.title}
                    </Text>
                    <ChevronRight size={18} color={colors.mutedForeground} />
                  </Pressable>
                </Link>
              ))}
          </CardRows>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 18, gap: 10 },
  section: { gap: 10 },
});
