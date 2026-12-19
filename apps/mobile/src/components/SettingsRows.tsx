import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// Keeps its own state, unless the caller passes `value` and `onValueChange` to control it.
export function ToggleRow({
  label,
  note,
  on = false,
  value: controlled,
  onValueChange,
}: {
  label: string;
  note?: string;
  on?: boolean;
  value?: boolean;
  onValueChange?: (value: boolean) => void;
}) {
  const [own, setOwn] = useState(on);
  const value = controlled ?? own;
  const setValue = (next: boolean) => {
    if (controlled === undefined) setOwn(next);
    onValueChange?.(next);
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>{label}</Text>
        {note ? (
          <Text variant="muted" style={{ fontSize: 12.5 }}>
            {note}
          </Text>
        ) : null}
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={note}
        value={value}
        onValueChange={setValue}
      />
    </View>
  );
}

// `plain` drops the chevron: for destructive actions, whose caller passes a muted icon.
export function ActionRow({
  title,
  icon,
  onPress,
  plain,
}: {
  title: string;
  icon: React.ReactNode;
  onPress: () => void;
  plain?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
    >
      {icon}
      <Text style={{ flex: 1, fontFamily: fonts.bodyMedium, fontSize: 14.5 }}>{title}</Text>
      {plain ? null : (
        <ChevronRight testID="action-row-chevron" size={18} color={colors.mutedForeground} />
      )}
    </Pressable>
  );
}
