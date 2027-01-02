import { formatDay, formatDuration, formatTime } from './dates';

test('formatDay gives the weekday, the day and the month on the device clock', () => {
  // Noon on the device's own clock, whatever its time zone.
  expect(formatDay(new Date(2026, 11, 12, 12, 0).toISOString())).toBe('Sat 12 Dec');
  expect(formatDay(new Date(2027, 0, 1, 12, 0).toISOString())).toBe('Fri 1 Jan');
});

test('formatTime gives the hour and the minute on the device clock, two digits each, 24 hours', () => {
  // Times on the device's own clock, whatever its time zone.
  const local = (hour: number, minute: number) =>
    new Date(2026, 11, 12, hour, minute, 59).toISOString();
  expect(formatTime(local(22, 10))).toBe('22:10');
  expect(formatTime(local(9, 5))).toBe('09:05');
  expect(formatTime(local(0, 0))).toBe('00:00');
  expect(formatTime(local(12, 0))).toBe('12:00');
  expect(formatTime(local(23, 59))).toBe('23:59');
});

describe('formatDuration', () => {
  const FROM = '2026-12-31T18:00:00.000Z';
  const after = (minutes: number, seconds = 0) =>
    new Date(Date.parse(FROM) + (minutes * 60 + seconds) * 1000).toISOString();

  it('under an hour is minutes, and whole ones only', () => {
    expect(formatDuration(FROM, after(0))).toBe('0 min');
    expect(formatDuration(FROM, after(0, 59))).toBe('0 min');
    expect(formatDuration(FROM, after(1))).toBe('1 min');
    expect(formatDuration(FROM, after(35, 30))).toBe('35 min');
    expect(formatDuration(FROM, after(59, 59))).toBe('59 min');
  });

  it('from an hour on is hours, with the minutes that are left if any', () => {
    expect(formatDuration(FROM, after(60))).toBe('1 h');
    expect(formatDuration(FROM, after(65))).toBe('1 h 5 min');
    expect(formatDuration(FROM, after(120, 40))).toBe('2 h');
    expect(formatDuration(FROM, after(179))).toBe('2 h 59 min');
    // Past midnight, and past a day: hours go on counting.
    expect(formatDuration(FROM, after(25 * 60 + 1))).toBe('25 h 1 min');
  });

  it('is never less than nothing: the two times may come from two clocks', () => {
    expect(formatDuration(after(10), FROM)).toBe('0 min');
    expect(formatDuration(after(90), FROM)).toBe('0 min');
  });

  it('reads the times, not their spelling: another offset is the same moment', () => {
    expect(formatDuration('2026-12-31T19:00:00+01:00', '2026-12-31T18:35:00.000Z')).toBe('35 min');
  });
});
