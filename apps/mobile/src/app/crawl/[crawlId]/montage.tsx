import { router, Stack, useLocalSearchParams } from 'expo-router';
import { RotateCcw, Route, Share, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NotFound } from '@/components/NotFound';
import { WelcomeGlow } from '@/components/WelcomeGlow';
import { findCrawl } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

export default function MontageScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  const [index, setIndex] = useState(0);
  if (!crawl || crawl.montage.length === 0) return <NotFound what="Montage" />;
  const last = crawl.montage.length - 1;
  const card = crawl.montage[index]!;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <WelcomeGlow />
      {/* The two halves sit under the content: tap right for the next card, left for the one before. */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          flexDirection: 'row',
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous card"
          onPress={() => setIndex((value) => Math.max(0, value - 1))}
          style={{ flex: 1 }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next card"
          onPress={() => setIndex((value) => Math.min(last, value + 1))}
          style={{ flex: 1 }}
        />
      </View>
      <SafeAreaView style={{ flex: 1 }} pointerEvents="box-none">
        <View style={{ flex: 1, padding: 16, gap: 12 }} pointerEvents="box-none">
          <View style={{ flexDirection: 'row', gap: 4 }} pointerEvents="none">
            {crawl.montage.map((item, position) => (
              <View
                key={item.id}
                style={{
                  flex: 1,
                  height: 3,
                  borderRadius: 3,
                  backgroundColor: position <= index ? colors.white : withAlpha(colors.white, 0.18),
                }}
              />
            ))}
          </View>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}
            pointerEvents="box-none"
          >
            <View style={{ flex: 1, minWidth: 0 }} pointerEvents="none">
              <Text variant="label" numberOfLines={1}>
                {crawl.name}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              onPress={() =>
                router.dismissTo({
                  pathname: '/crawl/[crawlId]/past',
                  params: { crawlId: crawl.id },
                })
              }
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: withAlpha(colors.background, 0.4),
              }}
            >
              <X size={18} color={colors.white} />
            </Pressable>
          </View>
          <View
            style={{ flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 24 }}
            pointerEvents="none"
          >
            <Text variant="label">{`${index + 1} of ${crawl.montage.length}`}</Text>
            <GradientText style={{ fontFamily: fonts.display, fontSize: 30, lineHeight: 36 }}>
              {card.title}
            </GradientText>
            <Text style={{ fontFamily: fonts.body, fontSize: 16, color: colors.foreground }}>
              {card.body}
            </Text>
            {index < last && (
              <Text style={{ fontSize: 12.5, color: colors.mutedForeground }}>
                Tap for the next card
              </Text>
            )}
          </View>
          {index === last && (
            <View style={{ gap: 10 }} pointerEvents="box-none">
              <Button label="Share the montage" icon={Share} onPress={() => {}} />
              <View style={{ flexDirection: 'row', gap: 10 }} pointerEvents="box-none">
                <View style={{ flex: 1 }}>
                  <Button
                    variant="outline"
                    label="Watch again"
                    icon={RotateCcw}
                    onPress={() => setIndex(0)}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    variant="outline"
                    label="Save the route"
                    icon={Route}
                    onPress={() => {}}
                  />
                </View>
              </View>
            </View>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
}
