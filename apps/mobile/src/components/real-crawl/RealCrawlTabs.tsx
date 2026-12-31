import { router } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

import { useRealCrawl } from './real-crawl-context';

// The four tabs of a crawl from the device's database. Each shows only what is true of the
// crawl today; the parts whose feature is not built are left out, not filled with samples.

// What stands for a member whose name the device does not have.
const NO_NAME = 'Someone';

export function RealMapTab() {
  return (
    <View style={styles.fill}>
      <MapPlaceholder fill label="Map: members who share location, the route, the stops" />
    </View>
  );
}

export function RealStopsTab() {
  return (
    <View style={styles.empty}>
      <Text variant="muted">No stops yet</Text>
    </View>
  );
}

export function RealChatTab() {
  const { members } = useRealCrawl();
  // The members come in the order they joined: the first one started the crawl.
  const starter = members[0];
  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.lines}>
      {starter && (
        <View style={styles.log}>
          <Text style={styles.logText}>{`${starter.name ?? NO_NAME} started the crawl`}</Text>
        </View>
      )}
    </ScrollView>
  );
}

export function RealCrewTab() {
  const { crawl, members } = useRealCrawl();
  return (
    <ScrollView contentContainerStyle={styles.crew}>
      <Text variant="label">{`Members · ${members.length}`}</Text>
      <Card className="py-1">
        {members.map((member, index) => {
          const name = member.name ?? NO_NAME;
          return (
            <View key={member.personId}>
              {index > 0 && <View style={styles.separator} />}
              <View style={styles.memberRow}>
                <Avatar name={name} />
                <Text numberOfLines={1} style={styles.name}>
                  {name}
                </Text>
                {member.isAdmin && <Pill label="Admin" />}
              </View>
            </View>
          );
        })}
      </Card>
      <View style={styles.bottom}>
        <Button
          variant="outline"
          icon={Settings}
          gradientIcon
          label=""
          accessibilityLabel="Crawl settings"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/settings', params: { crawlId: crawl.id } })
          }
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  lines: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 9,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  log: { alignSelf: 'center', maxWidth: '100%' },
  logText: { fontFamily: fonts.body, fontSize: 11.5, color: colors.mutedForeground },
  crew: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 16, gap: 10 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  name: { flexShrink: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  separator: { height: 1, backgroundColor: colors.border, marginHorizontal: -16 },
  bottom: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 6 },
});
