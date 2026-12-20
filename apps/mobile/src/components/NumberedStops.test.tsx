import { fireEvent, render, screen } from '@testing-library/react-native';

import { NumberedStops } from './NumberedStops';

const stops = [
  { id: 'a', name: 'Lajbah', detail: '20:55 · 1 h 25 min · 14 photos' },
  { id: 'b', name: 'Kavarna Rog' },
];

test('renders the names in order with their numbers', async () => {
  await render(<NumberedStops stops={stops} />);
  const texts = screen
    .getAllByText(/^(1|2|Lajbah|Kavarna Rog)$/)
    .map((node) => node.props.children);
  expect(texts).toEqual(['1', 'Lajbah', '2', 'Kavarna Rog']);
});

test('a stop with no detail is a button named with just its name, no separator', async () => {
  await render(<NumberedStops stops={[{ id: 'x', name: 'Bare stop' }]} onPress={jest.fn()} />);
  const button = screen.getByRole('button', { name: 'Bare stop' });
  expect(button.props.accessibilityLabel).toBe('Bare stop');
  expect(button.props.accessibilityLabel).not.toContain('·');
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
