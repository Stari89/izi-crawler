import { router } from 'expo-router';
import { X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RoutesBrowser } from '@/components/RoutesBrowser';
import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={6}
          onPress={() => router.back()}
          style={{
            width: 34,
            height: 34,
            borderRadius: 11,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.cardRaised,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <X size={18} color={colors.mutedForeground} />
        </Pressable>
      </View>
      <RoutesBrowser
        onPick={(route) =>
          router.dismissTo({ pathname: '/crawl/plan', params: { routeId: route.id } })
        }
      />
    </SafeAreaView>
  );
}
