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
