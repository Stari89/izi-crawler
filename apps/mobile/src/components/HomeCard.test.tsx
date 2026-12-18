import { fireEvent, render, screen } from '@testing-library/react-native';

import { HomeCard } from './HomeCard';

jest.mock('./ui/sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

test('active shows the live label, the crew line and goes back to the crawl', async () => {
  const onBack = jest.fn();
  await render(<HomeCard state="active" name="Friday crawl" line="3 of 4 here" onBack={onBack} />);
  expect(screen.getByText('Live now')).toBeTruthy();
  expect(screen.getByText('Friday crawl')).toBeTruthy();
  expect(screen.getByText('3 of 4 here')).toBeTruthy();
  expect(screen.getByTestId('live-dot')).toBeTruthy();
  await fireEvent.press(screen.getByText('Back to crawl'));
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('today for the admin has Start the crawl and Open', async () => {
  const onStart = jest.fn();
  const onOpen = jest.fn();
  await render(
    <HomeCard
      state="today"
      name="Friday crawl"
      time="20:00"
      line="4 going"
      isAdmin
      onStart={onStart}
      onOpen={onOpen}
    />,
  );
  expect(screen.getByText('Today · 20:00')).toBeTruthy();
  expect(screen.queryByTestId('live-dot')).toBeNull();
  await fireEvent.press(screen.getByText('Start the crawl'));
  expect(onStart).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Open'));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test('today for a member has only Open', async () => {
  const onOpen = jest.fn();
  await render(
    <HomeCard
      state="today"
      name="Friday crawl"
      time="20:00"
      line="4 going"
      isAdmin={false}
      onStart={jest.fn()}
      onOpen={onOpen}
    />,
  );
  expect(screen.queryByText('Start the crawl')).toBeNull();
  await fireEvent.press(screen.getByText('Open'));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test('idle invites to start a crawl', async () => {
  const onStart = jest.fn();
  await render(<HomeCard state="idle" onStart={onStart} />);
  expect(screen.getByText('Tonight')).toBeTruthy();
  expect(screen.getByText('Going out?')).toBeTruthy();
  expect(screen.getByText('Start now and invite the crew on the way.')).toBeTruthy();
  await fireEvent.press(screen.getByText('Start a crawl'));
  expect(onStart).toHaveBeenCalledTimes(1);
});
