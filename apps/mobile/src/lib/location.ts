import * as Location from 'expo-location';

import { isWeb } from '@/theme/platform';

// The only import of expo-location. A location is read only after a press, never when a screen
// opens: `readLocationOnce` may bring up the system's permission prompt.

export type LocationReading =
  { found: true; lat: number; lng: number; accuracyM: number | null } | { found: false };

export type LocationPermission = 'granted' | 'denied' | 'not-asked' | 'unknown';

// How long a read may take before the caller goes on without a location.
export const LOCATION_READ_MS = 5000;
// In a browser the prompt can be left unanswered for ever, and asking there is a read of its
// own. On the phones the system's prompt covers the app until it is answered.
export const LOCATION_ASK_MS = 20000;

// The last known position stands in for a read that got nothing only when it is this new and
// this close, and looking it up gets this long.
export const LAST_KNOWN_MAX_AGE_MS = 60_000;
export const LAST_KNOWN_ACCURACY_M = 100;
export const LAST_KNOWN_MS = 1000;

const NONE: LocationReading = { found: false };

const isCoordinate = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;

function toReading(position: Location.LocationObject | null): LocationReading {
  if (!position) return NONE;
  const { latitude, longitude, accuracy } = position.coords;
  if (!isCoordinate(latitude, 90) || !isCoordinate(longitude, 180)) return NONE;
  const isAccuracy = typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0;
  return { found: true, lat: latitude, lng: longitude, accuracyM: isAccuracy ? accuracy : null };
}

// Null when the time is up or the work failed. The work itself is not stopped: its answer is
// dropped.
function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), Math.max(0, ms));
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

// Async, so that a read that throws is a failed read like any other.
const current = async (accuracy: Location.Accuracy) =>
  Location.getCurrentPositionAsync({
    accuracy,
    // Android would otherwise bring up a second dialog, to change the phone's location
    // settings, which stays on the screen after the time is up and the check-in is made.
    mayShowUserSettingsDialog: false,
    // A browser would otherwise answer with a position it kept, however old (the library asks
    // it for one of any age). The phones' libraries take no such option and read afresh.
    ...(isWeb ? { maximumAge: LAST_KNOWN_MAX_AGE_MS } : {}),
  } as Location.LocationOptions);

// Asks for the permission if it was not given yet, then reads where the device is: the current
// position, given LOCATION_READ_MS, else the last known one if it is fresh. Never rejects and
// never waits for ever: with no permission, no fix in time or any failure there is no location.
export async function readLocationOnce(): Promise<LocationReading> {
  try {
    const ask = Location.requestForegroundPermissionsAsync();
    const permission = isWeb ? await within(ask, LOCATION_ASK_MS) : await ask;
    if (!permission?.granted) return NONE;
    const until = Date.now() + LOCATION_READ_MS;
    // A phone with its network location switched off refuses the balanced read at once: the
    // satellites alone get what is left of the time.
    const found =
      (await within(current(Location.Accuracy.Balanced), until - Date.now())) ??
      (await within(current(Location.Accuracy.High), until - Date.now()));
    if (found) return toReading(found);
    // Only a position the phone had a moment ago, and a close one: an older one is where the
    // person was, not where they stand, and the pin would stay there for the whole crew.
    return toReading(
      await within(
        Location.getLastKnownPositionAsync({
          maxAge: LAST_KNOWN_MAX_AGE_MS,
          requiredAccuracy: LAST_KNOWN_ACCURACY_M,
        }),
        LAST_KNOWN_MS,
      ),
    );
  } catch {
    return NONE;
  }
}

// What the app may do now, without asking: nothing is shown to the person.
export async function locationPermission(): Promise<LocationPermission> {
  try {
    const permission = await within(Location.getForegroundPermissionsAsync(), LOCATION_READ_MS);
    if (!permission) return 'unknown';
    if (permission.granted) return 'granted';
    // Refused, but the system would still ask (Android after one refusal): the press brings
    // the prompt up again, so this is not yet "may not".
    // A browser never asks again once it was refused, whatever the library says of it.
    const isFinal = isWeb
      ? permission.status === Location.PermissionStatus.DENIED
      : !permission.canAskAgain;
    return isFinal ? 'denied' : 'not-asked';
  } catch {
    return 'unknown';
  }
}
