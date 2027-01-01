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

test('waiting shows the crawl, who answers, and opens or cancels', async () => {
  const onOpen = jest.fn();
  const onCancel = jest.fn();
  await render(
    <HomeCard
      state="waiting"
      name="Stag night"
      crawlLine="Started by Bor · 3 members"
      line="Waiting for an admin to let you in"
      onOpen={onOpen}
      onCancel={onCancel}
    />,
  );
  expect(screen.getByText('You asked to join')).toBeTruthy();
  expect(screen.getByText('Stag night')).toBeTruthy();
  expect(screen.getByText('Started by Bor · 3 members')).toBeTruthy();
  expect(screen.getByText('Waiting for an admin to let you in')).toBeTruthy();
  expect(screen.queryByTestId('live-dot')).toBeNull();
  await fireEvent.press(screen.getByText('Open'));
  expect(onOpen).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Cancel'));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('waiting, disabled: Cancel is off with the note, and Open still works', async () => {
  const onOpen = jest.fn();
  const onCancel = jest.fn();
  await render(
    <HomeCard
      state="waiting"
      name="Stag night"
      crawlLine={null}
      line="Waiting for the crew to let you in"
      note="Needs a connection"
      disabled
      onOpen={onOpen}
      onCancel={onCancel}
    />,
  );
  expect(screen.getByText('Needs a connection')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await fireEvent.press(screen.getByText('Cancel'));
  expect(onCancel).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Open'));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test('declined asks again or closes, and both are off when disabled', async () => {
  const onAskAgain = jest.fn();
  const onClose = jest.fn();
  const card = (disabled: boolean) => (
    <HomeCard
      state="declined"
      name="Stag night"
      crawlLine="Started by Bor · 3 members"
      disabled={disabled}
      onAskAgain={onAskAgain}
      onClose={onClose}
    />
  );
  const view = await render(card(false));
  expect(screen.getByText('You were not let in')).toBeTruthy();
  expect(screen.queryByText('Open')).toBeNull();
  await fireEvent.press(screen.getByText('Ask again'));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(onAskAgain).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);

  await view.rerender(card(true));
  expect(screen.getByRole('button', { name: 'Ask again' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  await fireEvent.press(screen.getByText('Ask again'));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(onAskAgain).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});
