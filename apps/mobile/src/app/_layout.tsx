import '../../global.css';
import { Stack } from 'expo-router';

export default function RootLayout() {
  return (
    <Stack screenOptions={{ title: 'Izi Crawler' }}>
      <Stack.Screen name="(home)" options={{ headerShown: false }} />
      <Stack.Screen name="crawl/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="observe/[crawlId]/(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="new"
        options={{ presentation: 'formSheet', sheetAllowedDetents: [0.4], headerShown: false }}
      />
      <Stack.Screen
        name="crawl/plan/choose-route"
        options={{ presentation: 'modal', headerShown: false }}
      />
    </Stack>
  );
}
