import { fireEvent, render, screen } from '@testing-library/react-native';
import { ListRow } from './list-row';

test('renders title and subtitle', async () => {
  await render(<ListRow title="Bar One" subtitle="Ljubljana" onPress={() => {}} />);
  expect(screen.getByText('Bar One')).toBeTruthy();
  expect(screen.getByText('Ljubljana')).toBeTruthy();
});

test('pressing the row by role and name calls onPress', async () => {
  const onPress = jest.fn();
  await render(<ListRow title="Bar One" onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Bar One' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('the title is Inter 600, not the display font', async () => {
  await render(<ListRow title="Bar One" onPress={() => {}} />);
  expect(screen.getByText('Bar One')).toHaveStyle({ fontFamily: 'Inter_600SemiBold' });
});
