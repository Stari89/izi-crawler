import type { SavedRoute } from './types';

export const MY_ROUTE_ID = 'trnovo-round';
export const SHARED_ROUTE_ID = 'siska-tour';
export const PUBLIC_ROUTE_ID = 'old-town-classic';

export const routes: SavedRoute[] = [
  {
    id: MY_ROUTE_ID,
    name: 'Trnovo round',
    author: 'Damjan',
    timesUsed: 0,
    list: 'mine',
    visibility: 'link',
    linkEditable: true,
    stops: [
      { id: 'trnovo-pivnica-union', name: 'Pivnica Union' },
      { id: 'trnovo-lajbah', name: 'Lajbah' },
      { id: 'trnovo-kavarna-rog', name: 'Kavarna Rog' },
      { id: 'trnovo-metelkova', name: 'Metelkova' },
    ],
  },
  {
    id: 'sunday-easy',
    name: 'Sunday easy',
    author: 'Damjan',
    timesUsed: 0,
    list: 'mine',
    visibility: 'only-me',
    linkEditable: false,
    stops: [
      { id: 'sunday-lajbah', name: 'Lajbah' },
      { id: 'sunday-kavarna-rog', name: 'Kavarna Rog' },
      { id: 'sunday-daktari', name: 'Daktari' },
    ],
  },
  {
    id: SHARED_ROUTE_ID,
    name: 'Siska tour',
    author: 'Ana',
    timesUsed: 3,
    list: 'shared',
    visibility: 'link',
    linkEditable: false,
    stops: [
      { id: 'siska-pivnica-union', name: 'Pivnica Union' },
      { id: 'siska-lajbah', name: 'Lajbah' },
      { id: 'siska-kavarna-rog', name: 'Kavarna Rog' },
      { id: 'siska-metelkova', name: 'Metelkova' },
      { id: 'siska-daktari', name: 'Daktari' },
    ],
  },
  {
    id: PUBLIC_ROUTE_ID,
    name: 'Old town classic',
    author: 'Ana',
    timesUsed: 48,
    list: 'public',
    visibility: 'public',
    linkEditable: false,
    stops: [
      { id: 'classic-pivnica-union', name: 'Pivnica Union' },
      { id: 'classic-lajbah', name: 'Lajbah' },
      { id: 'classic-kavarna-rog', name: 'Kavarna Rog' },
      { id: 'classic-metelkova', name: 'Metelkova' },
      { id: 'classic-daktari', name: 'Daktari' },
    ],
  },
  {
    id: 'metelkova-night',
    name: 'Metelkova night',
    author: 'Luka',
    timesUsed: 31,
    list: 'public',
    visibility: 'public',
    linkEditable: false,
    stops: [
      { id: 'night-pivnica-union', name: 'Pivnica Union' },
      { id: 'night-lajbah', name: 'Lajbah' },
      { id: 'night-kavarna-rog', name: 'Kavarna Rog' },
      { id: 'night-metelkova', name: 'Metelkova' },
      { id: 'night-daktari', name: 'Daktari' },
      { id: 'night-klub-cd', name: 'Klub CD' },
    ],
  },
];

export function findRoute(id: string | undefined): SavedRoute | undefined {
  return routes.find((route) => route.id === id);
}
