import { fireEvent, render, screen } from '@testing-library/react-native';

import { SosHoldButton } from './SosHoldButton';

test('the button is found by role and name and sends on a long press', async () => {
  const onSend = jest.fn();
  await render(<SosHoldButton onSend={onSend} />);
  expect(screen.getByRole('button', { name: 'Hold to send SOS' })).toBeTruthy();
  await fireEvent(screen.getByText('Hold to send SOS'), 'longPress');
  expect(onSend).toHaveBeenCalledTimes(1);
});

test('holding shows "Keep holding…" and letting go early sends nothing', async () => {
  const onSend = jest.fn();
  await render(<SosHoldButton onSend={onSend} />);
  await fireEvent(screen.getByText('Hold to send SOS'), 'pressIn');
  expect(screen.getByText('Keep holding…')).toBeTruthy();
  await fireEvent(screen.getByText('Keep holding…'), 'pressOut');
  expect(screen.getByText('Hold to send SOS')).toBeTruthy();
  expect(onSend).not.toHaveBeenCalled();
});

test('the ring is there', async () => {
  await render(<SosHoldButton onSend={() => {}} />);
  expect(screen.getByTestId('sos-hold-ring')).toBeTruthy();
});

test('letting go early puts the ring back to empty', async () => {
  await render(<SosHoldButton onSend={() => {}} />);
  const idle = JSON.stringify(screen.toJSON());
  await fireEvent(screen.getByText('Hold to send SOS'), 'pressIn');
  await fireEvent(screen.getByText('Keep holding…'), 'pressOut');
  expect(JSON.stringify(screen.toJSON())).toBe(idle);
});
