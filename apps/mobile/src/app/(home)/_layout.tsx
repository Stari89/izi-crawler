import { router, Tabs } from 'expo-router';
import { Pressable, Text } from 'react-native';

import { TabBarWithMiddleButton } from '@/components/TabBarWithMiddleButton';

function ProfileButton() {
  return (
    <Pressable onPress={() => router.push('/profile')} style={{ padding: 12 }}>
      <Text>Profile</Text>
    </Pressable>
  );
}

export default function HomeLayout() {
  return (
    <Tabs
      screenOptions={{ headerTitle: 'Izi Crawler', headerRight: () => <ProfileButton /> }}
      tabBar={(props) => (
        <TabBarWithMiddleButton
          {...props}
          middleLabel="+"
          onMiddlePress={() => router.push('/new')}
        />
      )}
    >
      <Tabs.Screen name="crawls" options={{ title: 'Crawls' }} />
      <Tabs.Screen name="routes" options={{ title: 'Routes' }} />
    </Tabs>
  );
}
