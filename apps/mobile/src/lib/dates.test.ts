import { formatDay } from './dates';

test('formatDay gives the weekday, the day and the month on the device clock', () => {
  // Noon on the device's own clock, whatever its time zone.
  expect(formatDay(new Date(2026, 11, 12, 12, 0).toISOString())).toBe('Sat 12 Dec');
  expect(formatDay(new Date(2027, 0, 1, 12, 0).toISOString())).toBe('Fri 1 Jan');
});
