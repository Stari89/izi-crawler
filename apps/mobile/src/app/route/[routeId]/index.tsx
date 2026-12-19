import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Footprints, GripVertical, Plus, Share, Trash2 } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { ActionRow } from '@/components/SettingsRows';
import { findRoute } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { colors, fonts } from '@/theme/tokens';

// The editable variant. Reordering and removing do nothing: the skeleton keeps no state.
export default function RouteScreen() {
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const route = findRoute(routeId);
  if (!route) return <NotFound what="Route" />;
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: route.name }} />
      <TextField label="Name" defaultValue={route.name} accessibilityLabel="Route name" />
      <MapPlaceholder label="Map of the route" height={140} routePins={route.stops.length} />
      <Text variant="label">{`Stops · ${route.stops.length}`}</Text>
      {route.stops.length > 0 ? (
        <CardRows>
          {route.stops.map((stop, index) => (
            <View
              key={stop.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingVertical: 10,
              }}
            >
              {/* Dragging comes with the feature; the grip does nothing yet. */}
              <View
                accessible
                accessibilityRole="button"
                accessibilityLabel={`Reorder ${stop.name}`}
                accessibilityState={{ disabled: true }}
              >
                <GripVertical size={18} color={colors.mutedForeground} />
              </View>
              <View
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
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
                    fontSize: 11.5,
                    color: colors.mutedForeground,
                  }}
                >
                  {index + 1}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodyMedium, fontSize: 14.5 }}
              >
                {stop.name}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${stop.name}`}
                hitSlop={6}
                onPress={() => {}}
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
                <Trash2 size={18} color={colors.mutedForeground} />
              </Pressable>
            </View>
          ))}
        </CardRows>
      ) : null}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Add a stop"
        onPress={() => router.push({ pathname: '/pick-place', params: { routeId: route.id } })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}
      >
        <GradientIcon icon={Plus} size={16} />
        <GradientText accessible={false} style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>
          Add a stop
        </GradientText>
      </Pressable>
      <CardRows>
        <ActionRow
          title="Share"
          icon={<GradientIcon icon={Share} size={18} />}
          onPress={() =>
            router.push({ pathname: '/route/[routeId]/share', params: { routeId: route.id } })
          }
        />
        <ActionRow
          plain
          title="Delete"
          icon={<Trash2 size={18} color={colors.mutedForeground} />}
          onPress={() => {}}
        />
      </CardRows>
      <View style={{ flex: 1 }} />
      <Button
        label="Use for a crawl"
        icon={Footprints}
        onPress={() => router.push({ pathname: '/crawl/plan', params: { routeId: route.id } })}
      />
    </FormScreen>
  );
}
