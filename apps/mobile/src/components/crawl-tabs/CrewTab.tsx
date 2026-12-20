import { router } from 'expo-router';
import { House, MapPin, Navigation, Settings } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { observersLocationLine, type Crawl } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, GradientCard } from '@/components/ui/card';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { LiveDot, Pill } from '@/components/ui/pill';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

export function CrewTab({ crawl, mode }: Props) {
  const member = mode === 'member';
  const params = { crawlId: crawl.id };
  const invite = () => router.push({ pathname: '/crawl/[crawlId]/invite', params });
  const [sharing, setSharing] = useState(false);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <GradientCard className="px-[14px] py-[13px]">
        <View style={styles.spread}>
          <View style={styles.fill}>
            <View style={styles.crewRow}>
              <View style={styles.dot}>
                <LiveDot />
              </View>
              <Text numberOfLines={1} style={[styles.name, styles.fill]}>
                {crawl.crewLine}
              </Text>
            </View>
            {member && crawl.fromYouLine && (
              <Text numberOfLines={1} style={styles.sub}>
                {crawl.fromYouLine}
              </Text>
            )}
          </View>
          {member && (
            <View style={styles.fixed}>
              <Button
                variant="outline"
                size="sm"
                icon={Navigation}
                gradientIcon
                label="Directions"
                onPress={() => {}}
              />
            </View>
          )}
        </View>
      </GradientCard>
      {member && (
        <Card>
          <View style={styles.spread}>
            <View style={styles.fill}>
              <Text style={styles.name}>Share my location</Text>
              <Text style={styles.sub}>{`Crew only. ${observersLocationLine(crawl)}`}</Text>
            </View>
            <Switch
              accessibilityLabel="Share my location"
              value={sharing}
              onValueChange={setSharing}
            />
          </View>
        </Card>
      )}
      <View style={[styles.spread, styles.membersHeader]}>
        <Text variant="label" style={styles.fill}>{`Members · ${crawl.members.length}`}</Text>
        {member && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Invite"
            {...webKeyActivation('link', invite)}
            onPress={invite}
          >
            <GradientText accessible={false} style={styles.link}>
              Invite
            </GradientText>
          </Pressable>
        )}
      </View>
      <Card className="py-1">
        {crawl.members.map((person, index) => (
          <View key={person.id}>
            {index > 0 && <View style={styles.separator} />}
            <View style={[styles.spread, styles.memberRow]}>
              <Avatar name={person.name} dimmed={person.away} />
              <View style={styles.fill}>
                <View style={styles.nameRow}>
                  <Text numberOfLines={1} style={[styles.name, styles.nameText]}>
                    {person.name}
                  </Text>
                  {(person.tags ?? []).map((tag) => (
                    <Pill key={tag.label} label={tag.label} tone={tag.tone} />
                  ))}
                </View>
                <Text numberOfLines={1} style={styles.sub}>
                  {person.status}
                </Text>
              </View>
              {member && person.sharesLocation && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Show ${person.name} on the map`}
                  hitSlop={10}
                  onPress={() => router.navigate({ pathname: '/crawl/[crawlId]/map', params })}
                  style={styles.pin}
                >
                  <GradientIcon icon={MapPin} size={24} />
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </Card>
      {member && (
        <View style={styles.bottom}>
          <View style={styles.fill}>
            <Button
              variant="outline"
              icon={House}
              gradientIcon
              label="I'm heading home"
              onPress={() => router.push({ pathname: '/crawl/[crawlId]/heading-home', params })}
            />
          </View>
          <Button
            variant="outline"
            icon={Settings}
            gradientIcon
            label=""
            accessibilityLabel="Crawl settings"
            onPress={() => router.push({ pathname: '/crawl/[crawlId]/settings', params })}
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 10 },
  spread: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  fixed: { flexShrink: 0 },
  crewRow: { flexDirection: 'row', alignItems: 'center' },
  dot: { marginRight: 7 },
  name: { fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  nameText: { flexShrink: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  sub: { fontFamily: fonts.body, fontSize: 12.5, color: colors.mutedForeground, marginTop: 2 },
  membersHeader: { marginTop: 6 },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
  memberRow: { paddingVertical: 9 },
  separator: { height: 1, backgroundColor: colors.border, marginHorizontal: -16 },
  pin: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  bottom: { flexDirection: 'row', gap: 12, marginTop: 6 },
});
