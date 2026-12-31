import type { Href } from 'expo-router';

import {
  ACTIVE_CRAWL_ID,
  CURRENT_STOP_ID,
  MY_ROUTE_ID,
  PAST_CRAWL_ID,
  PLANNED_CRAWL_ID,
} from '@/sample';

export type ScreenEntry = {
  group: string;
  title: string;
  // What the dev list links to.
  href: Href;
  // The route pattern without groups, for example /crawl/[crawlId]/stop/[stopId].
  path: string;
  // Set on a second entry for the same path.
  variant?: string;
};

export const screenList: ScreenEntry[] = [
  { group: 'Entry', title: 'Sign in', href: '/sign-in', path: '/sign-in' },
  { group: 'Join and start', title: 'Join a crawl', href: '/join', path: '/join' },
  { group: 'Join and start', title: 'Who are you?', href: '/who?fixture=empty', path: '/who' },
  {
    group: 'Join and start',
    title: 'Who are you? (joining)',
    href: {
      pathname: '/crawl/[crawlId]/who',
      params: { crawlId: ACTIVE_CRAWL_ID, fixture: 'empty' },
    },
    path: '/crawl/[crawlId]/who',
  },
  {
    group: 'Join and start',
    title: 'Who are you? (joining, has a name)',
    href: {
      pathname: '/crawl/[crawlId]/who',
      params: { crawlId: ACTIVE_CRAWL_ID, fixture: 'named' },
    },
    path: '/crawl/[crawlId]/who',
    variant: 'has a name',
  },
  {
    group: 'Join and start',
    title: 'Location',
    href: { pathname: '/crawl/[crawlId]/location', params: { crawlId: ACTIVE_CRAWL_ID } },
    path: '/crawl/[crawlId]/location',
  },
  { group: 'Home', title: 'Crawls', href: '/crawls', path: '/crawls' },
  { group: 'Home', title: 'Routes', href: '/routes', path: '/routes' },
  { group: 'Home', title: 'Plus button', href: '/new', path: '/new' },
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
