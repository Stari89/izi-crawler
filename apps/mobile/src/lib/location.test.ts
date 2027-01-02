import * as Location from 'expo-location';

import {
  lastKnownAsks,
  locationAsks,
  locationReads,
  mockLocation,
  mockLocationRead,
  mockLocationRefused,
} from '@/test/location';

import {
  LAST_KNOWN_ACCURACY_M,
  LAST_KNOWN_MAX_AGE_MS,
  LAST_KNOWN_MS,
  LOCATION_READ_MS,
  locationPermission,
  type LocationReading,
  readLocationOnce,
} from './location';

// The stand-in for expo-location is set in src/test/setup.ts, which also puts it back to "never
// asked, and asking refuses" after every test.

const LJUBLJANA = { lat: 46.0511, lng: 14.5051, accuracyM: 12 };
const OLDER = { lat: 46.05, lng: 14.5, accuracyM: 80 };

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// Runs the read with the clock in the test's hands: a position that never comes is given up
// after LOCATION_READ_MS.
async function readWithNoFix() {
  jest.useFakeTimers();
  const reading = readLocationOnce();
  await jest.advanceTimersByTimeAsync(LOCATION_READ_MS + 1);
  return reading;
}

describe('readLocationOnce', () => {
  it('asks for the permission and gives the position with its accuracy', async () => {
    mockLocation(LJUBLJANA);
    expect(await readLocationOnce()).toEqual({ found: true, ...LJUBLJANA });
    expect(locationAsks()).toBe(1);
  });

  it('a position with no accuracy is found, with none', async () => {
    mockLocation({ ...LJUBLJANA, accuracyM: null });
    expect(await readLocationOnce()).toEqual({
      found: true,
      lat: LJUBLJANA.lat,
      lng: LJUBLJANA.lng,
      accuracyM: null,
    });
  });

  it('a refused permission is no location, and no position is read', async () => {
    mockLocationRefused();
    const current = jest.spyOn(Location, 'getCurrentPositionAsync');
    const lastKnown = jest.spyOn(Location, 'getLastKnownPositionAsync');
    expect(await readLocationOnce()).toEqual({ found: false });
    expect(locationAsks()).toBe(1);
    expect(current).not.toHaveBeenCalled();
    expect(lastKnown).not.toHaveBeenCalled();
  });

  it('with nothing said about the device, asking refuses', async () => {
    expect(await readLocationOnce()).toEqual({ found: false });
    expect(locationAsks()).toBe(1);
  });

  it('no fix in time: the last known position', async () => {
    mockLocation(null, OLDER);
    expect(await readWithNoFix()).toEqual({ found: true, ...OLDER });
  });

  it('no fix in time and no last known position: no location', async () => {
    mockLocation(null);
    expect(await readWithNoFix()).toEqual({ found: false });
  });

  it('does not wait for the time to be up when the position is there', async () => {
    jest.useFakeTimers();
    mockLocation(LJUBLJANA, OLDER);
    // No timer is advanced: the answer must come without one.
    expect(await readLocationOnce()).toEqual({ found: true, ...LJUBLJANA });
  });

  it('a read that fails falls back to the last known position', async () => {
    mockLocation(LJUBLJANA, OLDER);
    jest.spyOn(Location, 'getCurrentPositionAsync').mockRejectedValue(new Error('switched off'));
    expect(await readLocationOnce()).toEqual({ found: true, ...OLDER });
  });

  it('never rejects: asking that fails, and every read failing, is no location', async () => {
    mockLocation(LJUBLJANA, OLDER);
    jest.spyOn(Location, 'getCurrentPositionAsync').mockRejectedValue(new Error('switched off'));
    jest.spyOn(Location, 'getLastKnownPositionAsync').mockRejectedValue(new Error('none'));
    await expect(readLocationOnce()).resolves.toEqual({ found: false });

    jest
      .spyOn(Location, 'requestForegroundPermissionsAsync')
      .mockRejectedValue(new Error('no such service'));
    await expect(readLocationOnce()).resolves.toEqual({ found: false });

    jest.spyOn(Location, 'requestForegroundPermissionsAsync').mockImplementation(() => {
      throw new Error('thrown at once');
    });
    await expect(readLocationOnce()).resolves.toEqual({ found: false });
  });

  it.each([
    ['a latitude beyond the pole', { lat: 91, lng: 14.5, accuracyM: 5 }],
    ['a longitude beyond the date line', { lat: 46, lng: -180.5, accuracyM: 5 }],
    ['a position that is no number', { lat: Number.NaN, lng: 14.5, accuracyM: 5 }],
  ])('%s is no location', async (_name, position) => {
    mockLocation(position);
    expect(await readLocationOnce()).toEqual({ found: false });
  });

  it('an accuracy that cannot be one is left out, and the position stays', async () => {
    mockLocation({ ...LJUBLJANA, accuracyM: -1 });
    expect(await readLocationOnce()).toEqual({
      found: true,
      lat: LJUBLJANA.lat,
      lng: LJUBLJANA.lng,
      accuracyM: null,
    });
  });
});

// What a promise has answered so far, for a test that holds the clock.
function watch<T>(work: Promise<T>) {
  const seen: { answer?: T } = {};
  void work.then((answer) => {
    seen.answer = answer;
  });
  return seen;
}

describe('readLocationOnce: how the device is asked', () => {
  it('reads with balanced accuracy and never lets Android show its settings dialog', async () => {
    mockLocation(LJUBLJANA);
    await readLocationOnce();
    expect(locationReads()).toEqual([
      { accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: false },
    ]);
    expect(lastKnownAsks()).toEqual([]);
  });

  it('a balanced read that fails is followed by a high one, whose position is the answer', async () => {
    mockLocation(null, OLDER);
    mockLocationRead('balanced', 'fails');
    mockLocationRead('high', LJUBLJANA);
    expect(await readLocationOnce()).toEqual({ found: true, ...LJUBLJANA });
    expect(locationReads()).toEqual([
      { accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: false },
      { accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false },
    ]);
    // The last known position is not looked at when a read answered.
    expect(lastKnownAsks()).toEqual([]);
  });

  it('the high read gets what is left of the time, and then the last known position is used', async () => {
    jest.useFakeTimers();
    mockLocation(null, OLDER);
    mockLocationRead('balanced', 'fails');
    mockLocationRead('high', 'never');
    const seen = watch(readLocationOnce());
    await jest.advanceTimersByTimeAsync(LOCATION_READ_MS - 1);
    expect(seen.answer).toBeUndefined();
    expect(lastKnownAsks()).toEqual([]);
    await jest.advanceTimersByTimeAsync(2);
    expect(seen.answer).toEqual({ found: true, ...OLDER });
  });

  it('asks for a last known position only if it is new and close', async () => {
    mockLocation(null, OLDER);
    expect(await readWithNoFix()).toEqual({ found: true, ...OLDER });
    expect(LAST_KNOWN_MAX_AGE_MS).toBe(60_000);
    expect(LAST_KNOWN_ACCURACY_M).toBe(100);
    expect(lastKnownAsks()).toEqual([
      { maxAge: LAST_KNOWN_MAX_AGE_MS, requiredAccuracy: LAST_KNOWN_ACCURACY_M },
    ]);
  });

  it('gives the look for the last known position its own short time, then goes on with none', async () => {
    jest.useFakeTimers();
    mockLocation(null, OLDER);
    jest.spyOn(Location, 'getLastKnownPositionAsync').mockReturnValue(new Promise(() => undefined));
    const seen = watch<LocationReading>(readLocationOnce());
    await jest.advanceTimersByTimeAsync(LOCATION_READ_MS + 1);
    expect(Location.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(LAST_KNOWN_MS - 2);
    expect(seen.answer).toBeUndefined();
    await jest.advanceTimersByTimeAsync(2);
    expect(seen.answer).toEqual({ found: false });
    expect(LAST_KNOWN_MS).toBeLessThan(LOCATION_READ_MS);
  });
});

describe('locationPermission', () => {
  it('is not yet "may not" after a refusal the system would ask about again', async () => {
    mockLocationRefused({ asksAgain: true });
    expect(await readLocationOnce()).toEqual({ found: false });
    expect(await locationPermission()).toBe('not-asked');
    // The press asks again, and only that.
    expect(locationAsks()).toBe(1);
    await readLocationOnce();
    expect(locationAsks()).toBe(2);
  });

  it('is denied after a refusal the system will not ask about again', async () => {
    mockLocationRefused({ asksAgain: false });
    await readLocationOnce();
    expect(await locationPermission()).toBe('denied');
  });

  it('is unknown after its own time when the device never answers', async () => {
    jest.useFakeTimers();
    jest
      .spyOn(Location, 'getForegroundPermissionsAsync')
      .mockReturnValue(new Promise(() => undefined));
    const seen = watch(locationPermission());
    await jest.advanceTimersByTimeAsync(LOCATION_READ_MS - 1);
    expect(seen.answer).toBeUndefined();
    await jest.advanceTimersByTimeAsync(1);
    expect(seen.answer).toBe('unknown');
  });

  it('says what the app may do, and asks nothing', async () => {
    expect(await locationPermission()).toBe('not-asked');
    mockLocation(LJUBLJANA);
    expect(await locationPermission()).toBe('not-asked');
    expect(locationAsks()).toBe(0);

    await readLocationOnce();
    expect(locationAsks()).toBe(1);
    expect(await locationPermission()).toBe('granted');
    expect(await locationPermission()).toBe('granted');
    expect(locationAsks()).toBe(1);
  });

  it('is denied once asking was refused', async () => {
    await readLocationOnce();
    expect(await locationPermission()).toBe('denied');
    expect(locationAsks()).toBe(1);
  });

  it('is unknown, and does not reject, when the device cannot say', async () => {
    jest.spyOn(Location, 'getForegroundPermissionsAsync').mockRejectedValue(new Error('no'));
    await expect(locationPermission()).resolves.toBe('unknown');
    jest.spyOn(Location, 'getForegroundPermissionsAsync').mockImplementation(() => {
      throw new Error('thrown at once');
    });
    await expect(locationPermission()).resolves.toBe('unknown');
    expect(locationAsks()).toBe(0);
  });
});
