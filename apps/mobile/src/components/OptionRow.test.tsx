import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from '@/components/ui/text';
import { OptionRow } from './OptionRow';

test('renders the title as a radio with its label', async () => {
  await render(<OptionRow selected={false} onPress={() => {}} title="Kavarna Rog" />);
  expect(screen.getByText('Kavarna Rog')).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Kavarna Rog' })).toBeTruthy();
});

test('selected: the gradient ring shows and the state is selected and checked', async () => {
  await render(<OptionRow selected onPress={() => {}} title="X" />);
  expect(screen.getByTestId('option-row-ring')).toBeTruthy();
  const state = screen.getByRole('radio', { name: 'X' }).props.accessibilityState;
  expect(state.selected).toBe(true);
  expect(state.checked).toBe(true);
});

test('unselected: no ring, and the state is not selected', async () => {
  await render(<OptionRow selected={false} onPress={() => {}} title="X" />);
  expect(screen.queryByTestId('option-row-ring')).toBeNull();
  const state = screen.getByRole('radio', { name: 'X' }).props.accessibilityState;
  expect(state.selected).toBe(false);
  expect(state.checked).toBe(false);
});

test('pressing calls onPress', async () => {
  const onPress = jest.fn();
  await render(<OptionRow selected={false} onPress={onPress} title="X" />);
  await fireEvent.press(screen.getByRole('radio', { name: 'X' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('children and trailing render', async () => {
  await render(
    <OptionRow selected={false} onPress={() => {}} title="X" trailing={<Text>20 m</Text>}>
      <Text>next on the route</Text>
    </OptionRow>,
  );
  expect(screen.getByText('next on the route')).toBeTruthy();
  expect(screen.getByText('20 m')).toBeTruthy();
});

test('disabled: dimmed, said to be so, and a press does nothing', async () => {
  const onPress = jest.fn();
  await render(<OptionRow selected disabled onPress={onPress} title="X" />);
  const row = screen.getByRole('radio', { name: 'X' });
  expect(row.props.accessibilityState).toMatchObject({ disabled: true, checked: true });
  await fireEvent.press(row);
  expect(onPress).not.toHaveBeenCalled();
});

test('not disabled unless asked', async () => {
  await render(<OptionRow selected={false} onPress={() => {}} title="X" />);
  expect(screen.getByRole('radio', { name: 'X' }).props.accessibilityState.disabled).toBe(false);
});
