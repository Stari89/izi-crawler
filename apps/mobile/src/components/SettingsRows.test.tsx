import { fireEvent, render, screen } from '@testing-library/react-native';
import { ActionRow, ToggleRow } from './SettingsRows';

test('ToggleRow is a switch labelled by its label and it toggles', async () => {
  await render(<ToggleRow label="Mute notifications" on={false} />);
  const before = screen.getByRole('switch', { name: 'Mute notifications' }).props.accessibilityState
    .checked;
  await fireEvent.press(screen.getByRole('switch', { name: 'Mute notifications' }));
  expect(
    screen.getByRole('switch', { name: 'Mute notifications' }).props.accessibilityState.checked,
  ).toBe(!before);
});

test('ActionRow is a button labelled by its title and calls onPress', async () => {
  const onPress = jest.fn();
  await render(<ActionRow title="Leave the crawl" icon={null} onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Leave the crawl' }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('action-row-chevron', { includeHiddenElements: true })).toBeTruthy();
});

test('a plain ActionRow has no chevron', async () => {
  await render(<ActionRow plain title="End the crawl" icon={null} onPress={() => {}} />);
  expect(screen.queryByTestId('action-row-chevron', { includeHiddenElements: true })).toBeNull();
});

test('a controlled ToggleRow shows its value and calls onValueChange', async () => {
  const onValueChange = jest.fn();
  await render(<ToggleRow label="Edit" value={false} onValueChange={onValueChange} />);
  await fireEvent.press(screen.getByRole('switch', { name: 'Edit' }));
  expect(onValueChange).toHaveBeenCalledWith(true);
  expect(screen.getByRole('switch', { name: 'Edit' }).props.accessibilityState.checked).toBe(false);
});
