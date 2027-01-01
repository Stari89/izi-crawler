import type { LucideIcon } from 'lucide-react-native';
import { Pressable } from 'react-native';

import { webAriaState } from '@/theme/platform';
import { colors } from '@/theme/tokens';

// A small square icon button on a raised card: close, remove, delete, settings.
export function IconButton({
  icon: Icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  // Dimmed, and a press does nothing.
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      {...webAriaState({ disabled })}
      disabled={disabled}
      hitSlop={6}
      onPress={disabled ? undefined : onPress}
      style={{
        opacity: disabled ? 0.4 : 1,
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
      <Icon size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}
