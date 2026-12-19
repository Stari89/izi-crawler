import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Calendar, Clock, Plus, Route as RouteIcon, X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { ActionRow } from '@/components/SettingsRows';
import { findRoute, PLANNED_CRAWL_ID } from '@/sample';
import { Button } from '@/components/ui/button';
import { GradientCard } from '@/components/ui/card';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { colors, fonts } from '@/theme/tokens';

const fieldLabel = { fontFamily: fonts.bodySemibold, fontSize: 12.5, color: colors.mutedForeground };

export default function PlanScreen() {
  const { routeId } = useLocalSearchParams<{ routeId?: string }>();
  const route = findRoute(routeId);
  return (
    <FormScreen pinBottom>
      <Stack.Screen options={{ title: 'Plan a crawl' }} />
      <TextField label="Name" placeholder="Name" />
      <View style={{ gap: 6 }}>
        <Text style={fieldLabel}>When</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <TextField
              placeholder="Date"
              accessibilityLabel="Date"
              leading={<Calendar size={18} color={colors.mutedForeground} />}
            />
          </View>
          <View style={{ flex: 1 }}>
            <TextField
              placeholder="Time"
              accessibilityLabel="Time"
              leading={<Clock size={18} color={colors.mutedForeground} />}
            />
          </View>
        </View>
      </View>
      <Text variant="label" style={{ marginTop: 6 }}>
        Route
      </Text>
      {route ? (
        <GradientCard>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <GradientIcon icon={RouteIcon} size={18} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
                {route.name}
              </Text>
              <Text variant="muted" style={{ fontSize: 12.5 }}>
                {route.stops.length === 1 ? '1 stop' : `${route.stops.length} stops`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Remove route"
              hitSlop={6}
              onPress={() => router.setParams({ routeId: '' })}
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
              <X size={18} color={colors.mutedForeground} />
            </Pressable>
          </View>
        </GradientCard>
      ) : (
        <>
          <CardRows>
            <ActionRow
              title="Choose a saved route"
              icon={<GradientIcon icon={RouteIcon} size={18} />}
              onPress={() => router.push('/crawl/plan/choose-route')}
            />
            <ActionRow
              title="Build one here"
              icon={<GradientIcon icon={Plus} size={18} />}
              onPress={() => router.push('/pick-place')}
            />
          </CardRows>
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            No route yet. A crawl can go without one.
          </Text>
        </>
      )}
      <View style={{ flex: 1 }} />
      <Button
        label="Save"
        onPress={() =>
          router.replace({
            pathname: '/crawl/[crawlId]/planned',
            params: { crawlId: PLANNED_CRAWL_ID },
          })
        }
      />
    </FormScreen>
  );
}
