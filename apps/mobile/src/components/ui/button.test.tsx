import { fireEvent, render, screen } from '@testing-library/react-native';
import { Plus } from 'lucide-react-native';
import { Button } from './button';

jest.mock('./sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

test('pressing calls onPress once', async () => {
  const onPress = jest.fn();
  await render(<Button label="Go" onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Go' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('a disabled button calls nothing and reports disabled', async () => {
  const onPress = jest.fn();
  await render(<Button label="Go" onPress={onPress} disabled />);
  const button = screen.getByRole('button', { name: 'Go' });
  await fireEvent.press(button);
  expect(onPress).not.toHaveBeenCalled();
  expect(button.props.accessibilityState).toMatchObject({ disabled: true });
});

test('primary renders a Sunset', async () => {
  await render(<Button label="Go" onPress={() => {}} />);
  expect(screen.getByTestId('sunset')).toBeTruthy();
});

test('outline does not render a Sunset', async () => {
  await render(<Button label="Go" variant="outline" onPress={() => {}} />);
  expect(screen.queryByTestId('sunset')).toBeNull();
});

test('ghost does not render a Sunset', async () => {
  await render(<Button label="Go" variant="ghost" onPress={() => {}} icon={Plus} />);
  expect(screen.queryByTestId('sunset')).toBeNull();
});

test('outline text is the foreground colour, primary text is white', async () => {
  await render(<Button label="Out" variant="outline" onPress={() => {}} />);
  expect(screen.getByText('Out')).toHaveStyle({ color: '#FBF1FF' });
  await screen.unmount();
  await render(<Button label="Pri" onPress={() => {}} />);
  expect(screen.getByText('Pri')).toHaveStyle({ color: '#FFFFFF' });
});
