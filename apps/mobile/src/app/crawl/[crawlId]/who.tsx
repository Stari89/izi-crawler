import { router, Stack, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CrawlIntroCard } from '@/components/CrawlIntroCard';
import { NotFound } from '@/components/NotFound';
import { Button } from '@/components/ui/button';
import { LinkLine } from '@/components/ui/link-line';
import { Text } from '@/components/ui/text';
import { TextField } from '@/components/ui/text-field';
import { findCrawl } from '@/sample';
import { colors } from '@/theme/tokens';

// The guest form. The search param signedIn=1 stands in for the session until sign-in is built:
// a signed-in user sees only a "Join" button.
export default function WhoScreen() {
  const { crawlId, signedIn } = useLocalSearchParams<{ crawlId: string; signedIn?: string }>();
  const insets = useSafeAreaInsets();
  const crawl = findCrawl(crawlId);
  if (!crawl) return <NotFound what="Crawl" />;
  const isSignedIn = signedIn === '1';
  const toLocation = () =>
    router.push({ pathname: '/crawl/[crawlId]/location', params: { crawlId: crawl.id } });
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen options={{ title: isSignedIn ? 'Join the crawl' : 'Who are you?' }} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 22 + insets.bottom,
          gap: 12,
        }}
      >
        {isSignedIn ? (
          <>
            <CrawlIntroCard crawl={crawl}>
              <Button label="Join" onPress={toLocation} />
            </CrawlIntroCard>
            <Text variant="muted" style={{ textAlign: 'center' }}>
              You'll join as Damjan.
            </Text>
          </>
        ) : (
          <>
            <CrawlIntroCard crawl={crawl} />
            <TextField label="Your name" placeholder="Name the crew will see" />
            <Button label="Join as guest" onPress={toLocation} />
            <LinkLine
              prefix="Have an account?"
              label="Sign in instead"
              onPress={() => router.push('/sign-in')}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
