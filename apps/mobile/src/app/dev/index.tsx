import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { SegmentedTabs } from '@/components/SegmentedTabs';
import { screenList } from '@/dev/screen-list';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { ACTIVE_CRAWL_ID, setSampleSos, useSampleSos, type SampleSos } from '@/sample';
import { fonts } from '@/theme/tokens';

const sosTabs = ['Off', 'Theirs', 'Mine'] as const;
type SosTab = (typeof sosTabs)[number];

function toState(tab: string | undefined): SampleSos | null {
  if (tab === 'off') return { kind: 'off' };
  if (tab === 'theirs' || tab === 'mine') return { kind: tab, crawlId: ACTIVE_CRAWL_ID };
  return null;
}

const groups = [...new Set(screenList.map((s) => s.group))];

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
    <ScrollView contentContainerStyle={styles.container}>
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
          <Text style={styles.group}>{group}</Text>
          {screenList
            .filter((s) => s.group === group)
            .map((s) => (
              <Link key={`${s.path}#${s.variant ?? ''}`} href={s.href} asChild>
                <Pressable accessibilityRole="link" accessibilityLabel={s.title}>
                  <GradientText style={{ fontFamily: fonts.body, fontSize: 16 }}>
                    {s.title}
                  </GradientText>
                </Pressable>
              </Link>
            ))}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 8 },
  section: { gap: 8 },
  group: { fontSize: 18, fontFamily: fonts.bodySemibold, marginTop: 12 },
});
