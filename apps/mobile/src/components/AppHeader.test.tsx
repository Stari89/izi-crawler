import { fireEvent, render, screen } from '@testing-library/react-native';

import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/text';

import { AppHeader } from './AppHeader';

const metrics = {
  frame: { x: 0, y: 0, width: 320, height: 640 },
  insets: { top: 24, left: 0, right: 0, bottom: 0 },
};

function renderHeader(props: {
  title?: string;
  canGoBack: boolean;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  return render(
    <SafeAreaProvider initialMetrics={metrics}>
      <AppHeader
        title={props.title ?? 'Profile'}
        canGoBack={props.canGoBack}
        onBack={props.onBack ?? (() => {})}
        right={props.right}
      />
    </SafeAreaProvider>,
  );
}

test('the title has the header role', async () => {
  await renderHeader({ title: 'Profile', canGoBack: false });
  expect(screen.getByRole('header', { name: 'Profile' })).toBeTruthy();
});

test('Back shows only when the screen can go back, and calls onBack', async () => {
  const onBack = jest.fn();
  await renderHeader({ canGoBack: true, onBack });
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('no Back when the screen cannot go back', async () => {
  await renderHeader({ title: 'Profile', canGoBack: false });
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
});

test('a long title stays on one line', async () => {
  await renderHeader({ title: 'A very long crawl name', canGoBack: true });
  expect(screen.getByRole('header').props.numberOfLines).toBe(1);
});

test('right renders after the title', async () => {
  await renderHeader({ canGoBack: false, right: <Text>R</Text> });
  expect(screen.getByText('R')).toBeTruthy();
});
