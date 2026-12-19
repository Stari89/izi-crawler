import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Footprints, Settings, UserPlus } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { GradientCard } from '@/components/ui/card';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

const MAX_AVATARS = 4;

export default function PlannedCrawlScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  const count = crawl.members.length;
  return (
    <FormScreen pinBottom>
      <Stack.Screen
        options={{
          title: crawl.name,
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Settings"
              onPress={() =>
                router.push({
                  pathname: '/crawl/[crawlId]/planned/settings',
                  params: { crawlId: crawl.id },
                })
              }
              style={{
                width: 34,
                height: 34,
                borderRadius: 11,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.cardRaised,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Settings size={18} color={colors.foreground} />
            </Pressable>
          ),
        }}
      />
      <GradientCard>
        <View style={{ gap: 10 }}>
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            Planned
          </Text>
          <Text style={{ fontFamily: fonts.display, fontSize: 19 }}>{crawl.when}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flexDirection: 'row' }}>
              {crawl.members.slice(0, MAX_AVATARS).map((person, i) => (
                <View key={person.id} style={{ marginLeft: i === 0 ? 0 : -8 }}>
                  <Avatar name={person.name} size="sm" />
                </View>
              ))}
            </View>
            <Text
              numberOfLines={1}
              style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodyMedium, fontSize: 14 }}
            >
              {count === 1 ? '1 member' : `${count} members`}
            </Text>
            <Button
              variant="outline"
              size="sm"
              icon={UserPlus}
              label="Invite"
              onPress={() =>
                router.push({ pathname: '/crawl/[crawlId]/invite', params: { crawlId: crawl.id } })
              }
            />
          </View>
        </View>
      </GradientCard>
      <Text variant="muted" style={{ fontSize: 12.5 }}>
        {crawl.nextLine}
      </Text>
      <MapPlaceholder label="Map of the route" height={140} routePins={crawl.stops.length} />
      <Text variant="label">{crawl.routeFrom ? `Route · from "${crawl.routeFrom}"` : 'Route'}</Text>
      {crawl.stops.length > 0 && (
        <View>
          {crawl.stops.map((stop, index) => (
            <View key={stop.id} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ width: 28, alignItems: 'center' }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.cardRaised,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: fonts.bodyBold,
                      fontSize: 12,
                      color: colors.mutedForeground,
                    }}
                  >
                    {String(index + 1)}
                  </Text>
                </View>
                {index < crawl.stops.length - 1 && (
                  <View
                    style={{
                      width: 2,
                      flex: 1,
                      minHeight: 10,
                      backgroundColor: withAlpha(colors.white, 0.18),
                    }}
                  />
                )}
              </View>
              <View style={{ flex: 1, minWidth: 0, paddingTop: 4, paddingBottom: 16 }}>
                <Text numberOfLines={1} style={{ fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>
                  {stop.name}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={{ flex: 1 }} />
      <Button
        label="Start the crawl"
        icon={Footprints}
        onPress={() =>
          router.push({
            pathname: '/crawl/[crawlId]/location',
            params: { crawlId: ACTIVE_CRAWL_ID },
          })
        }
      />
    </FormScreen>
  );
}
