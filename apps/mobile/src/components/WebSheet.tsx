import { type ComponentRef, type ReactNode, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { withAlpha } from '@/theme/color';
import { colors } from '@/theme/tokens';

// What the Tab key stops at. A pressable that is off has no tab stop in the browser.
const TAB_STOPS = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

// No ring round the whole sheet when the focus moves onto it: its rows show their own. The
// browser's value for it is not among the phone's outline styles.
const NO_RING = { outlineStyle: 'none' } as unknown as ViewStyle;

const tabStopsIn = (panel: HTMLElement) =>
  [...panel.querySelectorAll<HTMLElement>(TAB_STOPS)].filter(
    (element) => element.getAttribute('aria-disabled') !== 'true',
  );

// The browser has no system sheet: this draws the phone's dimmed backdrop over the screen beneath,
// and the sheet at the bottom with rounded top corners. Only for the web (the callers draw it
// behind `isWeb`); on the phones the system draws the sheet.
//
// It is a dialog to the browser: it has the role and a name, the screen beneath is not reached
// while it is open (`aria-modal`, and the Tab key goes round inside the sheet), the focus moves
// into it when it opens and goes back to where it was when it closes, and Escape closes it. A tap
// on the backdrop closes it too; the backdrop is a button for a screen reader, and no tab stop.
export function WebSheet({
  label,
  onClose,
  children,
}: {
  // The dialog's name for a screen reader.
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<ComponentRef<typeof View>>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    // In the browser the view is its element.
    const element = panel.current as unknown as HTMLElement | null;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // A key held down closes once.
        if (!event.repeat) close.current();
        return;
      }
      if (event.key !== 'Tab' || !element) return;
      const stops = tabStopsIn(element);
      const first = stops[0];
      const last = stops[stops.length - 1];
      const now = document.activeElement;
      // Nothing to stop at: the focus stays on the sheet.
      if (!first || !last) {
        event.preventDefault();
        element.focus();
        return;
      }
      const isOutside = !(now instanceof Node) || !element.contains(now) || now === element;
      if (event.shiftKey ? isOutside || now === first : isOutside || now === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      // Back to the button that opened the sheet, if the screen beneath still has it.
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  return (
    <View role="dialog" aria-modal aria-label={label} style={styles.fill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        tabIndex={-1}
        onPress={onClose}
        // As dark as Android's dim over the screen beneath (measured on the emulator).
        style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.background, 0.3) }]}
      />
      <View ref={panel} tabIndex={-1} style={[styles.panel, NO_RING]}>
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  panel: { borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden' },
});
