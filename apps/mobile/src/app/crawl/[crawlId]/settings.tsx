import { router, Stack, useLocalSearchParams } from 'expo-router';
import { ChevronRight, Flag, LogOut, Route } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { FormScreen } from '@/components/FormScreen';
import { NotFound } from '@/components/NotFound';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { resetToHome } from '@/navigation/go-home';
import { findCrawl } from '@/sample';
import { colors, fonts } from '@/theme/tokens';

function ToggleRow({ label, note, on }: { label: string; note?: string; on: boolean }) {
  const [value, setValue] = useState(on);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>{label}</Text>
        {note ? (
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            {note}
          </Text>
        ) : null}
      </View>
      <Switch accessibilityLabel={label} accessibilityHint={note} value={value} onValueChange={setValue} />
    </View>
  );
}

function ActionRow({
  title,
  icon,
  onPress,
}: {
  title: string;
  icon: React.ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
    >
      {icon}
      <Text style={{ flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>{title}</Text>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const { crawlId } = useLocalSearchParams<{ crawlId: string }>();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Crawl settings' }} />
      <TextField label="Name" defaultValue={crawl.name} />
      <Text variant="label" style={{ marginTop: 6 }}>
        Observers can see
      </Text>
      <CardRows>
        {crawl.observerKinds.map((kind) => (
          <ToggleRow key={kind.label} label={kind.label} on={kind.on} />
        ))}
      </CardRows>
      <Text variant="label" style={{ marginTop: 6 }}>
        Observers can do
      </Text>
      <CardRows>
        <ToggleRow label="Write in the chat" note={'Needs "Chat" above'} on={false} />
      </CardRows>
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="End the crawl"
          onPress={() => {
            // The crawl is over: leave Crawls behind the montage and nothing of the crawl.
            resetToHome();
            router.push({ pathname: '/crawl/[crawlId]/montage', params: { crawlId: crawl.id } });
          }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
        >
          <Flag size={18} color={colors.pink} />
          <Text
            style={{ flex: 1, fontFamily: fonts.bodySemibold, fontSize: 14.5, color: colors.pink }}
          >
            End the crawl
          </Text>
        </Pressable>
      </CardRows>
    </FormScreen>
  );
}
