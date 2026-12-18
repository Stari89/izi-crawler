import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/text';

type HomeHeaderProps = { title: string; initial: string; onProfilePress: () => void };

export function HomeHeader({ title, initial, onProfilePress }: HomeHeaderProps) {
  return (
    <SafeAreaView edges={['top']} className="bg-background">
      <View className="flex-row items-center justify-between px-5 pb-3 pt-2">
        <Text variant="display" role="heading">
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Profile"
          onPress={onProfilePress}
          className="bg-card-raised border-border items-center justify-center border"
          style={{ width: 32, height: 32, borderRadius: 16 }}
        >
          <Text variant="label">{initial}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
