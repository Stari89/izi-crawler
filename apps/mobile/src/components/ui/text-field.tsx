import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';

type TextFieldProps = Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  label?: string;
  variant?: 'default' | 'code';
  // Drawn inside the field, on the left.
  leading?: React.ReactNode;
};

function TextField({
  label,
  variant = 'default',
  leading,
  onFocus,
  onBlur,
  accessibilityLabel,
  ...rest
}: TextFieldProps) {
  const [focused, setFocused] = React.useState(false);
  const isCode = variant === 'code';

  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <Text
          className="text-muted-foreground"
          style={{ fontFamily: fonts.bodySemibold, fontSize: 12.5, color: colors.mutedForeground }}
        >
          {label}
        </Text>
      ) : null}
      <View style={{ justifyContent: 'center' }}>
        {leading ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: 14, zIndex: 1 }}>
            {leading}
          </View>
        ) : null}
        <TextInput
          {...rest}
          accessibilityLabel={accessibilityLabel ?? label}
          autoCapitalize={isCode ? 'characters' : rest.autoCapitalize}
          autoCorrect={isCode ? false : rest.autoCorrect}
          placeholderTextColor={colors.mutedForeground}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          className="bg-card border"
          style={{
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: focused ? colors.orange : colors.border,
            borderRadius: 14,
            paddingVertical: 13,
            paddingLeft: leading ? 42 : 14,
            paddingRight: 14,
            color: colors.foreground,
            fontFamily: isCode ? fonts.label : fonts.body,
            fontSize: isCode ? 26 : 15,
            ...(isCode ? { letterSpacing: 6, textAlign: 'center' as const } : null),
          }}
        />
      </View>
    </View>
  );
}

export { TextField };
export type { TextFieldProps };
