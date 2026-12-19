import { render, screen } from '@testing-library/react-native';
import { Divider } from './divider';

test('renders its label', async () => {
  await render(<Divider label="or" />);
  expect(screen.getByText('or')).toBeTruthy();
});
