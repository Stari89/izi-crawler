import { counter } from './counter';
import { empty } from './empty';
import { nameRefused } from './name-refused';
import { nameWaiting } from './name-waiting';
import { named } from './named';
import type { Fixture } from './types';

// The build with fixtures off must not contain the marker (see open.ts). open.ts reads it from
// this export, so the fixtures cannot be in a bundle without it.
export const fixtureLibrary: {
  readonly marker: string;
  readonly fixtures: Readonly<Record<string, Fixture>>;
} = {
  marker: 'izi-fixture-marker',
  fixtures: {
    empty,
    counter,
    named,
    'name-waiting': nameWaiting,
    'name-refused': nameRefused,
  },
};
