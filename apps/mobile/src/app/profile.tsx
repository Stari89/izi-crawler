import { Link, Stack } from 'expo-router';
import { Code, Globe, LogOut, Mail, Smartphone, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CardRows } from '@/components/CardRows';
import { ActionRow } from '@/components/SettingsRows';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Pill } from '@/components/ui/pill';
import { Sunset } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { resetToWelcome } from '@/navigation/go-home';
import { me } from '@/sample';
import { colors, fonts } from '@/theme/tokens';

import type { LucideIcon } from 'lucide-react-native';

function MethodRow({
  icon,
  title,
  linkLabel,
}: {
  icon: LucideIcon;
  title: string;
  linkLabel?: string;
}) {
  const row = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}>
      <GradientIcon icon={icon} size={18} />
      <Text style={{ flex: 1, minWidth: 0, fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>
        {title}
      </Text>
      {linkLabel ? (
        <GradientText accessible={false} style={{ fontFamily: fonts.bodySemibold, fontSize: 13.5 }}>
          Link
        </GradientText>
      ) : (
        <Pill label="Linked" />
      )}
    </View>
  );
  if (!linkLabel) return row;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={linkLabel} onPress={() => {}}>
      {row}
    </Pressable>
  );
}

export default function ProfileScreen() {
  const [name, setName] = useState(me.name);
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{ padding: 18, paddingBottom: 18 + insets.bottom, gap: 10 }}
    >
      <Stack.Screen options={{ title: 'Profile' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
        <Sunset style={{ width: 68, height: 68, borderRadius: 34, padding: 2 }}>
          <View
            style={{
              flex: 1,
              borderRadius: 32,
              backgroundColor: colors.cardRaised,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: fonts.display, fontSize: 24 }}>
              {me.name.charAt(0).toUpperCase()}
            </Text>
          </View>
        </Sunset>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.display, fontSize: 20 }}>
            {me.name}
          </Text>
          <Text variant="muted" numberOfLines={1} style={{ fontSize: 13.5 }}>
            {me.email}
          </Text>
        </View>
      </View>
      <TextField label="Name" value={name} onChangeText={setName} />
      <Text variant="muted" style={{ fontSize: 12.5 }}>
        The name your crew sees.
      </Text>
      <Text variant="label" style={{ marginTop: 6 }}>
        Sign-in methods
      </Text>
      <CardRows>
        <MethodRow icon={Mail} title="Email" />
        <MethodRow icon={Globe} title="Google" linkLabel="Link Google" />
        <MethodRow icon={Smartphone} title="Apple" linkLabel="Link Apple" />
      </CardRows>
      <Text variant="label" style={{ marginTop: 6 }}>
        Account
      </Text>
      <CardRows>
        <ActionRow
          plain
          title="Sign out"
          icon={<LogOut size={18} color={colors.mutedForeground} />}
          onPress={resetToWelcome}
        />
        <ActionRow
          plain
          title="Delete account"
          icon={<Trash2 size={18} color={colors.mutedForeground} />}
          onPress={() => {}}
        />
      </CardRows>
      <Link href="/dev" asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Dev"
          style={{
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 12,
          }}
        >
          <GradientIcon icon={Code} size={16} />
          <GradientText accessible={false} style={{ fontFamily: fonts.body, fontSize: 13.5 }}>
            Dev
          </GradientText>
        </Pressable>
      </Link>
    </ScrollView>
  );
}
