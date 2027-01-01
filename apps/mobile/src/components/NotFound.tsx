import { Link, type Href } from 'expo-router';
import { Compass } from 'lucide-react-native';
import type * as React from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// backHref is where the link goes (it leaves nothing behind); null shows no link (the observer has nowhere to go back to).
// children go between the lines and the link: one more thing the person can do here.
export function NotFound({
  what,
  backHref = '/crawls',
  children,
}: {
  what: string;
  backHref?: Href | null;
  children?: React.ReactNode;
}) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 28,
        gap: 12,
      }}
    >
      <View
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Compass size={30} color={colors.mutedForeground} />
      </View>
      <Text
        accessibilityRole="header"
        style={{ fontFamily: fonts.display, fontSize: 19, textAlign: 'center' }}
      >
        {what} not found
      </Text>
      <Text variant="muted" style={{ textAlign: 'center' }}>
        It may have ended, or the link is wrong.
      </Text>
      {children}
      {backHref !== null && (
        <Link href={backHref} dismissTo asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Back to Crawls"
            style={{
              marginTop: 8,
              minHeight: 48,
              paddingHorizontal: 20,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 16 }}>Back to Crawls</Text>
          </Pressable>
        </Link>
      )}
    </View>
  );
}
