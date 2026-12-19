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
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { SosLock } from '@/components/SosLock';
import { headerRightNode } from '@/components/header-right';
import { colors, fonts } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => {});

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
  const fontsDone = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (fontsDone) SplashScreen.hideAsync().catch(() => {});
  }, [fontsDone]);

  if (!fontsDone) return null;

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          title: 'Izi Crawler',
          header: ({ options, navigation, back }) => (
            <AppHeader
              title={options.title ?? ''}
              canGoBack={Boolean(back) && options.headerBackVisible !== false}
              onBack={navigation.goBack}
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
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: 'fitToContents',
            sheetGrabberVisible: false,
            sheetCornerRadius: 24,
            contentStyle: { backgroundColor: colors.card },
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="crawl/plan/choose-route"
          options={{ presentation: 'modal', headerShown: false }}
        />
      </Stack>
      <SosLock />
    </>
  );
}
