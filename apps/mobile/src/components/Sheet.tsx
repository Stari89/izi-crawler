import type { Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { goBack } from '@/navigation/go-back';
import { withAlpha } from '@/theme/color';
import { isWeb } from '@/theme/platform';
import { colors } from '@/theme/tokens';

import { WebSheet } from './WebSheet';

// What a sheet's route draws: the handle and its content, on the card's colour. On the phones the
// system draws the sheet around it (`sheetOptions` in the root layout). The browser has no system
// sheet: there the sheet is drawn over the screen beneath, as a dialog, and a tap beside it or
// Escape closes it, and so does the browser's back if the sheet was opened in the app. After a
// direct load nothing is beneath the page's history, and closing leads to `fallback`. A sheet
// that closes its own way gives `onClose`, which the browser's tap beside it and Escape use too.
export function Sheet({
  label,
  fallback,
  onClose,
  children,
}: {
  // The sheet's name for a screen reader in the browser.
  label: string;
  fallback?: Href;
  onClose?: () => void;
  children?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const body = (
    <View
      className="bg-card"
      style={{
        gap: 10,
        paddingHorizontal: 18,
        paddingTop: 10,
        // iOS's fitToContents sheet already pads for the home indicator.
        paddingBottom: Platform.OS === 'ios' ? 12 : 28 + insets.bottom,
      }}
    >
      <View
        testID="sheet-handle"
        style={{
          width: 38,
          height: 4,
          borderRadius: 2,
          alignSelf: 'center',
          backgroundColor: withAlpha(colors.white, 0.22),
          marginBottom: 6,
        }}
      />
      {children}
    </View>
  );
  return isWeb ? (
    <WebSheet label={label} onClose={onClose ?? (() => goBack(fallback))}>
      {body}
    </WebSheet>
  ) : (
    body
  );
}
