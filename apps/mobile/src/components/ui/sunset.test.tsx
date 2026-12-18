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

test('draws the sunset gradient behind its children once measured', async () => {
  await render(
    <Sunset testID="s">
      <Text>Hi</Text>
    </Sunset>,
  );
  await fireEvent(screen.getByTestId('s'), 'layout', {
    nativeEvent: { layout: { width: 100, height: 100, x: 0, y: 0 } },
  });
  const gradient = { props: mockGradient.mock.lastCall![0] };
  const { start, end } = anglePoints(120, 100, 100);
  expect(gradient.props.colors).toEqual(['#FF8A4C', '#FF4FA3', '#9B5CFF']);
  expect(gradient.props.locations).toEqual([0, 0.5, 1]);
  expect(gradient.props.start).toEqual(start);
  expect(gradient.props.end).toEqual(end);
  expect(screen.getByText('Hi')).toBeTruthy();
});
