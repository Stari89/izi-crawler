import { fireEvent, render, screen } from '@testing-library/react-native';
import { Switch } from './switch';

jest.mock('./sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

test('is a switch with its label and checked follows value', async () => {
  const { rerender } = await render(
    <Switch value={false} onValueChange={() => {}} accessibilityLabel="Share my location" />,
  );
  expect(screen.getByRole('switch', { name: 'Share my location' })).not.toBeChecked();
  expect(screen.queryByTestId('sunset')).toBeNull();
  await rerender(<Switch value onValueChange={() => {}} accessibilityLabel="Share my location" />);
  expect(screen.getByRole('switch', { name: 'Share my location' })).toBeChecked();
  expect(screen.getByTestId('sunset')).toBeTruthy();
});

test('pressing calls onValueChange with the opposite value', async () => {
  const onValueChange = jest.fn();
  await render(<Switch value={false} onValueChange={onValueChange} accessibilityLabel="Loc" />);
  await fireEvent.press(screen.getByRole('switch'));
  expect(onValueChange).toHaveBeenCalledWith(true);
});

test('pressing an on switch turns it off', async () => {
  const onValueChange = jest.fn();
  await render(<Switch value onValueChange={onValueChange} accessibilityLabel="Loc" />);
  await fireEvent.press(screen.getByRole('switch'));
  expect(onValueChange).toHaveBeenCalledWith(false);
});

test('a disabled switch calls nothing', async () => {
  const onValueChange = jest.fn();
  await render(
    <Switch value={false} onValueChange={onValueChange} accessibilityLabel="Loc" disabled />,
  );
  const sw = screen.getByRole('switch');
  await fireEvent.press(sw);
  expect(onValueChange).not.toHaveBeenCalled();
  expect(sw.props.accessibilityState).toMatchObject({ checked: false, disabled: true });
});

test('the thumb is the same element before and after a toggle', async () => {
  const props = { onValueChange: () => {}, accessibilityLabel: 'Loc' };
  const { rerender } = await render(<Switch value={false} {...props} />);
  const before = screen.getByTestId('switch-thumb');
  await rerender(<Switch value {...props} />);
  expect(screen.getByTestId('switch-thumb')).toBe(before);
});

test('passes the accessibility hint on', async () => {
  await render(
    <Switch
      value
      onValueChange={() => {}}
      accessibilityLabel="Write"
      accessibilityHint="Needs Chat"
    />,
  );
  expect(screen.getByRole('switch', { name: 'Write' }).props.accessibilityHint).toBe('Needs Chat');
});
