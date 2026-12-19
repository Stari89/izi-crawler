import { render, screen } from '@testing-library/react-native';
import { Text } from '@/components/ui/text';
import { CardRows } from './CardRows';

test('puts a divider between each two rows', async () => {
  await render(
    <CardRows>
      <Text>One</Text>
      <Text>Two</Text>
      <Text>Three</Text>
    </CardRows>,
  );
  expect(screen.getAllByTestId('card-rows-divider')).toHaveLength(2);
});

test('skips null and false children', async () => {
  await render(
    <CardRows>
      <Text>One</Text>
      {null}
      {false}
    </CardRows>,
  );
  expect(screen.queryAllByTestId('card-rows-divider')).toHaveLength(0);
  expect(screen.getByText('One')).toBeTruthy();
});
