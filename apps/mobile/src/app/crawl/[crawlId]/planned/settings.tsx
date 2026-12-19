import { Stack, useLocalSearchParams } from 'expo-router';
import { Calendar, Route, Trash2 } from 'lucide-react-native';
import { View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { ObserverPermissions } from '@/components/ObserverPermissions';
import { ActionRow } from '@/components/SettingsRows';
import { findCrawl } from '@/sample';
import { Card } from '@/components/ui/card';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { colors, fonts } from '@/theme/tokens';

export default function PlannedSettingsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  const stops = crawl.stops.length === 1 ? '1 stop' : `${crawl.stops.length} stops`;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <TextField label="Name" defaultValue={crawl.name} />
      <TextField
        label="Date"
        defaultValue={crawl.when}
        leading={<Calendar size={18} color={colors.mutedForeground} />}
      />
      <Text variant="label" style={{ marginTop: 6 }}>
        Route
      </Text>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <GradientIcon icon={Route} size={18} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              {crawl.routeFrom ? `From "${crawl.routeFrom}"` : 'No route'}
            </Text>
            <Text variant="muted" style={{ fontSize: 12.5 }}>
              {stops}
            </Text>
          </View>
        </View>
      </Card>
      <ObserverPermissions kinds={crawl.observerKinds} />
      <Text variant="label" style={{ marginTop: 6 }}>
        The crawl
      </Text>
      <CardRows>
        <ActionRow
          title="Save as a route"
          icon={<GradientIcon icon={Route} size={18} />}
          onPress={() => {}}
        />
        <ActionRow
          plain
          title="Delete"
          icon={<Trash2 size={18} color={colors.mutedForeground} />}
          onPress={() => {}}
        />
      </CardRows>
    </FormScreen>
  );
}
