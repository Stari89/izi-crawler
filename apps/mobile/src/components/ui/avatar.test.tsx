import { render, screen } from '@testing-library/react-native';
import { colors } from '@/theme/tokens';
import { Avatar } from './avatar';

test('shows the upper-cased first letter and is hidden from accessibility', async () => {
  await render(<Avatar name="damjan" />);
  expect(screen.getByText('D', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('D')).toBeNull();
});

test('md is 34 px and sm is 26 px, with a 1 px border', async () => {
  await render(<Avatar name="Ana" testID="a" />);
  expect(screen.getByTestId('a', { includeHiddenElements: true })).toHaveStyle({
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cardRaised,
  });
  await screen.unmount();
  await render(<Avatar name="Ana" size="sm" testID="a" />);
  expect(screen.getByTestId('a', { includeHiddenElements: true })).toHaveStyle({
    width: 26,
    height: 26,
  });
});

test('dimmed lowers the opacity', async () => {
  await render(<Avatar name="Ana" dimmed testID="a" />);
  expect(screen.getByTestId('a', { includeHiddenElements: true })).toHaveStyle({ opacity: 0.55 });
});
