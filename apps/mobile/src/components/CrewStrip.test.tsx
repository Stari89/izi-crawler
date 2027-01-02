import { fireEvent, render, screen } from '@testing-library/react-native';

import { ACTIVE_CRAWL_ID, findCrawl } from '@/sample';

import { CrewStrip } from './CrewStrip';

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

test('shows the crew line, the next line and a live dot, and presses through', async () => {
  const onPress = jest.fn();
  await render(<CrewStrip line={crawl.crewLine} detail={crawl.nextLine} onPress={onPress} />);
  expect(screen.getByText(crawl.crewLine)).toBeTruthy();
  expect(screen.getByText(crawl.nextLine)).toBeTruthy();
  expect(screen.getByTestId('live-dot')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button'));
  expect(onPress).toHaveBeenCalledTimes(1);
});
