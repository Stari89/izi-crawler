import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { resetOnline, setApiReachable, setSystemOnline } from '@/data/online';
import { ACTIVE_CRAWL_ID, findCrawl, setSampleSos } from '@/sample';

import { CrawlTitleRow } from './CrawlTitleRow';

jest.mock('expo-router', () => ({ router: { dismissTo: jest.fn(), push: jest.fn() } }));

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

afterEach(() => {
  resetOnline();
  setSampleSos({ kind: 'off' });
});

test('member: Back goes to Crawls, SOS opens the SOS route, the name shows', async () => {
  const onSos = jest.fn();
  await render(<CrawlTitleRow name={crawl.name} mode="member" onSos={onSos} />);
  expect(screen.getByText(crawl.name)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(router.dismissTo).toHaveBeenCalledWith('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'SOS' }));
  expect(onSos).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Offline')).toBeNull();
});

test('member, a crawl with no SOS yet: no SOS pill and no SOS banner', async () => {
  setSampleSos({ kind: 'theirs', crawlId: crawl.id });
  await render(<CrawlTitleRow name="Friday night" mode="member" />);
  expect(screen.getByText('Friday night')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'SOS' })).toBeNull();
  expect(screen.queryByText(/needs help/i)).toBeNull();
});

test('member: "Offline" shows beside the name while there is no connection, and goes', async () => {
  await render(<CrawlTitleRow name={crawl.name} mode="member" onSos={() => {}} />);
  await act(() => setSystemOnline(false));
  expect(screen.getByText('Offline')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'SOS' })).toBeTruthy();
  await act(() => setSystemOnline(true));
  expect(screen.queryByText('Offline')).toBeNull();
  await act(() => setApiReachable(false));
  expect(screen.getByText('Offline')).toBeTruthy();
});

test('member: a long name stays on one line and SOS is still there', async () => {
  const long = { ...crawl, name: "Lenart's 30th birthday pub crawl through the old town" };
  await act(() => setSystemOnline(false));
  await render(<CrawlTitleRow name={long.name} mode="member" onSos={() => {}} />);
  expect(screen.getByText(long.name).props.numberOfLines).toBe(1);
  expect(screen.getByText('Offline')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'SOS' })).toBeTruthy();
});

test('observer: "observing" and the name, nothing to press', async () => {
  await act(() => setSystemOnline(false));
  await render(<CrawlTitleRow name={crawl.name} mode="observer" />);
  expect(screen.getByText('observing')).toBeTruthy();
  expect(screen.queryByText('Offline')).toBeNull();
  expect(screen.getByText(crawl.name)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
