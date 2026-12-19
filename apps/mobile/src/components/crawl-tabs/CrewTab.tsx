import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { observersLocationLine, type Crawl } from '@/sample';
import { Switch } from '@/components/ui/switch';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

export function CrewTab({ crawl, mode }: Props) {
  const member = mode === 'member';
  const params = { crawlId: crawl.id };
  const [sharing, setSharing] = useState(false);
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.box}>
        <View style={styles.flex}>
          <Text style={styles.bold}>{crawl.crewLine}</Text>
          {member && crawl.fromYouLine && <Text>{crawl.fromYouLine}</Text>}
        </View>
        {member && (
          <Pressable accessibilityRole="button" onPress={() => {}} style={styles.button}>
            <Text>Directions</Text>
          </Pressable>
        )}
      </View>
      {member && (
        <View style={styles.box}>
          <View style={styles.flex}>
            <Text>Share my location</Text>
            <Text>{`crew only · ${observersLocationLine(crawl)}`}</Text>
          </View>
          <Switch
            accessibilityLabel="Share my location"
            value={sharing}
            onValueChange={setSharing}
          />
        </View>
      )}
      <View style={styles.header}>
        <Text style={styles.bold}>{`Members (${crawl.members.length})`}</Text>
        {member && (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Invite"
            onPress={() => router.push({ pathname: '/crawl/[crawlId]/invite', params })}
          >
            <GradientText style={styles.link}>Invite</GradientText>
          </Pressable>
        )}
      </View>
      {crawl.members.map((person) => (
        <View key={person.id} style={styles.box}>
          <View style={styles.flex}>
            <Text>{person.name}</Text>
            <Text>
              {[...(person.tags ?? []).map((tag) => tag.label), person.status].join(' · ')}
            </Text>
          </View>
          {member && person.sharesLocation && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Show ${person.name} on the map`}
              onPress={() => router.navigate({ pathname: '/crawl/[crawlId]/map', params })}
            >
              <Text>Show</Text>
            </Pressable>
          )}
        </View>
      ))}
      {member && (
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/crawl/[crawlId]/heading-home', params })}
            style={styles.button}
          >
            <Text>I'm heading home</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/crawl/[crawlId]/settings', params })}
            style={styles.button}
          >
            <Text>Crawl settings</Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 8 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  flex: { flex: 1, gap: 2 },
  bold: { fontFamily: fonts.bodySemibold },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { fontFamily: fonts.bodySemibold, fontSize: 14 },
  button: { borderWidth: 1, borderColor: colors.border, padding: 8 },
});
