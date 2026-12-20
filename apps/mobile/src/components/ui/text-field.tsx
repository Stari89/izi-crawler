import { Sunset } from '@/components/ui/sunset';
import { colors, fonts } from '@/theme/tokens';
import { isWeb } from '@/theme/platform';
import * as React from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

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
        <View
          style={{
            backgroundColor: colors.border,
            borderRadius: 14,
            padding: 1,
            overflow: 'hidden',
          }}
        >
          {focused ? (
            <Sunset
              testID="text-field-focus-ring"
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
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
            className="bg-card"
            style={{
              backgroundColor: colors.card,
              borderRadius: 13,
              paddingVertical: 13,
              paddingLeft: leading ? 42 : 14,
              paddingRight: 14,
              color: colors.foreground,
              fontFamily: isCode ? fonts.label : fonts.body,
              fontSize: isCode ? 26 : 15,
              ...(isCode ? { letterSpacing: 6, textAlign: 'center' as const } : null),
              // Web only: the browser paints the absolutely positioned ring above an input that is not positioned.
              ...(isWeb ? { position: 'relative' as const, zIndex: 1 } : null),
            }}
          />
        </View>
      </View>
    </View>
  );
}

export { TextField };
export type { TextFieldProps };
