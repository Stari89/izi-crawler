import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import { anglePoints } from '@/theme/gradient';
import { SosFill, Sunset } from './sunset';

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

function gradientStyle() {
  return StyleSheet.flatten(mockGradient.mock.lastCall![0].style);
}

test('gives the gradient the radius minus the border width', async () => {
  await render(<Sunset style={{ width: 38, height: 38, borderRadius: 19, borderWidth: 1 }} />);
  expect(gradientStyle().borderRadius).toBe(18);
});

test('gives the gradient no radius when the view has none', async () => {
  await render(<Sunset style={{ width: 38, height: 38 }} />);
  expect(gradientStyle().borderRadius).toBeUndefined();
});

test('passes per-corner radii through, never below 0', async () => {
  await render(
    <Sunset style={{ borderTopLeftRadius: 16, borderBottomRightRadius: 0, borderWidth: 2 }} />,
  );
  expect(gradientStyle()).toMatchObject({ borderTopLeftRadius: 14, borderBottomRightRadius: 0 });
  expect(gradientStyle().borderTopRightRadius).toBeUndefined();
});

test('SosFill draws the SOS gradient behind its children', async () => {
  await render(
    <SosFill testID="s">
      <Text>Help</Text>
    </SosFill>,
  );
  const props = mockGradient.mock.lastCall![0];
  expect(props.colors).toEqual(['#FF4A3D', '#E5173F', '#C2125C']);
  expect(props.locations).toEqual([0, 0.55, 1]);
  expect(screen.getByText('Help')).toBeTruthy();
});
