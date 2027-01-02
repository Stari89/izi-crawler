import { ChevronRight } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

type NumberedStop = {
  id: string;
  name: string;
  detail?: string;
  // The name and the detail are dimmed: the stop is not the crawl's yet (it waits to be sent).
  dimmed?: boolean;
  // Drawn under the detail, not dimmed: what can be done about the stop.
  below?: ReactNode;
};

// The numbered timeline of stops: a disc per stop, a rail between them, the name and an
// optional muted detail line. With onPress each row is a button with a chevron.
export function NumberedStops({
  stops,
  onPress,
}: {
  stops: NumberedStop[];
  onPress?: (id: string) => void;
}) {
  return (
    <View>
      {stops.map((stop, index) => {
        const row = (
          <>
            <View style={{ width: 28, alignItems: 'center' }}>
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.cardRaised,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Text
                  style={{
                    fontFamily: fonts.bodyBold,
                    fontSize: 12,
                    color: colors.mutedForeground,
                  }}
                >
                  {String(index + 1)}
                </Text>
              </View>
              {index < stops.length - 1 && (
                <View
                  style={{
                    width: 2,
                    flex: 1,
                    minHeight: 10,
                    backgroundColor: withAlpha(colors.white, 0.18),
                  }}
                />
              )}
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingTop: 4, paddingBottom: 16 }}>
              <View style={stop.dimmed ? { opacity: 0.55 } : null}>
                <Text numberOfLines={1} style={{ fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>
                  {stop.name}
                </Text>
                {stop.detail ? (
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 12.5, color: colors.mutedForeground, marginTop: 2 }}
                  >
                    {stop.detail}
                  </Text>
                ) : null}
              </View>
              {stop.below}
            </View>
            {onPress ? (
              <View style={{ justifyContent: 'center', paddingBottom: 16 }}>
                <ChevronRight size={18} color={colors.mutedForeground} />
              </View>
            ) : null}
          </>
        );
        return onPress ? (
          <Pressable
            key={stop.id}
            testID="numbered-stop"
            accessibilityRole="button"
            accessibilityLabel={stop.detail ? `${stop.name}, ${stop.detail}` : stop.name}
            onPress={() => onPress(stop.id)}
            style={{ flexDirection: 'row', gap: 12 }}
          >
            {row}
          </Pressable>
        ) : (
          <View key={stop.id} testID="numbered-stop" style={{ flexDirection: 'row', gap: 12 }}>
            {row}
          </View>
        );
      })}
    </View>
  );
}
