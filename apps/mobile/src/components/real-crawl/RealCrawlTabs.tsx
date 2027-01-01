import { router } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

import { type RealCrawl, useRealCrawl } from './real-crawl-context';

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

// Who started the crawl is in its details. A crawl that has none yet (its start has not come
// back from the server) has one member, who started it. With the details, no name means the
// person who started it is gone or never gave one.
function startLine(details: RealCrawl['details'], members: RealCrawl['members']): string {
  if (details !== null) {
    return details.startedByName === null
      ? 'The crawl started'
      : `${details.startedByName} started the crawl`;
  }
  const starter = members[0];
  return starter ? `${starter.name ?? NO_NAME} started the crawl` : 'The crawl started';
}

export function RealChatTab() {
  const { members, details } = useRealCrawl();
  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.lines}>
      <View style={styles.log}>
        <Text style={styles.logText}>{startLine(details, members)}</Text>
      </View>
    </ScrollView>
  );
}

export function RealCrewTab() {
  const { crawl, members } = useRealCrawl();
  const invite = () =>
    router.push({ pathname: '/crawl/[crawlId]/invite', params: { crawlId: crawl.id } });
  return (
    <ScrollView contentContainerStyle={styles.crew}>
      <View style={styles.membersHeader}>
        <Text variant="label" style={styles.fill}>{`Members · ${members.length}`}</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Invite"
          hitSlop={8}
          {...webKeyActivation('link', invite)}
          onPress={invite}
        >
          <GradientText accessible={false} style={styles.link}>
            Invite
          </GradientText>
        </Pressable>
      </View>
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
  membersHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  name: { flexShrink: 1, minWidth: 0, fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  separator: { height: 1, backgroundColor: colors.border, marginHorizontal: -16 },
  bottom: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 6 },
});
