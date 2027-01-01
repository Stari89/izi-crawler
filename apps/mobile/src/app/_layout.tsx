import '../../global.css';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono';
import { Unbounded_500Medium, Unbounded_700Bold } from '@expo-google-fonts/unbounded';
import { useFonts } from 'expo-font';
import { DefaultTheme, type ErrorBoundaryProps, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { AppWindow, Hourglass } from 'lucide-react-native';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/AppHeader';
import { AppProblem } from '@/components/AppProblem';
import { SosLock } from '@/components/SosLock';
import { headerRightNode } from '@/components/header-right';
import type { AppDataState } from '@/data/app/app-data';
import { AppDataProvider, useAppData, useAppDataState } from '@/data/app/AppDataProvider';
import { withoutCoveredSheets } from '@/navigation/covered-sheets';
import { goBack } from '@/navigation/go-back';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

// The plus sheet and a member's sheet. On the phone the system draws them.
// A route that uses these, or is a modal, is also listed in SHEET_ROUTES
// (navigation/covered-sheets.ts).
const sheetOptions = {
  presentation: 'formSheet',
  sheetAllowedDetents: 'fitToContents',
  sheetGrabberVisible: false,
  sheetCornerRadius: 24,
  contentStyle: { backgroundColor: colors.card },
  headerShown: false,
} as const;

// The browser has no sheet: the screen beneath stays visible under a transparent modal, and
// the route draws the backdrop and the sheet itself (components/Sheet.tsx).
const webSheetOptions = {
  presentation: 'transparentModal',
  contentStyle: { backgroundColor: 'transparent' },
  headerShown: false,
} as const;

// Under every screen the navigator paints the theme's background, light grey by default. The
// browser, at a fractional pixel ratio, lets it show through as a light line where a header meets
// the screen, so on the web it is our background colour.
const webTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: colors.background },
};

// A screen that threw while rendering, a failed query of its data included.
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <AppProblem title="Something went wrong" detail={error.message} onRetry={() => void retry()} />
  );
}

// The app's data did not open. In a browser one reason is left after the tabs' rule below: a tab
// that had the data and could not let go of its files (or a browser with no locks).
function DataProblem({ message }: { message: string }) {
  const appData = useAppData();
  return (
    <AppProblem
      title="Izi Crawler could not open its data"
      hint={isWeb ? 'It may be open in another tab. Close that tab and try again.' : undefined}
      detail={message}
      onRetry={appData.retry}
    />
  );
}

// The web only: one browser tab has the app's data at a time, and the newest tab wins. This is
// what the tab that lost shows, in place of every screen.
function OtherTab() {
  const appData = useAppData();
  return (
    <AppProblem
      icon={AppWindow}
      title="Izi Crawler is open in another tab"
      hint="It works in one tab at a time. Nothing you did here is lost."
      retryLabel="Use it here"
      onRetry={appData.useHere}
      isMainAction
    />
  );
}

// The web only: this tab took the data, and the tab that had it has not let go of it yet.
function WaitingForTab() {
  return (
    <AppProblem
      icon={Hourglass}
      title="Waiting for another tab"
      hint="Izi Crawler is open in another tab, which is still busy. If this stays, close that tab."
    />
  );
}

// What stands in place of the screens while no database is open for them, if anything does.
function dataMessage(data: AppDataState) {
  if (data.kind === 'failed') return <DataProblem message={data.message} />;
  if (data.kind === 'elsewhere') return <OtherTab />;
  if (data.kind === 'opening' && data.waitsForTab) return <WaitingForTab />;
  return null;
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [fonts.display]: Unbounded_700Bold,
    [fonts.displayMedium]: Unbounded_500Medium,
    [fonts.body]: Inter_400Regular,
    [fonts.bodyMedium]: Inter_500Medium,
    [fonts.bodySemibold]: Inter_600SemiBold,
    [fonts.bodyBold]: Inter_700Bold,
    [fonts.label]: JetBrainsMono_500Medium,
  });
  // The database opens while the fonts load.
  return (
    <AppDataProvider>
      <App fontsDone={fontsLoaded || fontError !== null} />
    </AppDataProvider>
  );
}

function App({ fontsDone }: { fontsDone: boolean }) {
  const data = useAppDataState();
  // Nothing is drawn, and the splash stays, until the fonts are there and the first opening of
  // the database has ended, well or not: every screen reads the database.
  const isWaiting =
    !fontsDone || (data.kind === 'opening' && data.isFirst && data.waitsForTab !== true);

  useEffect(() => {
    if (!isWaiting) SplashScreen.hideAsync().catch(() => {});
  }, [isWaiting]);

  if (isWaiting) return null;
  // No database has been open yet, so there are no screens to keep beneath the message.
  if (data.kind !== 'open' && data.isFirst) {
    return (
      <>
        <StatusBar style="light" />
        {dataMessage(data)}
      </>
    );
  }
  // The tab that lost the data keeps its screens, so "Use it here" comes back to where it was,
  // but nothing of them may be reached: not by the keyboard and not by a screen reader.
  const isStackHidden = isWeb && data.kind === 'elsewhere';

  const stack = (
    <Stack
      screenOptions={{
        title: 'Izi Crawler',
        header: ({ options, navigation, back }) => (
          <AppHeader
            title={options.title ?? ''}
            // In the browser a pushed screen can be loaded or reloaded with nothing beneath it.
            // It still shows back, as the phone always has a way out, and back then goes to Crawls.
            canGoBack={(Boolean(back) || isWeb) && options.headerBackVisible !== false}
            onBack={isWeb ? () => goBack() : navigation.goBack}
            right={headerRightNode(options)}
          />
        ),
        contentStyle: { backgroundColor: colors.background },
      }}
      // The phones only: a sheet or a modal that got a screen on top of it (a link opened while
      // it was open) leaves the stack. In the browser a sheet is a page of its own in the history.
      screenListeners={
        isWeb
          ? undefined
          : ({ navigation }) => ({
              state: ({ data }) => {
                const next = withoutCoveredSheets(data.state);
                if (next !== null) navigation.dispatch({ type: 'RESET', payload: next });
              },
            })
      }
    >
      <Stack.Screen name="(home)" options={{ headerShown: false }} />
      <Stack.Screen name="crawl/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="observe/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="new"
        options={isWeb ? webSheetOptions : sheetOptions}
        // unstable_requiredScreensBelow is an unstable Expo Router setting. If a release renames
        // or drops it, a directly loaded /new, member's sheet or /crawl/plan/choose-route on the web has nothing
        // beneath again: no Crawls behind the sheet, and closing either does nothing.
        unstable_requiredScreensBelow={
          isWeb ? [{ name: '(home)', params: { screen: 'crawls' } }] : undefined
        }
      />
      <Stack.Screen
        name="crawl/[crawlId]/member/[personId]"
        options={isWeb ? webSheetOptions : sheetOptions}
        // Loaded directly in the browser, the sheet gets its crawl's tabs beneath (the crawl's ID
        // is taken from the sheet's own address). See the note on the plus sheet above.
        unstable_requiredScreensBelow={isWeb ? ['crawl/[crawlId]/(tabs)'] : undefined}
      />
      <Stack.Screen
        name="crawl/plan/choose-route"
        options={{ presentation: 'modal', headerShown: false }}
        unstable_requiredScreensBelow={isWeb ? ['crawl/plan/index'] : undefined}
      />
    </Stack>
  );

  return (
    <>
      <StatusBar style="light" />
      {isWeb ? (
        <ThemeProvider value={webTheme}>
          <View style={isStackHidden ? styles.hidden : styles.fill}>{stack}</View>
        </ThemeProvider>
      ) : (
        stack
      )}
      <SosLock />
      {/* The database is changing for another (a fixture a route names, or back), or another
          tab has it. The stack stays mounted beneath, or the route would be lost; its screens'
          queries wait. */}
      {data.kind !== 'open' && (
        <View
          testID="data-cover"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}
        >
          {dataMessage(data)}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
