import { render, screen } from '@testing-library/react-native';
import { Text } from './text';

test('label variant uses JetBrains Mono 500', async () => {
  await render(<Text variant="label">Hi</Text>);
  expect(screen.getByText('Hi')).toHaveStyle({ fontFamily: 'JetBrainsMono_500Medium' });
});

test('defaults to the body variant', async () => {
  await render(<Text>Hi</Text>);
  expect(screen.getByText('Hi')).toHaveStyle({ fontFamily: 'Inter_400Regular', fontSize: 15 });
});
