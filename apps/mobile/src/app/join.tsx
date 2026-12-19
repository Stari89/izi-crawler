import { router, Stack } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScannerFrame } from '@/components/ScannerFrame';
import { Button } from '@/components/ui/button';
import { Divider } from '@/components/ui/divider';
import { TextField } from '@/components/ui/text-field';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';
import { colors } from '@/theme/tokens';

export default function JoinScreen() {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.background }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen options={{ title: 'Join a crawl' }} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 22 + insets.bottom,
          gap: 12,
        }}
      >
        <ScannerFrame />
        <Divider label="or type the code" />
        <TextField variant="code" defaultValue={crawl.joinCode} accessibilityLabel="Join code" />
        <Button
          label="Join"
          onPress={() =>
            router.push({ pathname: '/crawl/[crawlId]/who', params: { crawlId: crawl.id } })
          }
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
