import { counter } from './counter';
import {
  crewAdmin,
  crewMember,
  endedCrawl,
  inACrawl,
  joinDeclined,
  leftCrawl,
  leftStops,
  pastStops,
  removed,
  startedOffline,
  startRefused,
  stops,
  stopsAdmin,
  stopsWaiting,
  waitingToJoin,
} from './crawl-fixtures';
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
    'in-a-crawl': inACrawl,
    'crew-admin': crewAdmin,
    'crew-member': crewMember,
    'started-offline': startedOffline,
    'start-refused': startRefused,
    'ended-crawl': endedCrawl,
    'waiting-to-join': waitingToJoin,
    'join-declined': joinDeclined,
    'left-crawl': leftCrawl,
    removed,
    stops,
    'stops-admin': stopsAdmin,
    'stops-waiting': stopsWaiting,
    'past-stops': pastStops,
    'left-stops': leftStops,
  },
};
