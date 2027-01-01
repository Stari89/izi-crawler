import { router } from 'expo-router';
import { CalendarClock, KeyRound, Play } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SheetRow } from '@/components/ui/sheet-row';
import { Text } from '@/components/ui/text';
import { activeCrawl, useCrawls } from '@/data/crawls';
import { useDatabase } from '@/data/DatabaseProvider';
import { useMyJoinRequest } from '@/data/join-requests';
import { useMe } from '@/data/me';
import { goBack } from '@/navigation/go-back';
import { startCrawlFlow } from '@/navigation/start-crawl';
import { withAlpha } from '@/theme/color';
import { isWeb } from '@/theme/platform';
import { colors } from '@/theme/tokens';

// Each choice replaces the sheet.
export default function NewScreen() {
  const insets = useSafeAreaInsets();
  const database = useDatabase();
  const me = useMe();
  const crawls = useCrawls();
  // A person is in one crawl at a time: while in one, neither starting nor joining is offered.
  const isInCrawl = crawls !== undefined && activeCrawl(crawls) !== null;
  // One request at a time too: while one waits, the person cancels it first (on Crawls).
  const request = useMyJoinRequest();
  const isWaiting = !isInCrawl && request?.status === 'waiting';
  const isOff = isInCrawl || isWaiting;
  const why = isInCrawl ? 'You are in a crawl' : isWaiting ? 'You asked to join a crawl' : null;
  const [isStarting, setIsStarting] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const onStart = async () => {
    // Until the name and the crawls are read, nothing says what "Start a crawl" leads to.
    if (me === undefined || crawls === undefined || request === undefined || isStarting) return;
    setIsStarting(true);
    setSaid(null);
    try {
      await startCrawlFlow(database, Boolean(me?.name), 'replace');
    } catch (error) {
      setIsStarting(false);
      setSaid(
        `Could not start the crawl: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  // iOS's fitToContents sheet already pads for the home indicator.
  const sheet = (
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
        subtitle={why ?? 'Right now, one tap'}
        disabled={isOff}
        onPress={() => void onStart()}
      />
      {said !== null && <Text variant="muted">{said}</Text>}
      <SheetRow
        icon={CalendarClock}
        title="Plan a crawl"
        subtitle="Pick a date and a route"
        onPress={() => router.replace('/crawl/plan')}
      />
      <SheetRow
        icon={KeyRound}
        title="Join a crawl"
        subtitle={why ?? 'Type the code from an invite'}
        disabled={isOff}
        onPress={() => router.replace('/join')}
      />
    </View>
  );
  return isWeb ? <WebSheet>{sheet}</WebSheet> : sheet;
}

// The browser has no system sheet: this draws the phone's dimmed backdrop over the screen beneath,
// and the sheet at the bottom with rounded top corners. A tap on the backdrop or Escape closes it,
// and so does the browser's back, if the sheet was opened from Crawls in the app (after a direct
// load, back leaves the page).
function WebSheet({ children }: { children: ReactNode }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') goBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <View style={{ flex: 1, justifyContent: 'flex-end' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        onPress={() => goBack()}
        // As dark as Android's dim over the screen beneath (measured on the emulator).
        style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.background, 0.3) }]}
      />
      <View style={{ borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' }}>
        {children}
      </View>
    </View>
  );
}
