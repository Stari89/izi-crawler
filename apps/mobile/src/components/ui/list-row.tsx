import { colors, fonts } from '@/theme/tokens';
import { ChevronRight } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';
import { Card } from './card';
import { Text } from './text';

type ListRowProps = { title: string; subtitle?: string; onPress: () => void; testID?: string };

function ListRow({ title, subtitle, onPress, testID }: ListRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
    >
      <Card>
        <View className="flex-row items-center gap-3">
          <View className="flex-1">
            <Text
              variant="body"
              className="font-body-semibold"
              style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}
            >
              {title}
            </Text>
            {subtitle ? <Text variant="muted">{subtitle}</Text> : null}
          </View>
          <ChevronRight size={18} color={colors.mutedForeground} />
        </View>
      </Card>
    </Pressable>
  );
}

export { ListRow };
