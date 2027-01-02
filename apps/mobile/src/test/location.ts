// The stand-in for expo-location under Jest (see setup.ts). A test sets what the device would
// answer; between tests it is back to "never asked, and asking refuses".

type Position = { lat: number; lng: number; accuracyM: number | null };

// What one read of the current position answers: a position, a failure, nothing ever, or
// whatever the test's own promise does (a read that is still in flight until the test ends it).
export type LocationRead = Position | 'fails' | 'never' | Promise<Position>;

type Accuracy = 'balanced' | 'high';

const ACCURACY = { Balanced: 3, High: 4 } as const;
const NAMES: Record<number, Accuracy> = {
  [ACCURACY.Balanced]: 'balanced',
  [ACCURACY.High]: 'high',
};

type State = {
  // What asking for the permission answers.
  grants: boolean;
  // Whether the permission was given before the test began.
  granted: boolean;
  asked: number;
  // The current position; null is "no fix": the read never answers.
  position: Position | null;
  lastKnown: Position | null;
  // Whether the system would ask once more after a refusal (Android after the first one).
  asksAgain: boolean;
  // What a read of one accuracy answers, where a test said so: it wins over `position`.
  reads: Partial<Record<Accuracy, LocationRead>>;
  // The options each read of the current position was made with, and each look for the last
  // known one.
  readOptions: unknown[];
  lastKnownOptions: unknown[];
};

const fresh = (): State => ({
  grants: false,
  granted: false,
  asked: 0,
  position: null,
  lastKnown: null,
  asksAgain: false,
  reads: {},
  readOptions: [],
  lastKnownOptions: [],
});

let state = fresh();

export function resetLocation(): void {
  state = fresh();
}

// The device gives the permission when asked and is at this position.
export function mockLocation(position: Position | null, lastKnown: Position | null = null): void {
  state = { ...state, grants: true, position, lastKnown };
}

// The device gives the permission when asked, and a read of this accuracy answers this. A read
// of the other accuracy answers as `mockLocation` said (nothing ever, when it said nothing).
export function mockLocationRead(accuracy: Accuracy, answer: LocationRead): void {
  state = { ...state, grants: true, reads: { ...state.reads, [accuracy]: answer } };
}

export function mockLocationRefused({ asksAgain = false } = {}): void {
  state = { ...fresh(), asked: state.asked, asksAgain };
}

// How often the permission was asked for.
export const locationAsks = (): number => state.asked;

// The options of every read of the current position so far, in order.
export const locationReads = (): unknown[] => [...state.readOptions];

// The options of every look for the last known position so far, in order.
export const lastKnownAsks = (): unknown[] => [...state.lastKnownOptions];

const toObject = ({ lat, lng, accuracyM }: Position) => ({
  coords: { latitude: lat, longitude: lng, accuracy: accuracyM },
  timestamp: 0,
});

const never = () => new Promise<never>(() => undefined);

export function expoLocationMock() {
  const permission = () => ({
    granted: state.granted,
    status: state.granted ? 'granted' : state.asked > 0 ? 'denied' : 'undetermined',
    canAskAgain: !state.granted && (state.asked === 0 || state.asksAgain),
  });
  return {
    Accuracy: ACCURACY,
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
    getForegroundPermissionsAsync: async () => permission(),
    requestForegroundPermissionsAsync: async () => {
      state.asked += 1;
      state.granted = state.grants;
      return permission();
    },
    getCurrentPositionAsync: (options?: { accuracy?: number }) => {
      state.readOptions.push(options);
      const said = state.reads[NAMES[options?.accuracy ?? ACCURACY.Balanced] ?? 'balanced'];
      if (said === 'fails') return Promise.reject(new Error('The location is switched off'));
      if (said === 'never') return never();
      if (said instanceof Promise) return said.then(toObject);
      const position = said ?? state.position;
      return position ? Promise.resolve(toObject(position)) : never();
    },
    getLastKnownPositionAsync: async (options?: unknown) => {
      state.lastKnownOptions.push(options);
      return state.lastKnown ? toObject(state.lastKnown) : null;
    },
  };
}
