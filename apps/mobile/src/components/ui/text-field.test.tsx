import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { fonts } from '@/theme/tokens';
import { TextField } from './text-field';

test('renders the label and the placeholder', async () => {
  await render(<TextField label="Your name" placeholder="Type here" />);
  expect(screen.getByText('Your name')).toBeTruthy();
  expect(screen.getByPlaceholderText('Type here')).toBeTruthy();
});

test('the sunset focus ring shows on focus and goes on blur', async () => {
  await render(<TextField placeholder="Type here" />);
  const input = screen.getByPlaceholderText('Type here');
  expect(screen.queryByTestId('text-field-focus-ring')).toBeNull();
  await fireEvent(input, 'focus');
  expect(screen.getByTestId('text-field-focus-ring')).toBeTruthy();
  await fireEvent(input, 'blur');
  expect(screen.queryByTestId('text-field-focus-ring')).toBeNull();
});

test('the focus ring works on the code variant and the input stays mounted', async () => {
  await render(<TextField placeholder="Code" variant="code" />);
  const input = screen.getByPlaceholderText('Code');
  await fireEvent(input, 'focus');
  expect(screen.getByTestId('text-field-focus-ring')).toBeTruthy();
  expect(screen.getByPlaceholderText('Code')).toBe(input);
});

test("the caller's onFocus and onBlur are called", async () => {
  const onFocus = jest.fn();
  const onBlur = jest.fn();
  await render(<TextField placeholder="Type here" onFocus={onFocus} onBlur={onBlur} />);
  const input = screen.getByPlaceholderText('Type here');
  await fireEvent(input, 'focus');
  await fireEvent(input, 'blur');
  expect(onFocus).toHaveBeenCalledTimes(1);
  expect(onBlur).toHaveBeenCalledTimes(1);
});

test('the code variant uses the label font, centred', async () => {
  await render(<TextField placeholder="Code" variant="code" />);
  const input = screen.getByPlaceholderText('Code');
  expect(input).toHaveStyle({ fontFamily: fonts.label, textAlign: 'center' });
  expect(input.props.autoCapitalize).toBe('characters');
  expect(input.props.autoCorrect).toBe(false);
});

test('the label is the input accessibility label', async () => {
  await render(<TextField label="Your name" />);
  expect(screen.getByLabelText('Your name')).toBeTruthy();
});

test("the caller's accessibilityLabel wins over the label", async () => {
  await render(<TextField label="Your name" accessibilityLabel="Full name" />);
  expect(screen.getByLabelText('Full name')).toBeTruthy();
  expect(screen.queryByLabelText('Your name')).toBeNull();
});

test('draws the leading element inside the field', async () => {
  await render(<TextField placeholder="Search" leading={<Text>lead</Text>} />);
  expect(screen.getByText('lead')).toBeTruthy();
});
