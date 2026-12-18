import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { anglePoints } from '@/theme/gradient';
import { Sunset } from './sunset';

const mockGradient = jest.fn();
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: object) => {
    mockGradient(props);
    return null;
  },
}));

beforeEach(() => mockGradient.mockClear());

test('draws the sunset gradient behind its children once measured', async () => {
  await render(
    <Sunset testID="s">
      <Text>Hi</Text>
    </Sunset>,
  );
  const before = mockGradient.mock.lastCall![0];
  expect(before.start).toEqual(anglePoints(120, 1, 1).start);
  expect(before.end).toEqual(anglePoints(120, 1, 1).end);
  await fireEvent(screen.getByTestId('s'), 'layout', {
    nativeEvent: { layout: { width: 200, height: 50, x: 0, y: 0 } },
  });
  const gradient = { props: mockGradient.mock.lastCall![0] };
  const { start, end } = anglePoints(120, 200, 50);
  expect(gradient.props.colors).toEqual(['#FF8A4C', '#FF4FA3', '#9B5CFF']);
  expect(gradient.props.locations).toEqual([0, 0.5, 1]);
  expect(gradient.props.start).toEqual(start);
  expect(gradient.props.end).toEqual(end);
  expect(screen.getByText('Hi')).toBeTruthy();
});

test('clips the gradient to the view by default', async () => {
  await render(<Sunset testID="s" />);
  expect(screen.getByTestId('s')).toHaveStyle({ overflow: 'hidden' });
});
