import { CLOCK_TOLERANCE_SECONDS } from '@izi-crawler/shared';

/**
 * The time an action happened, by the server's clock. A device whose clock is off by more than
 * the tolerance (its `sentAt` against the server's now) has its time shifted by that difference.
 * The result is never after the server's now.
 */
export function correctTime(happenedAt: Date, sentAt: Date, serverNow: Date): Date {
  const offset = serverNow.getTime() - sentAt.getTime();
  const shifted =
    Math.abs(offset) > CLOCK_TOLERANCE_SECONDS * 1000
      ? happenedAt.getTime() + offset
      : happenedAt.getTime();
  return new Date(Math.min(shifted, serverNow.getTime()));
}
