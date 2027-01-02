// The stand-in for expo-location under Jest (see setup.ts). A test sets what the device would
// answer; between tests it is back to "never asked, and asking refuses".

type Position = { lat: number; lng: number; accuracyM: number | null };

type State = {
  // What asking for the permission answers.
  grants: boolean;
  // Whether the permission was given before the test began.
  granted: boolean;
  asked: number;
  // The current position; null is "no fix": the read never answers.
  position: Position | null;
  lastKnown: Position | null;
};

const fresh = (): State => ({
  grants: false,
  granted: false,
  asked: 0,
  position: null,
  lastKnown: null,
});

let state = fresh();

export function resetLocation(): void {
  state = fresh();
}

// The device gives the permission when asked and is at this position.
export function mockLocation(position: Position | null, lastKnown: Position | null = null): void {
  state = { ...state, grants: true, position, lastKnown };
}

export function mockLocationRefused(): void {
  state = { ...fresh(), asked: state.asked };
}

// How often the permission was asked for.
export const locationAsks = (): number => state.asked;

const toObject = ({ lat, lng, accuracyM }: Position) => ({
  coords: { latitude: lat, longitude: lng, accuracy: accuracyM },
  timestamp: 0,
});

export function expoLocationMock() {
  const permission = () => ({
    granted: state.granted,
    status: state.granted ? 'granted' : state.asked > 0 ? 'denied' : 'undetermined',
  });
  return {
    Accuracy: { Balanced: 3, High: 4 },
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
    getForegroundPermissionsAsync: async () => permission(),
    requestForegroundPermissionsAsync: async () => {
      state.asked += 1;
      state.granted = state.grants;
      return permission();
    },
    getCurrentPositionAsync: () =>
      state.position ? Promise.resolve(toObject(state.position)) : new Promise(() => undefined),
    getLastKnownPositionAsync: async () => (state.lastKnown ? toObject(state.lastKnown) : null),
  };
}
