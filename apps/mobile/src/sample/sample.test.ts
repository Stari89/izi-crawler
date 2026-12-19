import {
  ACTIVE_CRAWL_ID,
  CURRENT_STOP_ID,
  MY_ROUTE_ID,
  NEXT_STOP_ID,
  PAST_CRAWL_ID,
  PLANNED_CRAWL_ID,
  PUBLIC_ROUTE_ID,
  SHARED_ROUTE_ID,
  crawls,
  findCrawl,
  findRoute,
  findStop,
  observersLocationLine,
  routes,
} from '@/sample';

test('each id constant finds its item', () => {
  expect(findCrawl(ACTIVE_CRAWL_ID)?.name).toBe('Friday night');
  expect(findCrawl(PLANNED_CRAWL_ID)?.name).toBe('Birthday crawl');
  expect(findCrawl(PAST_CRAWL_ID)?.name).toBe('Last Friday');
  expect(findStop(ACTIVE_CRAWL_ID, CURRENT_STOP_ID)?.state).toBe('current');
  expect(findStop(ACTIVE_CRAWL_ID, NEXT_STOP_ID)?.name).toBe('Kavarna Rog');
  expect(findRoute(MY_ROUTE_ID)?.list).toBe('mine');
  expect(findRoute(SHARED_ROUTE_ID)?.list).toBe('shared');
  expect(findRoute(PUBLIC_ROUTE_ID)?.list).toBe('public');
});

test('unknown and missing ids find nothing', () => {
  expect(findCrawl('nope')).toBeUndefined();
  expect(findCrawl(undefined)).toBeUndefined();
  expect(findStop(ACTIVE_CRAWL_ID, 'nope')).toBeUndefined();
  expect(findStop('nope', CURRENT_STOP_ID)).toBeUndefined();
  expect(findRoute('nope')).toBeUndefined();
});

function expectUnique(ids: string[]) {
  expect(new Set(ids).size).toBe(ids.length);
}

test('every crawl has stops, members and montage cards; ids are unique', () => {
  expectUnique(crawls.map((crawl) => crawl.id));
  expectUnique(routes.map((route) => route.id));
  const allStopIds = crawls.flatMap((crawl) => crawl.stops.map((stop) => stop.id));
  expectUnique(allStopIds);
  for (const crawl of crawls) {
    expect(crawl.stops.length).toBeGreaterThan(0);
    expect(crawl.members.length).toBeGreaterThan(0);
    if (crawl.id !== PLANNED_CRAWL_ID) expect(crawl.montage.length).toBeGreaterThan(0);
    expectUnique(crawl.members.map((member) => member.id));
    expectUnique(crawl.chat.map((line) => line.id));
    expectUnique(crawl.montage.map((card) => card.id));
  }
  for (const route of routes) expectUnique(route.stops.map((stop) => stop.id));
});

test('the active crawl has the story the prototype tells', () => {
  const crawl = findCrawl(ACTIVE_CRAWL_ID);
  expect(crawl?.crewLine).toBe('Crew is at Lajbah');
  expect(crawl?.nextLine).toBe('35 min · next: Kavarna Rog, 400 m');
  const kinds = new Set(crawl?.chat.map((line) => line.kind));
  expect(kinds).toEqual(new Set(['message', 'photo', 'log']));
  expect(crawl?.chat.some((line) => line.kind === 'log' && line.stopId)).toBe(true);
  expect(crawl?.chat.some((line) => line.observer)).toBe(true);
  expect(findCrawl(PLANNED_CRAWL_ID)?.stops).toHaveLength(5);
  expect(findCrawl(PAST_CRAWL_ID)?.stops).toHaveLength(6);
});

test('the observers line follows the "Live locations" permission', () => {
  const crawl = findCrawl(ACTIVE_CRAWL_ID)!;
  expect(observersLocationLine(crawl)).toBe("Observers can't see locations right now.");
  const sees = {
    ...crawl,
    observerKinds: crawl.observerKinds.map((kind) =>
      kind.label === 'Live locations' ? { ...kind, on: true } : kind,
    ),
  };
  expect(observersLocationLine(sees)).toBe('Observers can see locations.');
});

test('no member status carries a tag (admin, guest, battery)', () => {
  for (const crawl of crawls) {
    for (const member of crawl.members) {
      expect(member.status).not.toMatch(/admin|guest|battery/);
    }
  }
});
