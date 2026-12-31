import { router, Tabs } from 'expo-router';
import { Beer, Footprints, Route } from 'lucide-react-native';

import { HomeHeader } from '@/components/HomeHeader';
import { RouterTabBar } from '@/components/RouterTabBar';
import { useMe } from '@/data/me';
import { colors } from '@/theme/tokens';

const icons = { crawls: Beer, routes: Route };

export default function HomeLayout() {
  const me = useMe();
  const initial = me?.name ? me.name.charAt(0).toUpperCase() : null;
  return (
    <Tabs
      screenOptions={{
        header: ({ options }) => (
          <HomeHeader
            title={options.title ?? ''}
            initial={initial}
            onProfilePress={() => router.push('/profile')}
          />
        ),
        sceneStyle: { backgroundColor: colors.background },
      }}
      tabBar={(props) => (
        <RouterTabBar
          {...props}
          icons={icons}
          center={{ label: 'Crawl!', icon: Footprints, onPress: () => router.push('/new') }}
        />
      )}
    >
      <Tabs.Screen name="crawls" options={{ title: 'Crawls' }} />
      <Tabs.Screen name="routes" options={{ title: 'Routes' }} />
    </Tabs>
  );
}
