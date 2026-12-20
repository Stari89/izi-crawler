import { Platform } from 'react-native';

export const isWeb = Platform.OS === 'web';

// Hides an element from screen readers. The two props are native-only: the browser has aria-hidden.
export const hiddenFromScreenReaders = isWeb
  ? ({ 'aria-hidden': true } as const)
  : ({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    } as const);

// The native animation driver does not exist in the browser.
export const useNativeDriver = !isWeb;
