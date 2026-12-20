import { router } from 'expo-router';
import { X } from 'lucide-react-native';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/IconButton';
import { RoutesBrowser } from '@/components/RoutesBrowser';
import { Text } from '@/components/ui/text';
import { goBack } from '@/navigation/go-back';

// A modal over Plan. Picking a route dismisses back to the plan that opened it.
export default function ChooseRouteScreen() {
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 20,
          paddingTop: 8,
        }}
      >
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
          Choose a route
        </Text>
        <IconButton icon={X} label="Close" onPress={() => goBack('/crawl/plan')} />
      </View>
      <RoutesBrowser
        onPick={(route) =>
          router.dismissTo({ pathname: '/crawl/plan', params: { routeId: route.id } })
        }
      />
    </SafeAreaView>
  );
}
