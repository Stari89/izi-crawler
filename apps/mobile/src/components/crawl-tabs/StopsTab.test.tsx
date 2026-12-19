import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { ACTIVE_CRAWL_ID, CURRENT_STOP_ID, findCrawl } from '@/sample';

import { StopsTab } from './StopsTab';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

test('member: one Check in on the next stop, Add a stop, and a Directions link per stop ahead', async () => {
  await render(<StopsTab crawl={crawl} mode="member" />);
  expect(screen.getByText('Stops · 2 of 5')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Check in at / })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Check in at Kavarna Rog' })).toBeTruthy();
  expect(screen.getByText('Add a stop')).toBeTruthy();
  expect(screen.getAllByRole('link', { name: 'Directions' })).toHaveLength(3);
});

test('pressing a stop that was reached opens it; a stop ahead does not open', async () => {
  await render(<StopsTab crawl={crawl} mode="member" />);
  await fireEvent.press(screen.getByText('Lajbah'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/crawl/[crawlId]/stop/[stopId]',
    params: { crawlId: crawl.id, stopId: CURRENT_STOP_ID },
  });
  (router.push as jest.Mock).mockClear();
  await fireEvent.press(screen.getByText('Metelkova'));
  expect(router.push).not.toHaveBeenCalled();
});

test('Add a stop opens Pick a place', async () => {
  await render(<StopsTab crawl={crawl} mode="member" />);
  await fireEvent.press(screen.getByText('Add a stop'));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/pick-place',
    params: { crawlId: crawl.id },
  });
});

test('observer: no Check in and no Add a stop, but the stops still show', async () => {
  await render(<StopsTab crawl={crawl} mode="observer" />);
  expect(screen.queryByText('Check in')).toBeNull();
  expect(screen.queryByRole('button', { name: /Check in/ })).toBeNull();
  expect(screen.queryByText('Add a stop')).toBeNull();
  expect(screen.getByText('Kavarna Rog')).toBeTruthy();
});

test('a crawl whose only stop is the current one has no Check in', async () => {
  const only = {
    ...crawl,
    stops: crawl.stops.filter((stop) => stop.id === CURRENT_STOP_ID),
  };
  await render(<StopsTab crawl={only} mode="member" />);
  expect(screen.getByText('Lajbah')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Check in at / })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Directions' })).toBeNull();
});

test('a very long stop name stays on one line', async () => {
  const name = 'A'.repeat(60);
  const long = {
    ...crawl,
    stops: crawl.stops.map((stop) => (stop.id === CURRENT_STOP_ID ? { ...stop, name } : stop)),
  };
  await render(<StopsTab crawl={long} mode="member" />);
  expect(screen.getByText(name).props.numberOfLines).toBe(1);
});
