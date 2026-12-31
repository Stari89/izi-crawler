import { render, screen } from '@testing-library/react-native';

import { CrawlTitleRow } from '@/components/CrawlTitleRow';
import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { ChatTab } from './ChatTab';
import { CrewTab } from './CrewTab';
import { MapTab } from './MapTab';
import { StopsTab } from './StopsTab';

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

// The shared parts the observer screens reuse. The observer flows are in test/flows-observer.
test('the title row shows the name and "observing", with nothing to press', async () => {
  await render(<CrawlTitleRow name={crawl.name} mode="observer" />);
  expect(screen.getByText('observing')).toBeTruthy();
  expect(screen.getByText(crawl.name)).toBeTruthy();
  expect(screen.queryByText('SOS')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('the Map tab has no Check in', async () => {
  await render(<MapTab crawl={crawl} mode="observer" />);
  expect(screen.queryByText('Check in')).toBeNull();
});

test('the Stops tab has no Check in and no Add a stop', async () => {
  await render(<StopsTab crawl={crawl} mode="observer" />);
  expect(screen.queryByText('Check in')).toBeNull();
  expect(screen.queryByText('Add a stop')).toBeNull();
});

test('the Chat tab replaces the message field with a line', async () => {
  await render(<ChatTab crawl={crawl} mode="observer" />);
  expect(screen.getByText("Observers can't write in this crawl.")).toBeTruthy();
  expect(screen.queryByPlaceholderText('Message')).toBeNull();
});

test('the Crew tab has no Invite, heading home, settings or location toggle', async () => {
  await render(<CrewTab crawl={crawl} mode="observer" />);
  expect(screen.queryByText('Invite')).toBeNull();
  expect(screen.queryByText("I'm heading home")).toBeNull();
  expect(screen.queryByText('Crawl settings')).toBeNull();
  expect(screen.queryByLabelText('Crawl settings')).toBeNull();
  expect(screen.queryByText('Share my location')).toBeNull();
});
