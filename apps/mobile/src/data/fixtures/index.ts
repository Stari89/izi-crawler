import { counter } from './counter';
import { empty } from './empty';
import type { Fixture } from './types';

// The build with fixtures off must not contain this string (see open.ts).
export const fixtureMarker = 'izi-fixture-marker';

export const fixtures: Readonly<Record<string, Fixture>> = { empty, counter };
