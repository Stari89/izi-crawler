import { fireEvent, render, screen } from '@testing-library/react-native';

import { HomeHeader } from './HomeHeader';

test('shows the title as a heading and the profile avatar', async () => {
  const onProfilePress = jest.fn();
  await render(<HomeHeader title="Crawls" initial="D" onProfilePress={onProfilePress} />);
  expect(screen.getByRole('heading', { name: 'Crawls' })).toBeTruthy();
  const avatar = screen.getByLabelText('Profile');
  expect(avatar).toHaveTextContent('D');
  await fireEvent.press(avatar);
  expect(onProfilePress).toHaveBeenCalledTimes(1);
});

test('shows a person icon before there is a name', async () => {
  await render(<HomeHeader title="Crawls" initial={null} onProfilePress={() => {}} />);
  expect(screen.getByTestId('profile-icon')).toBeTruthy();
  expect(screen.getByLabelText('Profile')).toHaveTextContent('');
});
