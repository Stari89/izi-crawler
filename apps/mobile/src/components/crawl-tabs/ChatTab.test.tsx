import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';

import { RISE } from '@/components/ui/tab-bar';
import { ACTIVE_CRAWL_ID, CURRENT_STOP_ID, findCrawl } from '@/sample';

import { ChatTab } from './ChatTab';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));

const crawl = findCrawl(ACTIVE_CRAWL_ID)!;

test("the user's own message has no name and no avatar letter", async () => {
  await render(<ChatTab crawl={crawl} mode="member" />);
  expect(screen.getByText('ordering, who wants what?')).toBeTruthy();
  expect(screen.queryByText('Damjan')).toBeNull();
  expect(screen.queryByText('D', { includeHiddenElements: true })).toBeNull();
});

test("someone else's message shows the name and an avatar letter", async () => {
  await render(<ChatTab crawl={crawl} mode="member" />);
  expect(screen.getByText('Ana')).toBeTruthy();
  expect(screen.getByText('A', { includeHiddenElements: true })).toBeTruthy();
});

test("an observer's message has an observer pill", async () => {
  await render(<ChatTab crawl={crawl} mode="member" />);
  expect(screen.getByText('Mojca')).toBeTruthy();
  expect(screen.getByText('observer')).toBeTruthy();
});

test('a check-in line opens the stop; a joined line is not a button', async () => {
  const push = router.push as jest.Mock;
  push.mockClear();
  await render(<ChatTab crawl={crawl} mode="member" />);
  const checkIn = screen.getByRole('button', { name: /Ana checked the crew in at Lajbah/ });
  await fireEvent.press(checkIn);
  expect(push).toHaveBeenCalledWith(
    expect.objectContaining({ params: expect.objectContaining({ stopId: CURRENT_STOP_ID }) }),
  );
  expect(screen.queryByRole('button', { name: /Maja joined the crawl/ })).toBeNull();
  expect(screen.getByText('Maja joined the crawl')).toBeTruthy();
});

test('members get the photo button, the message field and Send, lifted above the round button', async () => {
  await render(<ChatTab crawl={crawl} mode="member" />);
  expect(screen.getByLabelText('Add a photo')).toBeTruthy();
  expect(screen.getByPlaceholderText('Message')).toBeTruthy();
  expect(screen.getByLabelText('Send')).toBeTruthy();
  const style = StyleSheet.flatten(screen.getByTestId('composer').props.style);
  expect(style.paddingBottom).toBe(RISE + 8);
});

test("observers get none of them, and the line \"Observers can't write in this crawl.\"", async () => {
  await render(<ChatTab crawl={crawl} mode="observer" />);
  expect(screen.queryByLabelText('Add a photo')).toBeNull();
  expect(screen.queryByPlaceholderText('Message')).toBeNull();
  expect(screen.queryByLabelText('Send')).toBeNull();
  expect(screen.getByText("Observers can't write in this crawl.")).toBeTruthy();
  expect(screen.queryByText('Only members can write.')).toBeNull();
});
