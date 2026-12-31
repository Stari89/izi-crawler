import { User } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SosBanner } from '@/components/SosBanner';
import { Pill } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { useOffline } from '@/data/online';
import { colors, fonts } from '@/theme/tokens';

// `initial` is null before the person has a name: a plain person icon shows.
type HomeHeaderProps = { title: string; initial: string | null; onProfilePress: () => void };

// "Offline" sits beside the title for as long as there is no connection.
export function HomeHeader({ title, initial, onProfilePress }: HomeHeaderProps) {
  const offline = useOffline();
  return (
    <SafeAreaView edges={['top']} style={{ backgroundColor: colors.background }}>
      <View className="flex-row items-center justify-between px-5 pb-3 pt-2">
        <View className="flex-row items-center gap-3" style={{ flex: 1, minWidth: 0 }}>
          <Text variant="display" role="heading" numberOfLines={1} style={{ flexShrink: 1 }}>
            {title}
          </Text>
          {offline && <Pill label="Offline" />}
        </View>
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
