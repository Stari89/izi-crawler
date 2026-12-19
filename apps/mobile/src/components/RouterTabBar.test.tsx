import { fireEvent, render, screen } from '@testing-library/react-native';
import { MessageCircle, Map, MapPinCheck } from 'lucide-react-native';

import { RouterTabBar, type BottomTabBarProps } from './RouterTabBar';

const icons = { map: Map, chat: MessageCircle };

function setup(
  extra: Partial<React.ComponentProps<typeof RouterTabBar>> = {},
  defaultPrevented = false,
) {
  const navigateToTab = jest.fn();
  const emit = jest.fn(() => ({ defaultPrevented }));
  const props = {
    state: {
      index: 0,
      routes: [
        { key: 'map-1', name: 'map' },
        { key: 'chat-1', name: 'chat' },
      ],
    },
    descriptors: {
      'map-1': { options: { title: 'Map' } },
      'chat-1': { options: { title: 'Chat' } },
    },
    navigateToTab,
    emitter: { emit },
    insets: { top: 0, bottom: 0, left: 0, right: 0 },
    icons,
    ...extra,
  } as unknown as BottomTabBarProps & { icons: typeof icons };
  return { navigateToTab, emit, ui: <RouterTabBar {...props} /> };
}

test('the focused route is the selected tab', async () => {
  await render(setup().ui);
  expect(screen.getByRole('tab', { name: 'Chat' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Map' }).props.accessibilityState.selected).toBe(true);
});

test('pressing another tab navigates to its route key', async () => {
  const { ui, navigateToTab } = setup();
  await render(ui);
  await fireEvent.press(screen.getByRole('tab', { name: 'Chat' }));
  expect(navigateToTab).toHaveBeenCalledWith('chat-1');
});

test('pressing the focused tab does not navigate', async () => {
  const { ui, navigateToTab } = setup();
  await render(ui);
  await fireEvent.press(screen.getByRole('tab', { name: 'Map' }));
  expect(navigateToTab).not.toHaveBeenCalled();
});

test('a prevented tabPress stops the navigation', async () => {
  const { ui, navigateToTab, emit } = setup({}, true);
  await render(ui);
  await fireEvent.press(screen.getByRole('tab', { name: 'Chat' }));
  expect(emit).toHaveBeenCalled();
  expect(navigateToTab).not.toHaveBeenCalled();
});

test('a badge count shows on the tab', async () => {
  await render(setup({ badges: { chat: 3 } }).ui);
  expect(screen.getByText('3')).toBeTruthy();
});

test('a zero or missing badge shows nothing', async () => {
  const { unmount } = await render(setup({ badges: { chat: 0 } }).ui);
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Chat' })).toBeTruthy();
  await unmount();
  await render(setup().ui);
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Chat' })).toBeTruthy();
});

test('the centre button calls its onPress', async () => {
  const onPress = jest.fn();
  await render(setup({ center: { label: 'Check in', icon: MapPinCheck, onPress } }).ui);
  expect(screen.getByText('Check in')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Check in' }));
  expect(onPress).toHaveBeenCalled();
});

test('without a centre there is no button', async () => {
  await render(setup().ui);
  expect(screen.queryByRole('button')).toBeNull();
});
