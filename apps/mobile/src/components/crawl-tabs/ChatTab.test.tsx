import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Platform, StyleSheet } from 'react-native';

import { RISE } from '@/components/ui/tab-bar';
import { ACTIVE_CRAWL_ID, CURRENT_STOP_ID, findCrawl } from '@/sample';

import { ChatTab } from './ChatTab';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));

const keyboardViewProps: Record<string, unknown>[] = [];
jest.mock('react-native/Libraries/Components/Keyboard/KeyboardAvoidingView', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: (props: { children?: React.ReactNode }) => {
      keyboardViewProps.push(props);
      return React.createElement(View, null, props.children);
    },
  };
});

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

test('observers get none of them, and the line "Observers can\'t write in this crawl."', async () => {
  await render(<ChatTab crawl={crawl} mode="observer" />);
  expect(screen.queryByLabelText('Add a photo')).toBeNull();
  expect(screen.queryByPlaceholderText('Message')).toBeNull();
  expect(screen.queryByLabelText('Send')).toBeNull();
  expect(screen.getByText("Observers can't write in this crawl.")).toBeTruthy();
  expect(screen.queryByText('Only members can write.')).toBeNull();
});

test('a long check-in line can shrink and wrap inside the pill', async () => {
  const long = 'Ana checked the crew in at a bar with a very long name that goes on and on · 21:40';
  const withLong = {
    ...crawl,
    chat: [{ id: 'x', kind: 'log' as const, text: long, stopId: CURRENT_STOP_ID }],
  };
  await render(<ChatTab crawl={withLong} mode="member" />);
  const text = StyleSheet.flatten(screen.getByText(long).props.style);
  expect(text.flexShrink).toBe(1);
  const pill = StyleSheet.flatten(screen.getByRole('button', { name: long }).props.style);
  expect(pill.maxWidth).toBe('100%');
});

test("the user's own photo is right-aligned, with no avatar", async () => {
  const mine = {
    ...crawl,
    chat: [{ id: 'p', kind: 'photo' as const, author: 'Damjan', text: 'photo by Damjan' }],
  };
  await render(<ChatTab crawl={mine} mode="member" />);
  const text = screen.getByText('photo by Damjan');
  expect(text).toBeTruthy();
  expect(screen.queryByText('D', { includeHiddenElements: true })).toBeNull();
  let node = text.parent;
  let align;
  while (node && !align) {
    align = StyleSheet.flatten(node.props.style)?.alignSelf;
    node = node.parent;
  }
  expect(align).toBe('flex-end');
});

test("in observer mode the user's name is just another author, on the left", async () => {
  await render(<ChatTab crawl={crawl} mode="observer" />);
  expect(screen.getByText('Damjan')).toBeTruthy();
  expect(screen.getByText('D', { includeHiddenElements: true })).toBeTruthy();
});

describe('on iOS', () => {
  const original = Platform.OS;
  beforeAll(() => {
    Platform.OS = 'ios';
  });
  afterAll(() => {
    Platform.OS = original;
  });

  test('the keyboard view pads and gets a vertical offset', async () => {
    await render(<ChatTab crawl={crawl} mode="member" />);
    const props = keyboardViewProps.at(-1)!;
    expect(props.behavior).toBe('padding');
    expect(typeof props.keyboardVerticalOffset).toBe('number');
  });
});

test('the send button gradient is itself the round shape', async () => {
  await render(<ChatTab crawl={crawl} mode="member" />);
  const fill = StyleSheet.flatten(screen.getByTestId('send-button-fill').props.style);
  expect(fill.width).toBe(38);
  expect(fill.borderRadius).toBe(fill.width / 2);
});
