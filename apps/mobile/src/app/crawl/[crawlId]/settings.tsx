import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Flag, LogOut, Route } from 'lucide-react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { ObserverPermissions } from '@/components/ObserverPermissions';
import { RealCrawlSettings } from '@/components/real-crawl/RealCrawlSettings';
import { ActionRow, ToggleRow } from '@/components/SettingsRows';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { resetToHome } from '@/navigation/go-home';
import { findCrawl } from '@/sample';
import { colors } from '@/theme/tokens';

export default function SettingsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  // Any ID that is not a sample's is a crawl from the device's database (see the tabs layout).
  if (!crawl) return <RealCrawlSettings crawlId={crawlId} />;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <TextField label="Name" defaultValue={crawl.name} />
      <ObserverPermissions kinds={crawl.observerKinds} />
      <Text variant="label" style={{ marginTop: 6 }}>
        Me
      </Text>
      <CardRows>
        <ToggleRow label="Mute notifications" on={false} />
      </CardRows>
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
          title="Leave the crawl"
          icon={<GradientIcon icon={LogOut} size={18} />}
          onPress={() => router.dismissTo('/crawls')}
        />
        <ActionRow
          plain
          title="End the crawl"
          icon={<Flag size={18} color={colors.mutedForeground} />}
          onPress={() => {
            // The crawl is over: leave Crawls behind the montage and nothing of the crawl.
            resetToHome();
            router.push({ pathname: '/crawl/[crawlId]/montage', params: { crawlId: crawl.id } });
          }}
        />
      </CardRows>
    </FormScreen>
  );
}
