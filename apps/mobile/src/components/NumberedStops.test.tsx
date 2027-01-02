import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Text } from '@/components/ui/text';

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

test('a dimmed stop dims its name and detail, and what is drawn below it stays clear', async () => {
  await render(
    <NumberedStops
      stops={[
        { id: 'a', name: 'Lajbah', detail: '20:55', dimmed: true, below: <Text>Discard it</Text> },
        { id: 'b', name: 'Kavarna Rog', detail: '22:10' },
      ]}
    />,
  );
  const opacityAbove = (text: string) => {
    let node = screen.getByText(text).parent;
    while (node) {
      const opacity = StyleSheet.flatten(node.props.style)?.opacity;
      if (opacity !== undefined) return opacity;
      node = node.parent;
    }
    return 1;
  };
  expect(opacityAbove('Lajbah')).toBe(0.55);
  expect(opacityAbove('20:55')).toBe(0.55);
  expect(opacityAbove('Discard it')).toBe(1);
  expect(opacityAbove('Kavarna Rog')).toBe(1);
});
