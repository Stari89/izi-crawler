import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { CrawlTitleRow } from './CrawlTitleRow';

jest.mock('expo-router', () => ({ router: { dismissTo: jest.fn(), push: jest.fn() } }));

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

test('member: Back goes to Crawls, SOS opens the SOS route, the name shows', async () => {
  await render(<CrawlTitleRow crawl={crawl} mode="member" />);
  expect(screen.getByText(crawl.name)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
  expect(router.dismissTo).toHaveBeenCalledWith('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'SOS' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/crawl/[crawlId]/sos',
    params: { crawlId: crawl.id },
  });
});

test('member: a long name stays on one line and SOS is still there', async () => {
  const long = { ...crawl, name: "Lenart's 30th birthday pub crawl through the old town" };
  await render(<CrawlTitleRow crawl={long} mode="member" />);
  expect(screen.getByText(long.name).props.numberOfLines).toBe(1);
  expect(screen.getByRole('button', { name: 'SOS' })).toBeTruthy();
});

test('observer: "observing" and the name, nothing to press', async () => {
  await render(<CrawlTitleRow crawl={crawl} mode="observer" />);
  expect(screen.getByText('observing')).toBeTruthy();
  expect(screen.getByText(crawl.name)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
