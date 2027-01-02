import type { ChangeVenueOutcome, UndoCheckInOutcome } from '@/data/check-in-changes';

import { undoLine, venueLine } from './RealStop';

// What both say when no answer came: the call is not made again by itself.
const UNREACHED =
  'Could not reach the server. If it got through all the same, the stop shows it when you are back online.';

describe('undoLine: what the Stop screen says after "Undo check-in"', () => {
  const lines: Record<UndoCheckInOutcome, string | null> = {
    // Done, and it shows: nothing to say.
    undone: null,
    'undone-unseen': 'The check-in was undone. It shows here after the next sync.',
    gone: 'That check-in was undone already.',
    'not-yours': 'Only whoever checked in, or an admin, can undo a check-in.',
    ended: 'The crawl has ended.',
    'not-found': 'You are no longer in this crawl.',
    'try-again': 'The crawl changed at the same moment. Try again.',
    off: 'There is no server to ask here.',
    unreached: UNREACHED,
    failed: 'The server could not undo it. Try again.',
  };

  it.each(Object.entries(lines) as [UndoCheckInOutcome, string | null][])(
    '%s: %s',
    (outcome, line) => {
      expect(undoLine(outcome)).toBe(line);
    },
  );

  it('says nothing only when the undo is done and shows', () => {
    const silent = Object.entries(lines).filter(([, line]) => line === null);
    expect(silent.map(([outcome]) => outcome)).toEqual(['undone']);
  });
});

describe('venueLine: what "Change venue" says after its press', () => {
  const lines: Record<ChangeVenueOutcome, string | null> = {
    // Done, and it shows: the screen closes.
    changed: null,
    'changed-unseen': 'The venue was changed. It shows here after the next sync.',
    'stop-changed':
      'The stop changed at the same moment, and nothing was moved. Look at it again, then try once more.',
    'too-many':
      'The venues of this crawl were changed too many times. No venue can be changed in this crawl any more.',
    'place-taken': 'This place cannot be used. Choose another place, or another name.',
    'place-waits':
      'Your check-in at that place is not sent yet. The stop can move there once it is.',
    'no-place': 'That place is not there any more. Choose another.',
    'not-yours': 'Only whoever checked in first at this stop, or an admin, can change its venue.',
    ended: 'The crawl has ended.',
    'not-found': 'You are no longer in this crawl.',
    'try-again': 'The crawl changed at the same moment. Try again.',
    off: 'There is no server to ask here.',
    unreached: UNREACHED,
    failed: 'The server could not change the venue. Try again.',
  };

  it.each(Object.entries(lines) as [ChangeVenueOutcome, string | null][])(
    '%s: %s',
    (outcome, line) => {
      expect(venueLine(outcome)).toBe(line);
    },
  );

  it('says nothing only when the change is done and shows', () => {
    const silent = Object.entries(lines).filter(([, line]) => line === null);
    expect(silent.map(([outcome]) => outcome)).toEqual(['changed']);
  });

  // The bound is for the rest of the crawl: a word of "later" or "again" would be a lie.
  it('"too many" promises nothing: no "later", no "again"', () => {
    expect(venueLine('too-many')).not.toMatch(/later|again/i);
  });
});
