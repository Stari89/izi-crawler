import type { Href } from 'expo-router';

export type ScreenEntry = {
  group: string;
  title: string;
  // What the dev list links to.
  href: Href;
  // The route pattern without groups, for example /crawl/[crawlId]/stop/[stopId].
  path: string;
};

export const screenList: ScreenEntry[] = [
  { group: 'Entry', title: 'Welcome', href: '/', path: '/' },
  { group: 'Entry', title: 'Sign in', href: '/sign-in', path: '/sign-in' },
  { group: 'Home', title: 'Crawls', href: '/crawls', path: '/crawls' },
  { group: 'Home', title: 'Routes', href: '/routes', path: '/routes' },
  { group: 'Home', title: 'Plus button', href: '/new', path: '/new' },
  { group: 'Profile', title: 'Profile', href: '/profile', path: '/profile' },
  { group: 'Dev', title: 'All screens', href: '/dev', path: '/dev' },
  { group: 'Dev', title: 'API health', href: '/dev/health', path: '/dev/health' },
];
