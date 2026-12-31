import { User } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SosBanner } from '@/components/SosBanner';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// `initial` is null before the person has a name: a plain person icon shows.
type HomeHeaderProps = { title: string; initial: string | null; onProfilePress: () => void };

export function HomeHeader({ title, initial, onProfilePress }: HomeHeaderProps) {
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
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
          {initial === null ? (
            <View testID="profile-icon">
              <User size={16} color={colors.mutedForeground} />
            </View>
          ) : (
            <Text
              className="text-foreground"
              style={{ fontFamily: fonts.bodySemibold, fontSize: 12, color: colors.foreground }}
            >
              {initial}
            </Text>
          )}
        </Pressable>
      </View>
      <SosBanner />
    </SafeAreaView>
  );
}
