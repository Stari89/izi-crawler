import * as Location from 'expo-location';

import { locationAsks, mockLocation, mockLocationRefused } from '@/test/location';

import { LOCATION_READ_MS, locationPermission, readLocationOnce } from './location';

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

describe('locationPermission', () => {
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
