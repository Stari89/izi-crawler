import type * as React from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '@/theme/tokens';

// The scroll wrapper the form screens share. On iOS the scroll view adds the keyboard inset
// itself, which stays right under a native header (a KeyboardAvoidingView does not).
export function FormScreen({
  children,
  pinBottom,
}: {
  children: React.ReactNode;
  pinBottom?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      testID="form-screen"
      style={{ flex: 1, backgroundColor: colors.background }}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{
        ...(pinBottom ? { flexGrow: 1 } : null),
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: 22 + insets.bottom,
        gap: 12,
      }}
    >
      {children}
    </ScrollView>
  );
}
