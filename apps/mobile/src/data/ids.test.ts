import { resetClock, setClock } from './clock';
import { newId, resetIdSource, setIdSource } from './ids';
import { resetRandomSource, setRandomSource } from './random';

afterEach(() => {
  resetClock();
  resetRandomSource();
  resetIdSource();
});

const countingBytes = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => i);

describe('newId', () => {
  it('builds a UUID version 7 from the clock and the random source', () => {
    // Time: 2026-12-21T10:30:00.123Z = 1797849000123 ms since the Unix epoch.
    //   1797849000123 / 2^32 = 418 remainder 2552670395; 418 = 0x01A2
    //   2552670395 / 2^16 = 38950 remainder 43195; 38950 = 0x9826, 43195 = 0xA8BB
    //   so the 48-bit timestamp is 01a2 9826 a8bb (bytes 0 to 5).
    // Layout (RFC 9562 section 5.7), with random bytes 00 01 02 .. 09 filling bytes 6 to 15:
    //   byte 6 = (0x00 & 0x0f) | 0x70 = 0x70  (version 7)
    //   byte 7 = 0x01
    //   byte 8 = (0x02 & 0x3f) | 0x80 = 0x82  (variant bits 10)
    //   bytes 9 to 15 = 03 04 05 06 07 08 09
    // Grouped 8-4-4-4-12: 01a29826-a8bb-7001-8203-040506070809
    setClock(() => new Date('2026-12-21T10:30:00.123Z'));
    setRandomSource(countingBytes);
    expect(newId()).toBe('01a29826-a8bb-7001-8203-040506070809');
  });

  it('sorts IDs made at increasing times in that order', () => {
    setRandomSource(countingBytes);
    setClock(() => new Date('2026-12-21T10:30:00.000Z'));
    const first = newId();
    setClock(() => new Date('2026-12-21T10:30:00.001Z'));
    const second = newId();
    setClock(() => new Date('2027-01-01T00:00:00.000Z'));
    const third = newId();
    expect([third, first, second].sort()).toEqual([first, second, third]);
  });

  it('returns the values of a set ID source in sequence', () => {
    const values = ['a', 'b', 'c'];
    let i = 0;
    setIdSource(() => values[i++]!);
    expect([newId(), newId(), newId()]).toEqual(['a', 'b', 'c']);
  });
});
