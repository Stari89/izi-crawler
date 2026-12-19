import { router } from 'expo-router';
import { CalendarClock, Play, QrCode } from 'lucide-react-native';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SheetRow } from '@/components/ui/sheet-row';
import { ACTIVE_CRAWL_ID } from '@/sample';
import { withAlpha } from '@/theme/color';
import { colors } from '@/theme/tokens';

// Each choice replaces the sheet.
export default function NewScreen() {
  const insets = useSafeAreaInsets();
  // iOS's fitToContents sheet already pads for the home indicator.
  return (
    <View
      className="bg-card"
      style={{
        gap: 10,
        paddingHorizontal: 18,
        paddingTop: 10,
        paddingBottom: Platform.OS === 'ios' ? 12 : 28 + insets.bottom,
      }}
    >
      <View
        testID="sheet-handle"
        style={{
          width: 38,
          height: 4,
          borderRadius: 2,
          alignSelf: 'center',
          backgroundColor: withAlpha(colors.white, 0.22),
          marginBottom: 6,
        }}
      />
      <SheetRow
        primary
        icon={Play}
        title="Start a crawl"
        subtitle="Right now, one tap"
        onPress={() =>
          router.replace({
            pathname: '/crawl/[crawlId]/location',
            params: { crawlId: ACTIVE_CRAWL_ID },
          })
        }
      />
      <SheetRow
        icon={CalendarClock}
        title="Plan a crawl"
        subtitle="Pick a date and a route"
        onPress={() => router.replace('/crawl/plan')}
      />
      <SheetRow
        icon={QrCode}
        title="Join a crawl"
        subtitle="Scan a QR code or type a code"
        onPress={() => router.replace('/join')}
      />
    </View>
  );
}
