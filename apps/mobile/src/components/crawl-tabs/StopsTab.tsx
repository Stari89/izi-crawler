import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Check, ChevronRight, Plus } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { Crawl, Stop } from '@/sample';

import { openStop } from './stop-link';
import { Button } from '@/components/ui/button';
import { GradientCard } from '@/components/ui/card';
import { GradientText } from '@/components/ui/gradient-text';
import { LiveDot } from '@/components/ui/pill';
import { Sunset } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

// Directions open a maps app once the feature exists; the link does nothing yet.
const directions = () => {};

function stopLine(stop: Stop): string {
  if (stop.state === 'visited') {
    return [stop.arrivedAt, stop.duration, photos(stop)].filter(Boolean).join(' · ');
  }
  if (stop.state === 'current') return `here now · since ${stop.arrivedAt}`;
  return stop.distance ?? '';
}

function photos(stop: Stop): string | undefined {
  if (!stop.photoCount) return undefined;
  return `${stop.photoCount} ${stop.photoCount === 1 ? 'photo' : 'photos'}`;
}

function Node({ state, number }: { state: Stop['state']; number: number }) {
  if (state === 'current') {
    return (
      <Sunset style={[styles.node, styles.nodeNow]}>
        <Text style={[styles.nodeNumber, { color: colors.white }]}>{String(number)}</Text>
      </Sunset>
    );
  }
  if (state === 'visited') {
    return (
      <View style={[styles.node, styles.nodeDone]}>
        <Check size={16} color={colors.foreground} />
      </View>
    );
  }
  return (
    <View style={styles.node}>
      <Text style={[styles.nodeNumber, { color: colors.mutedForeground }]}>{String(number)}</Text>
    </View>
  );
}

// The line under a node: the gradient where the crew has been, plain border colour ahead.
function Line({ visited }: { visited: boolean }) {
  if (visited) {
    return (
      <LinearGradient
        colors={[colors.orange, colors.pink]}
        style={[styles.line, { opacity: 0.7 }]}
      />
    );
  }
  return <View style={[styles.line, { backgroundColor: colors.border }]} />;
}

function StopRow({
  stop,
  number,
  last,
  mode,
  crawlId,
  showCheckIn,
}: {
  stop: Stop;
  number: number;
  last: boolean;
  mode: Props['mode'];
  crawlId: string;
  showCheckIn: boolean;
}) {
  const open = () => openStop(mode, crawlId, stop.id);
  const distance = stopLine(stop);
  let content;
  if (stop.state === 'current') {
    content = (
      <Pressable accessibilityRole="button" onPress={open}>
        <GradientCard className="px-[14px] py-[13px]">
          <View style={styles.spread}>
            <View style={styles.fill}>
              <Text numberOfLines={1} style={styles.name}>
                {stop.name}
              </Text>
              <View style={styles.subRow}>
                <View style={styles.dot}>
                  <LiveDot />
                </View>
                <Text numberOfLines={1} style={styles.sub}>
                  {stopLine(stop)}
                </Text>
              </View>
            </View>
            <ChevronRight size={18} color={colors.mutedForeground} />
          </View>
        </GradientCard>
      </Pressable>
    );
  } else if (stop.state === 'visited') {
    content = (
      <Pressable accessibilityRole="button" onPress={open}>
        <Text numberOfLines={1} style={styles.name}>
          {stop.name}
        </Text>
        <View style={styles.subRow}>
          <Text numberOfLines={1} style={styles.sub}>
            {stopLine(stop)}
          </Text>
        </View>
      </Pressable>
    );
  } else {
    content = (
      <View style={styles.spread}>
        <View style={styles.fill}>
          <Text numberOfLines={1} style={styles.name}>
            {stop.name}
          </Text>
          <View style={styles.subRow}>
            <Text style={styles.sub}>{distance ? `${distance} · ` : ''}</Text>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Directions"
              {...webKeyActivation('link', directions)}
              onPress={directions}
            >
              <GradientText style={styles.link}>Directions</GradientText>
            </Pressable>
          </View>
        </View>
        {showCheckIn && (
          <View style={styles.checkIn}>
            <Button
              size="sm"
              label="Check in"
              accessibilityLabel={`Check in at ${stop.name}`}
              // One tap that changes data (it moves the crew): it does nothing in the skeleton.
              onPress={() => {}}
            />
          </View>
        )}
      </View>
    );
  }
  return (
    <View style={styles.stop}>
      <View style={styles.rail}>
        <Node state={stop.state} number={number} />
        {!last && <Line visited={stop.state === 'visited'} />}
      </View>
      <View style={[styles.content, stop.state === 'current' ? styles.contentBox : null]}>
        {content}
      </View>
    </View>
  );
}

export function StopsTab({ crawl, mode }: Props) {
  const reached = crawl.stops.filter((stop) => stop.state !== 'ahead').length;
  const nextId = crawl.stops.find((stop) => stop.state === 'ahead')?.id;
  const member = mode === 'member';
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text variant="label">{`Stops · ${reached} of ${crawl.stops.length}`}</Text>
      <View>
        {crawl.stops.map((stop, index) => (
          <StopRow
            key={stop.id}
            stop={stop}
            number={index + 1}
            last={index === crawl.stops.length - 1}
            mode={mode}
            crawlId={crawl.id}
            showCheckIn={member && stop.id === nextId}
          />
        ))}
      </View>
      {member && (
        <Button
          variant="outline"
          icon={Plus}
          label="Add a stop"
          onPress={() => router.push({ pathname: '/pick-place', params: { crawlId: crawl.id } })}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 16, gap: 10 },
  stop: { flexDirection: 'row', gap: 12, alignItems: 'stretch' },
  rail: { width: 28, alignItems: 'center' },
  node: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardRaised,
    borderWidth: 1,
    borderColor: colors.border,
  },
  nodeDone: { backgroundColor: withAlpha(colors.white, 0.06) },
  nodeNow: { borderColor: 'transparent', boxShadow: `0 0 14px ${withAlpha(colors.pink, 0.45)}` },
  nodeNumber: { fontFamily: fonts.bodyBold, fontSize: 12 },
  line: { width: 2, flex: 1, minHeight: 10 },
  content: { flex: 1, minWidth: 0, paddingTop: 3, paddingBottom: 16 },
  contentBox: { paddingTop: 0, paddingBottom: 14 },
  spread: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fill: { flex: 1, minWidth: 0 },
  checkIn: { flexShrink: 0 },
  name: { fontFamily: fonts.bodySemibold, fontSize: 14.5 },
  subRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  dot: { marginRight: 6 },
  sub: { fontFamily: fonts.body, fontSize: 12.5, color: colors.mutedForeground },
  link: { fontFamily: fonts.bodySemibold, fontSize: 12.5 },
});
