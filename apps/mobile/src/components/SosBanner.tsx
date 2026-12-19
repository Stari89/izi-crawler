import { router, usePathname } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { SosFill } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { findCrawl, useSampleSos } from '@/sample';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

type ViewProps = { sender: string; distanceLine: string; onPress?: () => void };

// The look of the banner: a red bar with the sender and the distance.
export function SosBannerView({ sender, distanceLine, onPress }: ViewProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${sender} needs help`}
      onPress={onPress}
      disabled={!onPress}
    >
      <SosFill
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 16,
          paddingVertical: 10,
        }}
      >
        <View
          style={{
            width: 14,
            height: 14,
            borderRadius: 7,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: withAlpha(colors.white, 0.25),
          }}
        >
          <View style={{ width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.white }} />
        </View>
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            fontFamily: fonts.bodyBold,
            fontSize: 13.5,
            color: colors.white,
          }}
        >
          {`${sender} needs help`}
          <Text style={{ fontFamily: fonts.body, fontSize: 13.5, color: colors.white }}>
            {` · ${distanceLine}`}
          </Text>
        </Text>
        <ChevronRight size={18} color={colors.white} />
      </SosFill>
    </Pressable>
  );
}

function ActiveBanner({ crawlId }: { crawlId: string }) {
  const pathname = usePathname();
  const sos = findCrawl(crawlId)?.sos;
  if (!sos || pathname.endsWith('/sos/respond') || pathname.startsWith('/observe')) return null;
  return (
    <SosBannerView
      sender={sos.sender}
      distanceLine={sos.distanceLine}
      onPress={() => router.push({ pathname: '/crawl/[crawlId]/sos/respond', params: { crawlId } })}
    />
  );
}

// Shown under every header while someone else's SOS is open.
export function SosBanner() {
  const state = useSampleSos();
  if (state.kind !== 'theirs') return null;
  return <ActiveBanner crawlId={state.crawlId} />;
}
