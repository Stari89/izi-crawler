import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ACTIVE_CRAWL_ID, PAST_CRAWL_ID, PLANNED_CRAWL_ID, findCrawl } from '@/sample';

import { CrawlIntroCard } from './CrawlIntroCard';

jest.mock('./ui/sunset', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    Sunset: ({ children, ...p }: { children?: React.ReactNode }) =>
      React.createElement(View, { ...p, testID: 'sunset' }, children),
  };
});

test('an active crawl shows Live now, the dot, the name and who started it', async () => {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  await render(<CrawlIntroCard crawl={crawl} />);
  expect(screen.getByText('Live now')).toBeTruthy();
  expect(screen.getByTestId('live-dot')).toBeTruthy();
  expect(screen.getByText(crawl.name)).toBeTruthy();
  expect(
    screen.getByText(`Started by ${crawl.admin} · ${crawl.members.length} members`),
  ).toBeTruthy();
});

test('a planned crawl shows Planned with its date and no live dot', async () => {
  const crawl = findCrawl(PLANNED_CRAWL_ID)!;
  await render(<CrawlIntroCard crawl={crawl} />);
  expect(screen.getByText(`Planned · ${crawl.when}`)).toBeTruthy();
  expect(screen.queryByTestId('live-dot')).toBeNull();
});

test('a long name is cut at two lines', async () => {
  const crawl = { ...findCrawl(ACTIVE_CRAWL_ID)!, name: 'x'.repeat(200) };
  await render(<CrawlIntroCard crawl={crawl} />);
  expect(screen.getByText(crawl.name).props.numberOfLines).toBe(2);
});

test('an ended crawl shows Ended and no live dot', async () => {
  const crawl = findCrawl(PAST_CRAWL_ID)!;
  await render(<CrawlIntroCard crawl={crawl} />);
  expect(screen.getByText('Ended')).toBeTruthy();
  expect(screen.queryByTestId('live-dot')).toBeNull();
});

test('children render inside the card', async () => {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  await render(
    <CrawlIntroCard crawl={crawl}>
      <Text>inside</Text>
    </CrawlIntroCard>,
  );
  expect(screen.getByText('inside')).toBeTruthy();
});
