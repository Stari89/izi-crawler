import { fireEvent, render, screen } from '@testing-library/react-native';
import { CalendarClock } from 'lucide-react-native';
import { SheetRow } from './sheet-row';

jest.mock('./sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

const row = (extra: { primary?: boolean; onPress?: () => void } = {}) => (
  <SheetRow
    icon={CalendarClock}
    title="Plan a crawl"
    subtitle="Pick a date and a route"
    onPress={extra.onPress ?? (() => {})}
    primary={extra.primary}
  />
);

test('shows the title and subtitle and presses', async () => {
  const onPress = jest.fn();
  await render(row({ onPress }));
  const button = screen.getByRole('button', { name: 'Plan a crawl' });
  expect(button.props.accessibilityHint).toBe('Pick a date and a route');
  expect(screen.getByText('Plan a crawl')).toBeTruthy();
  expect(screen.getByText('Pick a date and a route')).toBeTruthy();
  await fireEvent.press(button);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('primary rows sit on the Sunset gradient, others do not', async () => {
  await render(row({ primary: true }));
  expect(screen.getByTestId('sunset')).toContainElement(screen.getByText('Plan a crawl'));
  await screen.unmount();
  await render(row());
  expect(screen.queryByTestId('sunset')).toBeNull();
});

test('a plain row has a muted icon, and no gradient', async () => {
  const plain = await render(
    <SheetRow plain icon={CalendarClock} title="Remove" subtitle="No colour" onPress={() => {}} />,
  );
  expect(JSON.stringify(plain.toJSON())).not.toMatch(/url\(#/);
  await screen.unmount();
  const usual = await render(row());
  expect(JSON.stringify(usual.toJSON())).toMatch(/url\(#/);
});
