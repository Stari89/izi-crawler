import { CRAWL_ID } from '@/sample';

export const screenList = [
  { group: 'Entry', title: 'Welcome', href: '/', path: '/' },
  {
    group: 'Join',
    title: 'Who are you? (signed in)',
    href: { pathname: '/crawl/[crawlId]/who', params: { crawlId: CRAWL_ID, signedIn: '1' } },
    path: '/crawl/[crawlId]/who',
    variant: 'signed in',
  },
];
