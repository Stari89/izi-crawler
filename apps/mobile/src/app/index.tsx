import { Link, router, Stack } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/divider';
import { LinkLine } from '@/components/ui/link-line';
import { Text } from '@/components/ui/text';
import { WelcomeGlow } from '@/components/WelcomeGlow';
import { resetToHome } from '@/navigation/go-home';
import { colors, fonts } from '@/theme/tokens';

export default function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack.Screen options={{ headerShown: false }} />
      <WelcomeGlow />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'flex-end',
          paddingHorizontal: 18,
          paddingTop: insets.top + 40,
          paddingBottom: 22 + insets.bottom,
          gap: 12,
        }}
      >
        <View style={{ marginBottom: 6 }}>
          <Text
            style={{
              fontFamily: fonts.display,
              fontSize: 38,
              lineHeight: 42,
              color: colors.foreground,
            }}
          >
            {'Izi\nCrawler'}
          </Text>
          <Text
            style={{
              fontFamily: fonts.body,
              fontSize: 15,
              color: colors.mutedForeground,
              marginTop: 8,
            }}
          >
            One night, many bars, nobody lost.
          </Text>
        </View>
        <Button label="Join a crawl" onPress={() => router.push('/join')} />
        <Button label="Sign in" variant="outline" onPress={() => router.push('/sign-in')} />
        <View>
          <LinkLine
            prefix="New here?"
            label="Create an account"
            onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'create' } })}
          />
          <View style={{ marginVertical: 4 }}>
            <Divider label="or" />
          </View>
          <LinkLine muted label="Continue without an account" onPress={resetToHome} />
        </View>
      </ScrollView>
      <Link href="/dev" style={{ position: 'absolute', top: insets.top + 8, right: 18 }}>
        <Text variant="label">Dev</Text>
      </Link>
    </View>
  );
}
