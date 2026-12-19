import { fireEvent, render, screen } from '@testing-library/react-native';
import { colors } from '@/theme/tokens';
import { Badge, LiveDot, Pill, SosPill } from './pill';

const mockGradient = jest.fn();
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: object) => {
    mockGradient(props);
    return null;
  },
}));

beforeEach(() => mockGradient.mockClear());

test('Badge with 0 renders nothing', async () => {
  await render(<Badge count={0} />);
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.toJSON()).toBeNull();
});

test('Badge shows the count', async () => {
  await render(<Badge count={3} />);
  expect(screen.getByText('3')).toBeTruthy();
});

test('Badge caps at 99+', async () => {
  await render(<Badge count={150} />);
  expect(screen.getByText('99+')).toBeTruthy();
});

test('SosPill is a button named SOS and calls onPress', async () => {
  const onPress = jest.fn();
  await render(<SosPill onPress={onPress} />);
  await fireEvent.press(screen.getByRole('button', { name: 'SOS' }));
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('Pill shows its label', async () => {
  await render(<Pill label="Open" />);
  expect(screen.getByText('Open')).toBeTruthy();
});

test('LiveDot renders', async () => {
  await render(<LiveDot />);
  expect(screen.getByTestId('live-dot')).toBeTruthy();
});

test('Badge and SOS use Inter 700 without a faked fontWeight', async () => {
  await render(
    <>
      <Badge count={3} />
      <SosPill onPress={() => {}} />
    </>,
  );
  for (const t of [screen.getByText('3'), screen.getByText('SOS')]) {
    expect(t).toHaveStyle({ fontFamily: 'Inter_700Bold' });
    expect(t).not.toHaveStyle({ fontWeight: 'bold' });
  }
});

test('the warn pill uses the orange text colour', async () => {
  await render(<Pill label="battery 8%" tone="warn" />);
  expect(screen.getByText('battery 8%')).toHaveStyle({ color: colors.orange });
});

test('the default pill keeps the muted label', async () => {
  await render(<Pill label="admin" />);
  expect(screen.getByText('admin')).not.toHaveStyle({ color: colors.orange });
});

test('SosPill is drawn on the SOS gradient', async () => {
  await render(<SosPill onPress={() => {}} />);
  expect(mockGradient.mock.lastCall![0].colors).toEqual(['#FF4A3D', '#E5173F', '#C2125C']);
});
