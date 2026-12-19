import { fireEvent, render, screen } from '@testing-library/react-native';

import { NumberedStops } from './NumberedStops';

const stops = [
  { id: 'a', name: 'Lajbah', detail: '20:55 · 1 h 25 min · 14 photos' },
  { id: 'b', name: 'Kavarna Rog' },
];

test('renders the names in order with their numbers', async () => {
  await render(<NumberedStops stops={stops} />);
  expect(screen.getByText('1')).toBeTruthy();
  expect(screen.getByText('2')).toBeTruthy();
  expect(screen.getByText('Lajbah')).toBeTruthy();
  expect(screen.getByText('Kavarna Rog')).toBeTruthy();
});

test('renders the detail line', async () => {
  await render(<NumberedStops stops={stops} />);
  expect(screen.getByText('20:55 · 1 h 25 min · 14 photos')).toBeTruthy();
});

test('without onPress there is no button', async () => {
  await render(<NumberedStops stops={stops} />);
  expect(screen.queryByRole('button')).toBeNull();
});

test('with onPress each row is a button named with its detail, and a press passes the id', async () => {
  const onPress = jest.fn();
  await render(<NumberedStops stops={stops} onPress={onPress} />);
  await fireEvent.press(
    screen.getByRole('button', { name: 'Lajbah, 20:55 · 1 h 25 min · 14 photos' }),
  );
  expect(onPress).toHaveBeenCalledWith('a');
  await fireEvent.press(screen.getByRole('button', { name: 'Kavarna Rog' }));
  expect(onPress).toHaveBeenCalledWith('b');
});
