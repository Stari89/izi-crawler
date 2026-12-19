import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { CrewTab } from './CrewTab';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

test('tags are pills and the status line holds only the status', async () => {
  await render(<CrewTab crawl={crawl} mode="member" />);
  expect(screen.getByText('admin')).toBeTruthy();
  expect(screen.getByText('guest')).toBeTruthy();
  expect(screen.getByText('battery 8%')).toBeTruthy();
  expect(screen.getByText('600 m away')).toBeTruthy();
  expect(screen.queryByText(/ · admin|admin · |battery 8% · /)).toBeNull();
});

test('only members who share their location get a pin button', async () => {
  await render(<CrewTab crawl={crawl} mode="member" />);
  expect(screen.queryByRole('button', { name: 'Show Maja on the map' })).toBeNull();
  expect(screen.getAllByRole('button', { name: /^Show .* on the map$/ })).toHaveLength(4);
});

test('the gear opens Crawl settings and the member has no "Crawl settings" text', async () => {
  await render(<CrewTab crawl={crawl} mode="member" />);
  expect(screen.queryByText('Crawl settings')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl settings' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/crawl/[crawlId]/settings',
    params: { crawlId: crawl.id },
  });
});

test('observer: the crew line and the five members, and nothing to press', async () => {
  await render(<CrewTab crawl={crawl} mode="observer" />);
  expect(screen.getByText(crawl.crewLine)).toBeTruthy();
  expect(screen.getByText('Members · 5')).toBeTruthy();
  for (const member of crawl.members) expect(screen.getByText(member.name)).toBeTruthy();
  expect(screen.queryByText(crawl.fromYouLine!)).toBeNull();
  expect(screen.queryByText('Directions')).toBeNull();
  expect(screen.queryByLabelText('Share my location')).toBeNull();
  expect(screen.queryByText('Invite')).toBeNull();
  expect(screen.queryByLabelText(/^Show .* on the map$/)).toBeNull();
  expect(screen.queryByText("I'm heading home")).toBeNull();
  expect(screen.queryByLabelText('Crawl settings')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
