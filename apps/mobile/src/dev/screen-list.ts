import type { Href } from 'expo-router';

import {
  ACTIVE_CRAWL_ID,
  CURRENT_STOP_ID,
  MY_ROUTE_ID,
  PAST_CRAWL_ID,
  PLANNED_CRAWL_ID,
} from '@/sample';

import {
  FIXTURE_CRAWL_ID,
  fixtureCheckInId,
  FIXTURE_INVITE_CODE,
  FIXTURE_MEMBER_ID,
} from './fixture-ids';

export type ScreenEntry = {
  group: string;
  title: string;
  // What the dev list links to.
  href: Href;
  // The route pattern without groups, for example /crawl/[crawlId]/stop/[stopId].
  path: string;
  // Set on a second entry for the same path.
  variant?: string;
  // The screen is of a crawl that only a fixture holds. A build without fixtures has nothing to
  // show there: its dev list leaves the entry out, and the browser test skips it.
  needsFixture?: true;
};

const fixtureCrawl = (
  title: string,
  screen: 'map' | 'stops' | 'chat' | 'crew' | 'settings' | 'invite' | 'past' | 'check-in',
  fixture: string,
  variant: string,
): ScreenEntry => ({
  group: screen === 'past' ? 'After the crawl' : 'Crawl',
  title,
  href: { pathname: `/crawl/[crawlId]/${screen}`, params: { crawlId: FIXTURE_CRAWL_ID, fixture } },
  path: `/crawl/[crawlId]/${screen}`,
  variant,
  needsFixture: true,
});

// The Stop screen of the fixtures' night, or its "Change venue", for the stop that holds the
// check-in with this number.
const fixtureStop = (
  title: string,
  checkIn: number,
  fixture: string,
  variant: string,
  screen: 'stop' | 'venue' = 'stop',
): ScreenEntry => {
  const path =
    screen === 'venue'
      ? ('/crawl/[crawlId]/stop/[stopId]/venue' as const)
      : ('/crawl/[crawlId]/stop/[stopId]' as const);
  return {
    group: fixture === 'past-stops' || fixture === 'left-stops' ? 'After the crawl' : 'Crawl',
    title,
    href: {
      pathname: path,
      params: { crawlId: FIXTURE_CRAWL_ID, stopId: fixtureCheckInId(checkIn), fixture },
    },
    path,
    variant,
    needsFixture: true,
  };
};

// A member's sheet, of Bor in the fixtures' crawl.
const memberSheet = (title: string, fixture: string, variant?: string): ScreenEntry => ({
  group: 'Crawl',
  title,
  href: {
    pathname: '/crawl/[crawlId]/member/[personId]',
    params: { crawlId: FIXTURE_CRAWL_ID, personId: FIXTURE_MEMBER_ID, fixture },
  },
  path: '/crawl/[crawlId]/member/[personId]',
  ...(variant ? { variant } : {}),
  needsFixture: true,
});

// The join page needs a connection to show a crawl, and a fixture has no server: these are the
// states it has without one. A build without fixtures would ask the real server, so they all
// need the fixture.
const joinPage = (title: string, fixture: string, variant?: string): ScreenEntry => ({
  group: 'Join and start',
  title,
  href: { pathname: '/join/[code]', params: { code: FIXTURE_INVITE_CODE, fixture } },
  path: '/join/[code]',
  ...(variant ? { variant } : {}),
  needsFixture: true,
});

export const screenList: ScreenEntry[] = [
  { group: 'Entry', title: 'Sign in', href: '/sign-in', path: '/sign-in' },
  { group: 'Join and start', title: 'Join a crawl', href: '/join', path: '/join' },
  { group: 'Join and start', title: 'Who are you?', href: '/who?fixture=empty', path: '/who' },
  joinPage('Join page (a new install)', 'empty'),
  joinPage('Join page (no server to ask)', 'named', 'no server to ask'),
  joinPage('Join page (asked already)', 'waiting-to-join', 'asked already'),
  joinPage('Join page (in a crawl)', 'in-a-crawl', 'in a crawl'),
  {
    group: 'Join and start',
    title: 'Waiting to be let in',
    href: '/join/waiting?fixture=waiting-to-join',
    path: '/join/waiting',
    needsFixture: true,
  },
  {
    group: 'Join and start',
    title: 'Waiting to be let in (not let in)',
    href: '/join/waiting?fixture=join-declined',
    path: '/join/waiting',
    variant: 'not let in',
    needsFixture: true,
  },
  {
    group: 'Join and start',
    title: 'Location',
    href: { pathname: '/crawl/[crawlId]/location', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/location',
  },
  { group: 'Home', title: 'Crawls', href: '/crawls?fixture=named', path: '/crawls' },
  {
    group: 'Home',
    title: 'Crawls (in a crawl)',
    href: '/crawls?fixture=in-a-crawl',
    path: '/crawls',
    variant: 'in a crawl',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (crawl waiting to send)',
    href: '/crawls?fixture=started-offline',
    path: '/crawls',
    variant: 'crawl waiting to send',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (start not sent)',
    href: '/crawls?fixture=start-refused',
    path: '/crawls',
    variant: 'start not sent',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (crew at a stop)',
    href: '/crawls?fixture=stops',
    path: '/crawls',
    variant: 'crew at a stop',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (a past crawl)',
    href: '/crawls?fixture=ended-crawl',
    path: '/crawls',
    variant: 'a past crawl',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (asked to join)',
    href: '/crawls?fixture=waiting-to-join',
    path: '/crawls',
    variant: 'asked to join',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (not let in)',
    href: '/crawls?fixture=join-declined',
    path: '/crawls',
    variant: 'not let in',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (left a crawl)',
    href: '/crawls?fixture=left-crawl',
    path: '/crawls',
    variant: 'left a crawl',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Crawls (removed from a crawl)',
    href: '/crawls?fixture=removed',
    path: '/crawls',
    variant: 'removed from a crawl',
    needsFixture: true,
  },
  { group: 'Home', title: 'Routes', href: '/routes?fixture=named', path: '/routes' },
  { group: 'Home', title: 'Plus button', href: '/new?fixture=named', path: '/new' },
  {
    group: 'Home',
    title: 'Plus button (in a crawl)',
    href: '/new?fixture=in-a-crawl',
    path: '/new',
    variant: 'in a crawl',
    needsFixture: true,
  },
  {
    group: 'Home',
    title: 'Plus button (asked to join)',
    href: '/new?fixture=waiting-to-join',
    path: '/new',
    variant: 'asked to join',
    needsFixture: true,
  },
  {
    group: 'Routes',
    title: 'Route',
    href: { pathname: '/route/[routeId]', params: { routeId: MY_ROUTE_ID } },
    path: '/route/[routeId]',
  },
  {
    group: 'Routes',
    title: 'Share a route',
    href: { pathname: '/route/[routeId]/share', params: { routeId: MY_ROUTE_ID } },
    path: '/route/[routeId]/share',
  },
  { group: 'Planning', title: 'Plan a crawl', href: '/crawl/plan', path: '/crawl/plan' },
  {
    group: 'Planning',
    title: 'Choose a saved route',
    href: '/crawl/plan/choose-route',
    path: '/crawl/plan/choose-route',
  },
  {
    group: 'Planning',
    title: 'Planned crawl',
    href: { pathname: '/crawl/[crawlId]/planned', params: { crawlId: PLANNED_CRAWL_ID } },
    path: '/crawl/[crawlId]/planned',
  },
  {
    group: 'Planning',
    title: 'Planned crawl settings',
    href: { pathname: '/crawl/[crawlId]/planned/settings', params: { crawlId: PLANNED_CRAWL_ID } },
    path: '/crawl/[crawlId]/planned/settings',
  },
  {
    group: 'Crawl',
    title: 'Map',
    href: { pathname: '/crawl/[crawlId]/map', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/map',
  },
  {
    group: 'Crawl',
    title: 'Stops',
    href: { pathname: '/crawl/[crawlId]/stops', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/stops',
  },
  {
    group: 'Crawl',
    title: 'Chat',
    href: { pathname: '/crawl/[crawlId]/chat', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/chat',
  },
  {
    group: 'Crawl',
    title: 'Crew',
    href: { pathname: '/crawl/[crawlId]/crew', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/crew',
  },
  {
    group: 'Crawl',
    title: 'Heading home',
    href: { pathname: '/crawl/[crawlId]/heading-home', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/heading-home',
  },
  {
    group: 'Crawl',
    title: 'Check in',
    href: { pathname: '/crawl/[crawlId]/check-in', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/check-in',
  },
  { group: 'Crawl', title: 'Pick a place', href: '/pick-place', path: '/pick-place' },
  {
    group: 'Crawl',
    title: 'Stop',
    href: {
      pathname: '/crawl/[crawlId]/stop/[stopId]',
      params: { crawlId: ACTIVE_CRAWL_ID, stopId: CURRENT_STOP_ID },
    },
    path: '/crawl/[crawlId]/stop/[stopId]',
  },
  {
    group: 'Crawl',
    title: 'Crawl settings',
    href: { pathname: '/crawl/[crawlId]/settings', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/settings',
  },
  fixtureCrawl('Map (real crawl)', 'map', 'in-a-crawl', 'real crawl'),
  fixtureCrawl('Map (crew strip)', 'map', 'stops', 'crew strip'),
  fixtureCrawl('Stops (real crawl)', 'stops', 'in-a-crawl', 'real crawl'),
  fixtureCrawl('Stops (three stops)', 'stops', 'stops', 'three stops'),
  fixtureCrawl('Stops (waiting to send)', 'stops', 'stops-waiting', 'waiting to send'),
  fixtureCrawl('Check in (real crawl, no stops)', 'check-in', 'in-a-crawl', 'real crawl, no stops'),
  fixtureCrawl('Check in (real crawl)', 'check-in', 'stops', 'real crawl'),
  {
    group: 'Crawl',
    title: 'Pick a place (real crawl)',
    href: { pathname: '/pick-place', params: { crawlId: FIXTURE_CRAWL_ID, fixture: 'stops' } },
    path: '/pick-place',
    variant: 'real crawl',
    needsFixture: true,
  },
  fixtureStop('Stop (real crawl, a member)', 1, 'stops', 'real crawl'),
  fixtureStop('Stop (real crawl, an admin)', 1, 'stops-admin', 'admin'),
  fixtureStop('Stop (real crawl, the current one)', 7, 'stops-admin', 'current'),
  fixtureStop('Stop (waiting to send)', 9, 'stops-waiting', 'waiting to send'),
  fixtureStop('Change venue', 4, 'stops-admin', 'real crawl', 'venue'),
  fixtureCrawl('Chat (real crawl)', 'chat', 'in-a-crawl', 'real crawl'),
  fixtureCrawl('Chat (crew strip)', 'chat', 'stops', 'crew strip'),
  fixtureCrawl('Crew (real crawl)', 'crew', 'in-a-crawl', 'real crawl'),
  fixtureCrawl('Crew (with the crew)', 'crew', 'stops', 'with the crew'),
  fixtureCrawl('Crawl settings (real crawl)', 'settings', 'in-a-crawl', 'real crawl'),
  fixtureCrawl(
    'Crawl settings (real crawl, waiting to send)',
    'settings',
    'started-offline',
    'real crawl, waiting to send',
  ),
  fixtureCrawl(
    'Crew (real crawl, an admin, two want to join)',
    'crew',
    'crew-admin',
    'real crawl, an admin, two want to join',
  ),
  fixtureCrawl(
    'Crew (real crawl, a member, any member lets in)',
    'crew',
    'crew-member',
    'real crawl, a member, any member lets in',
  ),
  memberSheet("A member's sheet (an admin, on a member)", 'crew-admin'),
  memberSheet("A member's sheet (a member, on an admin)", 'crew-member', 'a member, on an admin'),
  fixtureCrawl('Chat (real crawl, a member)', 'chat', 'crew-member', 'real crawl, a member'),
  fixtureCrawl(
    'Crawl settings (real crawl, a member)',
    'settings',
    'crew-member',
    'real crawl, a member',
  ),
  fixtureCrawl('Invite (real crawl)', 'invite', 'in-a-crawl', 'real crawl'),
  fixtureCrawl(
    'Invite (real crawl, waiting to send)',
    'invite',
    'started-offline',
    'real crawl, waiting to send',
  ),
  {
    group: 'Crawl',
    title: 'Invite',
    href: { pathname: '/crawl/[crawlId]/invite', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/invite',
  },
  {
    group: 'SOS',
    title: 'SOS (sender)',
    href: { pathname: '/crawl/[crawlId]/sos', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/sos',
  },
  {
    group: 'SOS',
    title: 'SOS sent',
    href: { pathname: '/crawl/[crawlId]/sos/sent', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/sos/sent',
  },
  {
    group: 'Outside only',
    title: 'SOS (receiver)',
    href: { pathname: '/crawl/[crawlId]/sos/respond', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/sos/respond',
  },
  {
    group: 'Outside only',
    title: 'Observer: Map',
    href: { pathname: '/observe/[crawlId]/map', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/observe/[crawlId]/map',
  },
  {
    group: 'Outside only',
    title: 'Observer: Stops',
    href: { pathname: '/observe/[crawlId]/stops', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/observe/[crawlId]/stops',
  },
  {
    group: 'Outside only',
    title: 'Observer: Chat',
    href: { pathname: '/observe/[crawlId]/chat', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/observe/[crawlId]/chat',
  },
  {
    group: 'Outside only',
    title: 'Observer: Crew',
    href: { pathname: '/observe/[crawlId]/crew', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/observe/[crawlId]/crew',
  },
  {
    group: 'Outside only',
    title: 'Observer: Stop',
    href: {
      pathname: '/observe/[crawlId]/stop/[stopId]',
      params: { crawlId: ACTIVE_CRAWL_ID, stopId: CURRENT_STOP_ID },
    },
    path: '/observe/[crawlId]/stop/[stopId]',
  },
  {
    group: 'After the crawl',
    title: 'Montage',
    href: { pathname: '/crawl/[crawlId]/montage', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/montage',
  },
  {
    group: 'After the crawl',
    title: 'Past crawl',
    href: { pathname: '/crawl/[crawlId]/past', params: { crawlId: PAST_CRAWL_ID } },
    path: '/crawl/[crawlId]/past',
  },
  fixtureCrawl('Past crawl (real crawl)', 'past', 'ended-crawl', 'real crawl'),
  fixtureCrawl('Past crawl (stops)', 'past', 'past-stops', 'stops'),
  fixtureCrawl('Past crawl (stops, left and still on)', 'past', 'left-stops', 'stops, left'),
  fixtureStop('Stop (past crawl)', 4, 'past-stops', 'past crawl'),
  fixtureStop('Stop (left and still on)', 4, 'left-stops', 'left'),
  fixtureCrawl(
    'Past crawl (real crawl, left and still on)',
    'past',
    'left-crawl',
    'real crawl, left and still on',
  ),
  { group: 'Profile', title: 'Profile', href: '/profile?fixture=named', path: '/profile' },
  {
    group: 'Profile',
    title: 'Profile (no name yet)',
    href: '/profile?fixture=empty',
    path: '/profile',
    variant: 'no name yet',
  },
  {
    group: 'Profile',
    title: 'Profile (name waiting to send)',
    href: '/profile?fixture=name-waiting',
    path: '/profile',
    variant: 'name waiting to send',
  },
  {
    group: 'Profile',
    title: 'Profile (name not sent)',
    href: '/profile?fixture=name-refused',
    path: '/profile',
    variant: 'name not sent',
  },
  { group: 'Dev', title: 'All screens', href: '/dev', path: '/dev' },
  { group: 'Dev', title: 'Components', href: '/dev/components', path: '/dev/components' },
  { group: 'Dev', title: 'API health', href: '/dev/health', path: '/dev/health' },
  { group: 'Dev', title: 'Database', href: '/dev/database', path: '/dev/database' },
  {
    group: 'Dev',
    title: 'Database',
    variant: 'counter fixture',
    href: '/dev/database?fixture=counter',
    path: '/dev/database',
  },
  { group: 'Dev', title: 'Sync', href: '/dev/sync', path: '/dev/sync' },
  // A URL no route matches: the +not-found route.
  { group: 'Dev', title: 'Unknown URL', href: '/no-such-page' as Href, path: '/+not-found' },
];
