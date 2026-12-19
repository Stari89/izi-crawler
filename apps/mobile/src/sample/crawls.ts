import type { Crawl, Member, ObserverKind, Stop } from './types';

export const ACTIVE_CRAWL_ID = 'friday-night';
export const PLANNED_CRAWL_ID = 'birthday-crawl';
export const PAST_CRAWL_ID = 'last-friday';
export const CURRENT_STOP_ID = 'friday-lajbah';
export const NEXT_STOP_ID = 'friday-kavarna-rog';

export const me = { name: 'Damjan', email: 'damjan@example.com' };

export const nearbyVenues = [
  { id: 'venue-kavarna-rog', name: 'Kavarna Rog', distance: '20 m' },
  { id: 'venue-pivnica-union', name: 'Pivnica Union', distance: '90 m' },
  { id: 'venue-lajbah', name: 'Lajbah', distance: '400 m' },
];

const observerKinds: ObserverKind[] = [
  { label: 'Route', on: true },
  { label: 'Check-ins', on: true },
  { label: 'Photos', on: true },
  { label: 'Chat', on: false },
  { label: 'Members', on: true },
  { label: 'Live locations', on: false },
  { label: 'SOS events', on: false },
];

const fridayMembers: Member[] = [
  {
    id: 'friday-damjan',
    name: 'Damjan',
    status: 'with the crew',
    tags: [{ label: 'admin' }],
    sharesLocation: true,
  },
  { id: 'friday-ana', name: 'Ana', status: 'with the crew', sharesLocation: true },
  {
    id: 'friday-luka',
    name: 'Luka',
    status: '600 m away',
    tags: [{ label: 'battery 8%', tone: 'warn' }],
    sharesLocation: true,
  },
  {
    id: 'friday-maja',
    name: 'Maja',
    status: 'not sharing',
    tags: [{ label: 'guest' }],
    sharesLocation: false,
  },
  {
    id: 'friday-nik',
    name: 'Nik',
    status: 'heading home since 23:50',
    away: true,
    sharesLocation: true,
  },
];

const fridayStops: Stop[] = [
  {
    id: 'friday-pivnica-union',
    name: 'Pivnica Union',
    state: 'visited',
    arrivedAt: '20:25',
    duration: '35 min',
    checkedInBy: ['Damjan', 'Ana', 'Luka'],
    madeBy: 'Damjan',
    photoCount: 1,
  },
  {
    id: CURRENT_STOP_ID,
    name: 'Lajbah',
    state: 'current',
    arrivedAt: '21:40',
    duration: '35 min',
    checkedInBy: ['Ana', 'Damjan'],
    madeBy: 'Ana',
    photoCount: 14,
  },
  { id: NEXT_STOP_ID, name: 'Kavarna Rog', state: 'ahead', distance: '400 m' },
  { id: 'friday-metelkova', name: 'Metelkova', state: 'ahead', distance: '1.1 km' },
  { id: 'friday-daktari', name: 'Daktari', state: 'ahead', distance: '1.6 km' },
];

const lastFridayStops: Stop[] = [
  {
    id: 'last-pivnica-union',
    name: 'Pivnica Union',
    state: 'visited',
    arrivedAt: '20:10',
    duration: '40 min',
    checkedInBy: ['Damjan', 'Ana'],
    photoCount: 2,
  },
  {
    id: 'last-lajbah',
    name: 'Lajbah',
    state: 'visited',
    arrivedAt: '20:55',
    duration: '1 h 25 min',
    checkedInBy: ['Damjan', 'Ana', 'Luka'],
    photoCount: 14,
  },
  {
    id: 'last-kavarna-rog',
    name: 'Kavarna Rog',
    state: 'visited',
    arrivedAt: '22:25',
    duration: '40 min',
    checkedInBy: ['Damjan', 'Luka'],
  },
  {
    id: 'last-metelkova',
    name: 'Metelkova',
    state: 'visited',
    arrivedAt: '23:10',
    duration: '50 min',
    checkedInBy: ['Damjan', 'Ana', 'Luka'],
    photoCount: 3,
  },
  {
    id: 'last-daktari',
    name: 'Daktari',
    state: 'visited',
    arrivedAt: '00:05',
    duration: '45 min',
    checkedInBy: ['Damjan', 'Luka'],
  },
  {
    id: 'last-klub-cd',
    name: 'Klub CD',
    state: 'visited',
    arrivedAt: '00:55',
    duration: '1 h',
    checkedInBy: ['Damjan'],
    photoCount: 1,
  },
];

export const crawls: Crawl[] = [
  {
    id: ACTIVE_CRAWL_ID,
    status: 'active',
    name: 'Friday night',
    when: 'Fri 11 Dec, 20:00',
    admin: 'Damjan',
    joinCode: 'K7QM2P',
    members: fridayMembers,
    stops: fridayStops,
    chat: [
      { id: 'chat-1', kind: 'log', text: 'Maja joined the crawl' },
      {
        id: 'chat-2',
        kind: 'log',
        text: 'Ana checked the crew in at Lajbah · 21:40',
        stopId: CURRENT_STOP_ID,
      },
      { id: 'chat-3', kind: 'message', author: 'Ana', text: 'upstairs, by the window' },
      { id: 'chat-4', kind: 'photo', author: 'Luka', text: 'photo by Luka' },
      { id: 'chat-5', kind: 'message', author: 'Damjan', text: 'ordering, who wants what?' },
      { id: 'chat-6', kind: 'log', text: 'Nik is heading home' },
      { id: 'chat-7', kind: 'message', author: 'Luka', text: 'one more round here?' },
      {
        id: 'chat-8',
        kind: 'message',
        author: 'Mojca',
        text: 'have fun, say hi to Ana!',
        observer: true,
      },
    ],
    montage: [
      {
        id: 'montage-1',
        title: 'Stops and distance',
        body: '5 stops · 3.4 km walked · 4 h 20 min',
      },
      { id: 'montage-2', title: 'Longest stop', body: 'Lajbah · 1 h 25 min · 14 photos' },
      {
        id: 'montage-3',
        title: 'That was Friday night',
        body: '11 Dec · Damjan, Ana, Luka, Maja, Nik',
      },
    ],
    crewLine: 'Crew is at Lajbah',
    observerKinds,
    nextLine: '35 min · next: Kavarna Rog, 400 m',
    fromYouLine: '250 m from you · 3 min walk',
    unreadCount: 3,
    sos: {
      sender: 'Luka',
      distanceLine: '350 m away',
      sentLine: 'Sent 2 min ago · 350 m away',
      responderLine: 'responded 1 min ago',
    },
  },
  {
    id: PLANNED_CRAWL_ID,
    status: 'planned',
    name: 'Birthday crawl',
    when: 'Sat 19 Dec, 20:00',
    admin: 'Damjan',
    joinCode: 'B4RT9X',
    members: [
      {
        id: 'birthday-damjan',
        name: 'Damjan',
        status: 'joined',
        tags: [{ label: 'admin' }],
        sharesLocation: false,
      },
      { id: 'birthday-ana', name: 'Ana', status: 'joined', sharesLocation: false },
      { id: 'birthday-luka', name: 'Luka', status: 'joined', sharesLocation: false },
      {
        id: 'birthday-maja',
        name: 'Maja',
        status: 'joined',
        tags: [{ label: 'guest' }],
        sharesLocation: false,
      },
    ],
    stops: [
      { id: 'birthday-pivnica-union', name: 'Pivnica Union', state: 'ahead' },
      { id: 'birthday-lajbah', name: 'Lajbah', state: 'ahead' },
      { id: 'birthday-kavarna-rog', name: 'Kavarna Rog', state: 'ahead' },
      { id: 'birthday-metelkova', name: 'Metelkova', state: 'ahead' },
      { id: 'birthday-daktari', name: 'Daktari', state: 'ahead' },
    ],
    chat: [],
    montage: [],
    crewLine: 'Not started',
    observerKinds,
    nextLine: 'Sat 19 Dec, 20:00 · in 8 days · 4 members',
    routeFrom: 'Old town classic',
  },
  {
    id: PAST_CRAWL_ID,
    status: 'ended',
    name: 'Last Friday',
    when: 'Fri 4 Dec',
    admin: 'Damjan',
    joinCode: 'L5ST4F',
    members: [
      {
        id: 'last-damjan',
        name: 'Damjan',
        status: 'home safe 01:30',
        tags: [{ label: 'admin' }],
        sharesLocation: false,
      },
      { id: 'last-ana', name: 'Ana', status: 'home safe 01:10', sharesLocation: false },
      { id: 'last-luka', name: 'Luka', status: 'home safe 00:50', sharesLocation: false },
    ],
    stops: lastFridayStops,
    chat: [
      {
        id: 'last-chat-1',
        kind: 'log',
        text: 'Ana checked the crew in at Lajbah · 20:55',
        stopId: 'last-lajbah',
      },
      { id: 'last-chat-2', kind: 'message', author: 'Luka', text: 'best crawl of the year' },
    ],
    montage: [
      { id: 'last-montage-1', title: 'Stops and distance', body: '6 stops · 4.1 km walked · 5 h' },
      { id: 'last-montage-2', title: 'Longest stop', body: 'Lajbah · 1 h 25 min · 14 photos' },
      { id: 'last-montage-3', title: 'That was Last Friday', body: '4 Dec · Damjan, Ana, Luka' },
    ],
    crewLine: 'Ended',
    observerKinds,
    nextLine: '4 Dec · 6 stops · 5 h',
  },
];

export function findCrawl(id: string | undefined): Crawl | undefined {
  return crawls.find((crawl) => crawl.id === id);
}

export function findStop(
  crawlId: string | undefined,
  stopId: string | undefined,
): Stop | undefined {
  return findCrawl(crawlId)?.stops.find((stop) => stop.id === stopId);
}

// The line on what observers see of the user's location, for the Location screen and the Crew tab.
export function observersLocationLine(crawl: Crawl): string {
  const sees = crawl.observerKinds.some((kind) => kind.label === 'Live locations' && kind.on);
  return sees ? 'Observers can see locations.' : "Observers can't see locations right now.";
}
