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
  { group: 'Dev', title: 'All screens', href: '/dev', path: '/dev' },
  { group: 'Dev', title: 'API health', href: '/dev/health', path: '/dev/health' },
];
