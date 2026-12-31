import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { resetOnline, setApiReachable, setSystemOnline } from '@/data/online';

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

describe('"Offline"', () => {
  afterEach(resetOnline);

  it('shows beside the title while there is no connection, and goes when it is back', async () => {
    await render(<HomeHeader title="Crawls" initial="D" onProfilePress={() => {}} />);
    expect(screen.queryByText('Offline')).toBeNull();
    await act(() => setSystemOnline(false));
    expect(screen.getByText('Offline')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Crawls' })).toBeTruthy();
    await act(() => setSystemOnline(true));
    expect(screen.queryByText('Offline')).toBeNull();
  });

  it('shows when the API was not reached', async () => {
    await render(<HomeHeader title="Routes" initial={null} onProfilePress={() => {}} />);
    await act(() => setApiReachable(false));
    expect(screen.getByText('Offline')).toBeTruthy();
  });
});
