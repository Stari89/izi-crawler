import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Pill, SosPill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import type { Crawl } from '@/sample';
import { colors } from '@/theme/tokens';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

function Name({ children }: { children: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text variant="title" numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

// Member: back to Crawls, the name and the SOS pill. Observer: the name and "observing".
export function CrawlTitleRow({ crawl, mode }: Props) {
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 20,
          paddingTop: 6,
          paddingBottom: 12,
        }}
      >
        {mode === 'member' ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={() => router.dismissTo('/crawls')}
              style={{
                width: 36,
                height: 36,
                marginLeft: -8,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ChevronLeft size={24} color={colors.foreground} />
            </Pressable>
            <Name>{crawl.name}</Name>
            <View style={{ flexShrink: 0 }}>
              <SosPill
                onPress={() =>
                  router.push({ pathname: '/crawl/[crawlId]/sos', params: { crawlId: crawl.id } })
                }
              />
            </View>
          </>
        ) : (
          <>
            <Name>{crawl.name}</Name>
            <Pill label="observing" />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}
