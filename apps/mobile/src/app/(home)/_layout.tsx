import { router, Tabs } from 'expo-router';
import { Beer, Plus, Route } from 'lucide-react-native';
import { Pressable, Text } from 'react-native';

import { RouterTabBar } from '@/components/RouterTabBar';
import { colors } from '@/theme/tokens';

const icons = { crawls: Beer, routes: Route };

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
      screenOptions={{
        headerRight: () => <ProfileButton />,
        sceneStyle: { backgroundColor: colors.background },
      }}
      tabBar={(props) => (
        <RouterTabBar
          {...props}
          icons={icons}
          center={{ label: '+', icon: Plus, onPress: () => router.push('/new') }}
        />
      )}
    >
      <Tabs.Screen name="crawls" options={{ title: 'Crawls' }} />
      <Tabs.Screen name="routes" options={{ title: 'Routes' }} />
    </Tabs>
  );
}
