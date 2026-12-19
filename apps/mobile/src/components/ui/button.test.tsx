import { fireEvent, render, screen } from '@testing-library/react-native';
import { Plus } from 'lucide-react-native';
import { StyleSheet } from 'react-native';
import { withAlpha } from '@/theme/color';
import { colors } from '@/theme/tokens';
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

test('ghost does not put a Sunset behind the button (only inside its gradient label)', async () => {
  await render(<Button label="Go" variant="ghost" onPress={() => {}} icon={Plus} />);
  const content = screen.getByTestId('button-content');
  for (const sunset of screen.queryAllByTestId('sunset')) {
    expect(sunset).not.toContainElement(content);
  }
});

test('outline text is the foreground colour, primary text is white', async () => {
  await render(<Button label="Out" variant="outline" onPress={() => {}} />);
  expect(screen.getByText('Out')).toHaveStyle({ color: '#FBF1FF' });
  await screen.unmount();
  await render(<Button label="Pri" onPress={() => {}} />);
  expect(screen.getByText('Pri')).toHaveStyle({ color: '#FFFFFF' });
});

test('primary has a light 1 px rim and outline the quiet border', async () => {
  await render(<Button label="Pri" onPress={() => {}} />);
  expect(screen.getByTestId('button-content')).toHaveStyle({
    borderWidth: 1,
    borderColor: withAlpha(colors.white, 0.32),
  });
  await screen.unmount();
  await render(<Button label="Out" variant="outline" onPress={() => {}} />);
  expect(screen.getByTestId('button-content')).toHaveStyle({
    borderWidth: 1,
    borderColor: colors.border,
  });
});

test('the ghost label is gradient text and the button is still found by its label', async () => {
  await render(<Button label="Ghost" variant="ghost" onPress={() => {}} icon={Plus} />);
  expect(screen.getByText('Ghost')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Ghost' })).toBeTruthy();
  expect(screen.getByText('Ghost')).not.toHaveStyle({ color: colors.orange });
  expect(screen.getAllByText('Ghost', { includeHiddenElements: true })).toHaveLength(2);
});

test('ghost has no border', async () => {
  await render(<Button label="Ghost" variant="ghost" onPress={() => {}} />);
  const style = StyleSheet.flatten(screen.getByTestId('button-content').props.style);
  expect(style.borderWidth).toBeUndefined();
});

test('the small size has the smaller metrics', async () => {
  await render(<Button label="Go" size="sm" variant="outline" onPress={() => {}} />);
  expect(screen.getByTestId('button-content')).toHaveStyle({
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: 11,
  });
  expect(screen.getByText('Go')).toHaveStyle({ fontSize: 13 });
});

test('an icon-only button is found by its accessibility label and has no label text', async () => {
  const onPress = jest.fn();
  await render(<Button label="" accessibilityLabel="Send" icon={Plus} onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(screen.toJSON())).not.toContain('"Text"');
});

test('gradientIcon draws the icon with the gradient, otherwise it is plain', async () => {
  const { rerender } = await render(
    <Button label="Go" variant="outline" icon={Plus} gradientIcon onPress={() => {}} />,
  );
  expect(JSON.stringify(screen.toJSON())).toContain('url(#icon-gradient');
  await rerender(<Button label="Go" variant="outline" icon={Plus} onPress={() => {}} />);
  expect(JSON.stringify(screen.toJSON())).not.toContain('url(#icon-gradient');
});
