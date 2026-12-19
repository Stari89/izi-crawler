import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, Animated } from 'react-native';

import { BLOBS, WelcomeGlow } from './WelcomeGlow';

const stop = jest.fn();
const start = jest.fn();

beforeEach(() => {
  jest.restoreAllMocks();
  stop.mockClear();
  start.mockClear();
  jest
    .spyOn(Animated, 'loop')
    .mockImplementation(() => ({ start, stop, reset: jest.fn() }) as never);
});

function reduceMotion(value: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(value);
}

test('renders the glow, ignoring touches, with three blobs', async () => {
  reduceMotion(true);
  await render(<WelcomeGlow />);
  expect(screen.getByTestId('welcome-glow').props.pointerEvents).toBe('none');
  expect(screen.getAllByTestId('welcome-glow-blob')).toHaveLength(3);
  expect(BLOBS).toHaveLength(3);
});

test('does not loop when reduce motion is on', async () => {
  reduceMotion(true);
  await render(<WelcomeGlow />);
  await act(async () => {});
  expect(Animated.loop).not.toHaveBeenCalled();
});

test('loops each blob when reduce motion is off, and stops them on unmount', async () => {
  reduceMotion(false);
  const view = await render(<WelcomeGlow />);
  await waitFor(() => expect(Animated.loop).toHaveBeenCalledTimes(3));
  expect(start).toHaveBeenCalledTimes(3);
  await view.unmount();
  expect(stop).toHaveBeenCalledTimes(3);
});

test('a reduceMotionChanged event stops and starts the loops, and unmount removes the listener', async () => {
  reduceMotion(false);
  const remove = jest.fn();
  let listener: (reduced: boolean) => void = () => {};
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
    _event: string,
    handler: (reduced: boolean) => void,
  ) => {
    listener = handler;
    return { remove };
  }) as never);
  const view = await render(<WelcomeGlow />);
  await waitFor(() => expect(Animated.loop).toHaveBeenCalledTimes(3));
  await act(async () => listener(true));
  expect(stop).toHaveBeenCalledTimes(3);
  await act(async () => listener(false));
  expect(Animated.loop).toHaveBeenCalledTimes(6);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

test('an event that arrives before the pending check wins', async () => {
  let resolve: (value: boolean) => void = () => {};
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockReturnValue(new Promise<boolean>((r) => (resolve = r)));
  let listener: (reduced: boolean) => void = () => {};
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
    _event: string,
    handler: (reduced: boolean) => void,
  ) => {
    listener = handler;
    return { remove: jest.fn() };
  }) as never);
  await render(<WelcomeGlow />);
  await act(async () => listener(true));
  await act(async () => resolve(false));
  expect(Animated.loop).not.toHaveBeenCalled();
});

test('a rejected reduce-motion check does not throw', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockRejectedValue(new Error('no'));
  await render(<WelcomeGlow />);
  await act(async () => {});
  expect(Animated.loop).not.toHaveBeenCalled();
});

test('the blobs drift over 9, 11 and 13 seconds', () => {
  expect(BLOBS.map((blob) => blob.duration)).toEqual([9000, 11000, 13000]);
});
