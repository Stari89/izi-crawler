import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { Skeleton } from './skeleton';

const mockGradient = jest.fn();
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: object) => {
    mockGradient(props);
    return null;
  },
}));

let handler: ((enabled: boolean) => void) | undefined;
const remove = jest.fn();

function mockReduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
    _name: string,
    cb: (enabled: boolean) => void,
  ) => {
    handler = cb;
    return { remove };
  }) as never);
}

beforeEach(() => {
  mockGradient.mockClear();
  remove.mockClear();
  handler = undefined;
});
afterEach(() => jest.restoreAllMocks());

test('shows the shimmer band when reduce motion is off', async () => {
  mockReduceMotion(false);
  await render(<Skeleton />);
  await act(async () => {});
  expect(screen.getByTestId('skeleton-shimmer')).toBeTruthy();
  const props = mockGradient.mock.lastCall![0];
  expect(props.colors).toEqual([
    'transparent',
    'rgba(255, 138, 76, 0.1)',
    'rgba(255, 79, 163, 0.12)',
    'rgba(155, 92, 255, 0.1)',
    'transparent',
  ]);
});

test('has no band when reduce motion is on', async () => {
  mockReduceMotion(true);
  await render(<Skeleton />);
  await waitFor(() => expect(screen.queryByTestId('skeleton-shimmer')).toBeNull());
});

test('drops the band when reduce motion turns on, without a remount', async () => {
  mockReduceMotion(false);
  await render(<Skeleton />);
  await act(async () => {});
  expect(screen.getByTestId('skeleton-shimmer')).toBeTruthy();
  await act(async () => handler!(true));
  expect(screen.queryByTestId('skeleton-shimmer')).toBeNull();
});

test('removes the subscription on unmount', async () => {
  mockReduceMotion(false);
  const { unmount } = await render(<Skeleton />);
  await act(async () => {});
  await unmount();
  expect(remove).toHaveBeenCalled();
});

test('a circle is as wide as it is tall, fully rounded', async () => {
  mockReduceMotion(true);
  await render(<Skeleton shape="circle" width={28} testID="sk" />);
  await act(async () => {});
  expect(screen.getByTestId('sk')).toHaveStyle({
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#221833',
  });
  expect(screen.getByLabelText('Loading')).toBeTruthy();
});

test('shape defaults', async () => {
  mockReduceMotion(true);
  await render(<Skeleton shape="button" testID="sk" />);
  await act(async () => {});
  expect(screen.getByTestId('sk')).toHaveStyle({ height: 46, borderRadius: 14 });
});

test('measures itself for the band', async () => {
  mockReduceMotion(false);
  await render(<Skeleton testID="sk" />);
  await act(async () => {});
  await fireEvent(screen.getByTestId('sk'), 'layout', {
    nativeEvent: { layout: { width: 200, height: 11, x: 0, y: 0 } },
  });
  expect(screen.getByTestId('skeleton-shimmer')).toBeTruthy();
});
