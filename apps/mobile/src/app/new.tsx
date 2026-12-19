import { router } from 'expo-router';
import { CalendarClock, Play, QrCode } from 'lucide-react-native';
import { View } from 'react-native';

import { SheetRow } from '@/components/ui/sheet-row';
import { ACTIVE_CRAWL_ID } from '@/sample';

// Each choice replaces the sheet.
export default function NewScreen() {
  return (
    <View
      className="bg-card"
      style={{ gap: 10, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 28 }}
    >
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
