import { Platform, type KeyDownEvent } from 'react-native';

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

type A11yState = { checked?: boolean; selected?: boolean; disabled?: boolean; expanded?: boolean };

// The browser does not get accessibilityState from react-native-web, so the same state goes to the
// DOM as aria-* props. Spread next to accessibilityState; on the phone it adds nothing.
export function webAriaState(state: A11yState): Record<string, boolean> {
  if (!isWeb) return {};
  const aria: Record<string, boolean> = {};
  if (state.checked !== undefined) aria['aria-checked'] = state.checked;
  if (state.selected !== undefined) aria['aria-selected'] = state.selected;
  if (state.disabled !== undefined) aria['aria-disabled'] = state.disabled;
  if (state.expanded !== undefined) aria['aria-expanded'] = state.expanded;
  return aria;
}

type KeyRole = 'link' | 'switch' | 'radio' | 'tab';

// react-native-web activates a pressable from the keyboard with Enter, and with Space only for
// buttons; a link without an address gets neither. In a browser Enter follows a link, and Space
// toggles a switch and picks a radio or a tab. On the phone it adds nothing.
export function webKeyActivation(
  role: KeyRole,
  onPress: (() => void) | undefined,
): { onKeyDown?: (event: KeyDownEvent) => void } {
  if (!isWeb || !onPress) return {};
  const key = role === 'link' ? 'Enter' : ' ';
  return {
    onKeyDown: (event: KeyDownEvent) => {
      if (event.nativeEvent.key !== key || event.nativeEvent.repeat) return;
      event.preventDefault();
      onPress();
    },
  };
}
