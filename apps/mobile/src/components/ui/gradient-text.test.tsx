import { render, screen } from '@testing-library/react-native';
import { fonts } from '@/theme/tokens';
import { GradientText } from './gradient-text';

test('the text is found once and readable once', async () => {
  await render(<GradientText>Create an account</GradientText>);
  expect(screen.getAllByText('Create an account')).toHaveLength(1);
  expect(screen.getAllByText('Create an account', { includeHiddenElements: true })).toHaveLength(2);
});

test('the mask text gets the style font family and size', async () => {
  await render(
    <GradientText style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>Go</GradientText>,
  );
  expect(screen.getByText('Go')).toHaveStyle({ fontFamily: fonts.bodySemibold, fontSize: 14 });
});

test('the container is the one accessible match, labelled with the text', async () => {
  await render(<GradientText>Create an account</GradientText>);
  const matches = screen.getAllByLabelText('Create an account');
  expect(matches).toHaveLength(1);
  expect(matches[0].props.accessibilityRole).toBe('text');
});

test('accessible={false} leaves the container unlabelled', async () => {
  await render(<GradientText accessible={false}>Go</GradientText>);
  expect(screen.queryByLabelText('Go')).toBeNull();
});
