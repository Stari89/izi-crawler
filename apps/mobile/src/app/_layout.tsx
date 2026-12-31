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
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/AppHeader';
import { AppProblem } from '@/components/AppProblem';
import { SosLock } from '@/components/SosLock';
import { headerRightNode } from '@/components/header-right';
import { AppDataProvider, useAppData, useAppDataState } from '@/data/app/AppDataProvider';
import { goBack } from '@/navigation/go-back';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

// The plus sheet. On the phone the system draws it.
const sheetOptions = {
  presentation: 'formSheet',
  sheetAllowedDetents: 'fitToContents',
  sheetGrabberVisible: false,
  sheetCornerRadius: 24,
  contentStyle: { backgroundColor: colors.card },
  headerShown: false,
} as const;

// The browser has no sheet: the screen beneath stays visible under a transparent modal, and
// new.tsx draws the backdrop and the sheet itself.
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

// The app's data did not open. In the browser the usual reason is a second tab: one tab holds
// the database at a time.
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
  const isWaiting = !fontsDone || (data.kind === 'opening' && data.isFirst);

  useEffect(() => {
    if (!isWaiting) SplashScreen.hideAsync().catch(() => {});
  }, [isWaiting]);

  if (isWaiting) return null;
  if (data.kind === 'failed' && data.isFirst) {
    return (
      <>
        <StatusBar style="light" />
        <DataProblem message={data.message} />
      </>
    );
  }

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
    >
      <Stack.Screen name="(home)" options={{ headerShown: false }} />
      <Stack.Screen name="crawl/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="observe/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="new"
        options={isWeb ? webSheetOptions : sheetOptions}
        // unstable_requiredScreensBelow is an unstable Expo Router setting. If a release renames
        // or drops it, a directly loaded /new or /crawl/plan/choose-route on the web has nothing
        // beneath again: no Crawls behind the sheet, and closing either does nothing.
        unstable_requiredScreensBelow={
          isWeb ? [{ name: '(home)', params: { screen: 'crawls' } }] : undefined
        }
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
      {isWeb ? <ThemeProvider value={webTheme}>{stack}</ThemeProvider> : stack}
      <SosLock />
      {/* The database is changing for another (a fixture a route names, or back). The stack
          stays mounted beneath, or the route would be lost; its screens' queries wait. */}
      {data.kind !== 'open' && (
        <View
          testID="data-cover"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}
        >
          {data.kind === 'failed' && <DataProblem message={data.message} />}
        </View>
      )}
    </>
  );
}
