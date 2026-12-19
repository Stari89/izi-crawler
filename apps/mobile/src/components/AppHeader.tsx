import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackButton } from '@/components/BackButton';
import { SosBanner } from '@/components/SosBanner';
import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

type Props = { title: string; canGoBack: boolean; onBack: () => void; right?: ReactNode };

// The header of every pushed screen, the same on Android and iOS.
export function AppHeader({ title, canGoBack, onBack, right }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, backgroundColor: colors.background }}>
      <View
        style={{
          height: 52,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 18,
        }}
      >
        {canGoBack ? <BackButton onPress={onBack} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant="title" numberOfLines={1} accessibilityRole="header">
            {title}
          </Text>
        </View>
        {right}
      </View>
      <SosBanner />
    </View>
  );
}
