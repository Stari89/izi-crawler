import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors } from '@/theme/tokens';
import { LinkLine } from './link-line';

test('pressing the label calls onPress', async () => {
  const onPress = jest.fn();
  await render(<LinkLine label="Create an account" onPress={onPress} />);
  await fireEvent.press(screen.getByText('Create an account'));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('renders the prefix and exposes a link role', async () => {
  await render(<LinkLine prefix="New here?" label="Create an account" onPress={() => {}} />);
  expect(screen.getByText(/New here\?/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Create an account' })).toBeTruthy();
});

test('the label is gradient text, or muted with muted', async () => {
  await render(<LinkLine label="Go" onPress={() => {}} />);
  expect(screen.getByText('Go')).not.toHaveStyle({ color: colors.orange });
  expect(screen.getAllByText('Go', { includeHiddenElements: true })).toHaveLength(2);
  await screen.unmount();
  await render(<LinkLine label="Go" muted onPress={() => {}} />);
  expect(screen.getByText('Go')).toHaveStyle({ color: colors.mutedForeground });
});
