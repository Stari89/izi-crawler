import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FormScreen } from './FormScreen';

const metrics = {
  frame: { x: 0, y: 0, width: 320, height: 640 },
  insets: { top: 0, left: 0, right: 0, bottom: 34 },
};

async function renderForm(pinBottom?: boolean) {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <FormScreen pinBottom={pinBottom}>
        <Text>inside</Text>
      </FormScreen>
    </SafeAreaProvider>,
  );
  return screen.getByTestId('form-screen');
}

function contentStyle(scroll: { props: { contentContainerStyle?: unknown } }) {
  return scroll.props.contentContainerStyle as Record<string, unknown>;
}

test('pinBottom lets the content grow, the default does not', async () => {
  expect(contentStyle(await renderForm(true)).flexGrow).toBe(1);
  await screen.unmount();
  expect(contentStyle(await renderForm()).flexGrow).toBeUndefined();
});

test('the bottom padding includes the safe-area inset', async () => {
  const style = contentStyle(await renderForm());
  expect(style.paddingBottom).toBe(22 + 34);
  expect(style.paddingHorizontal).toBe(18);
  expect(style.gap).toBe(12);
});

test('the keyboard inset is adjusted automatically and taps persist', async () => {
  const scroll = await renderForm();
  expect(scroll.props.automaticallyAdjustKeyboardInsets).toBe(true);
  expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
  expect(scroll.props.keyboardDismissMode).toBe('interactive');
  expect(screen.getByText('inside')).toBeTruthy();
});
