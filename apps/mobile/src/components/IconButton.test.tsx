import { fireEvent, render, screen } from '@testing-library/react-native';
import { X } from 'lucide-react-native';

import { IconButton } from './IconButton';

test('is a button with its label, and pressing it calls onPress', async () => {
  const onPress = jest.fn();
  await render(<IconButton icon={X} label="Close" onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('disabled, it says so and a press does nothing', async () => {
  const onPress = jest.fn();
  await render(<IconButton icon={X} label="Close" disabled onPress={onPress} />);
  const button = screen.getByRole('button', { name: 'Close' });
  expect(button).toBeDisabled();
  await fireEvent.press(button);
  expect(onPress).not.toHaveBeenCalled();
});
