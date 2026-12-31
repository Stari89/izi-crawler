const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MORNING_FROM = 5;
const AFTERNOON_FROM = 12;
const NIGHT_FROM = 17;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

/**
 * The name shown for a crawl that has none: the weekday and the part of the day it started in,
 * such as "Friday night". Morning is from 05:00, afternoon from 12:00, night from 17:00 to 04:59.
 * The hours after midnight belong to the day before, so 01:30 on Saturday is "Friday night".
 *
 * `utcOffsetMinutes` is how far the clock where the name is shown is ahead of UTC at that moment
 * (120 for UTC+2): `-new Date(startedAt).getTimezoneOffset()` on a device.
 */
export function unnamedCrawlName(startedAt: string, utcOffsetMinutes: number): string {
  const local = Date.parse(startedAt) + utcOffsetMinutes * MS_PER_MINUTE;
  if (Number.isNaN(local)) throw new Error(`Not a time: ${startedAt}`);
  const hour = new Date(local).getUTCHours();
  // A day runs from 05:00 to 04:59.
  const weekday = WEEKDAYS[new Date(local - MORNING_FROM * MS_PER_HOUR).getUTCDay()]!;
  const isNight = hour >= NIGHT_FROM || hour < MORNING_FROM;
  const part = isNight ? 'night' : hour >= AFTERNOON_FROM ? 'afternoon' : 'morning';
  return `${weekday} ${part}`;
}
