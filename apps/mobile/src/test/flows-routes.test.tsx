import { fireEvent, screen, testRouter } from 'expo-router/testing-library';

import {
  ACTIVE_CRAWL_ID,
  findCrawl,
  findRoute,
  MY_ROUTE_ID,
  PLANNED_CRAWL_ID,
  PUBLIC_ROUTE_ID,
  SHARED_ROUTE_ID,
} from '@/sample';

import { renderApp } from './render-app';

const myRoute = findRoute(MY_ROUTE_ID)!;
const planned = `/crawl/${PLANNED_CRAWL_ID}/planned`;

test('Routes tab: sub-tabs switch without leaving /routes, and a route opens', async () => {
  const app = await renderApp('/routes');
  expect(screen.getByText('Popular here')).toBeTruthy();
  expect(screen.getByText(findRoute(PUBLIC_ROUTE_ID)!.name)).toBeTruthy();
  expect(screen.queryByText(myRoute.name)).toBeNull();
  await fireEvent.press(screen.getByText('Mine'));
  expect(app.getPathname()).toBe('/routes');
  expect(screen.getByText('New route')).toBeTruthy();
  expect(screen.queryByText('Popular here')).toBeNull();
  await fireEvent.press(screen.getByText('Shared'));
  expect(app.getPathname()).toBe('/routes');
  expect(screen.getByText(findRoute(SHARED_ROUTE_ID)!.name)).toBeTruthy();
  expect(screen.queryByText(myRoute.name)).toBeNull();
  await fireEvent.press(screen.getByText('Mine'));
  await fireEvent.press(screen.getByText(myRoute.name));
  expect(app.getPathname()).toBe(`/route/${MY_ROUTE_ID}`);
});

test('Route → Share a route; Route → Use for a crawl → /crawl/plan', async () => {
  const app = await renderApp(`/route/${MY_ROUTE_ID}`);
  await fireEvent.press(screen.getByText('Share'));
  expect(app.getPathname()).toBe(`/route/${MY_ROUTE_ID}/share`);
  expect(screen.getByText('People with the link can edit the stops')).toBeTruthy();
  expect(screen.getByText('Share link')).toBeTruthy();
  await testRouter.back();
  await fireEvent.press(screen.getByText('Use for a crawl'));
  expect(app.getPathname()).toBe('/crawl/plan');
  expect(app.getSearchParams()).toEqual({ routeId: MY_ROUTE_ID });
  expect(screen.getByText(myRoute.name)).toBeTruthy();
});

test('Route: stops have a remove button and no move buttons', async () => {
  await renderApp(`/route/${MY_ROUTE_ID}`);
  expect(screen.getByRole('button', { name: `Remove ${myRoute.stops[0]!.name}` })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Move down' })).toBeNull();
});

test('Share a route: the saved visibility is selected, and pressing another option selects it', async () => {
  await renderApp(`/route/${MY_ROUTE_ID}/share`);
  expect(
    screen.getByRole('radio', { name: 'People with the link' }).props.accessibilityState,
  ).toMatchObject({
    selected: true,
  });
  await fireEvent.press(screen.getByRole('radio', { name: 'Only me' }));
  expect(screen.getByRole('radio', { name: 'Only me' }).props.accessibilityState).toMatchObject({
    selected: true,
  });
  expect(
    screen.getByRole('radio', { name: 'People with the link' }).props.accessibilityState,
  ).toMatchObject({
    selected: false,
  });
});

test('Route → Add a stop → /pick-place', async () => {
  const app = await renderApp(`/route/${MY_ROUTE_ID}`);
  await fireEvent.press(screen.getByText('Add a stop'));
  expect(app.getPathname()).toBe('/pick-place');
});

test('Plan → Choose a saved route → pick one → back on Plan, and the picker is gone', async () => {
  const app = await renderApp('/crawl/plan');
  await fireEvent.press(screen.getByText('Choose a saved route'));
  expect(app.getPathname()).toBe('/crawl/plan/choose-route');
  await fireEvent.press(screen.getByText('Mine'));
  await fireEvent.press(screen.getByText(myRoute.name));
  expect(app.getPathname()).toBe('/crawl/plan');
  expect(screen.getByText(myRoute.name)).toBeTruthy(); // shown as the chosen route
  if (testRouter.canGoBack()) await testRouter.back();
  expect(app.getPathname()).not.toBe('/crawl/plan/choose-route');
});

test('Plan opened from the plus sheet: after picking a route, back leaves Plan, not the picker', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Plan a crawl'));
  await fireEvent.press(screen.getByText('Choose a saved route'));
  await fireEvent.press(screen.getByText('Mine'));
  await fireEvent.press(screen.getByText(myRoute.name));
  expect(app.getPathname()).toBe('/crawl/plan');
  await testRouter.back();
  expect(app.getPathname()).toBe('/crawls');
});

test('the route picker closes without choosing', async () => {
  const app = await renderApp('/crawl/plan');
  await fireEvent.press(screen.getByText('Choose a saved route'));
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(app.getPathname()).toBe('/crawl/plan');
});

test('Plan → Build one here → /pick-place', async () => {
  const app = await renderApp('/crawl/plan');
  await fireEvent.press(screen.getByText('Build one here'));
  expect(app.getPathname()).toBe('/pick-place');
});

test('Plan → save → Planned crawl → gear → planned settings', async () => {
  const app = await renderApp('/crawl/plan');
  expect(screen.getByText('No route yet. A crawl can go without one.')).toBeTruthy();
  await fireEvent.press(screen.getByText('Save'));
  expect(app.getPathname()).toBe(planned);
  expect(screen.getByText(findCrawl(PLANNED_CRAWL_ID)!.when)).toBeTruthy();
  expect(screen.getByText('4 members')).toBeTruthy();
  // The native stack also mounts headerRight in its (hidden) native header, so Jest finds two.
  await fireEvent.press(screen.getAllByRole('button', { name: 'Settings' })[0]);
  expect(app.getPathname()).toBe(`${planned}/settings`);
  await fireEvent.press(screen.getByRole('button', { name: 'Observer permissions' }));
  expect(screen.getByRole('switch', { name: 'Route' })).toBeTruthy();
  expect(screen.getByText('Save as a route')).toBeTruthy();
  expect(screen.getByText('Delete')).toBeTruthy();
});

test('Plan with a route: only the card shows, and Remove route brings the choices back', async () => {
  await renderApp(`/crawl/plan?routeId=${MY_ROUTE_ID}`);
  expect(screen.getByText(myRoute.name)).toBeTruthy();
  expect(screen.queryByText('Choose a saved route')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Remove route' }));
  expect(screen.getByText('Choose a saved route')).toBeTruthy();
  expect(screen.queryByText(myRoute.name)).toBeNull();
});

test('Plan: back from the saved crawl does not return to Plan', async () => {
  const app = await renderApp('/crawls');
  await fireEvent.press(screen.getByRole('button', { name: 'Crawl!' }));
  await fireEvent.press(screen.getByText('Plan a crawl'));
  await fireEvent.press(screen.getByText('Save'));
  await testRouter.back();
  expect(app.getPathname()).toBe('/crawls');
});

test('Planned crawl → Start the crawl → Location → Map of the active crawl', async () => {
  const app = await renderApp(planned);
  await fireEvent.press(screen.getByText('Start the crawl'));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/location`);
  await fireEvent.press(screen.getByText('Continue'));
  expect(app.getPathname()).toBe(`/crawl/${ACTIVE_CRAWL_ID}/map`);
});

test('Planned crawl → Invite', async () => {
  const app = await renderApp(planned);
  await fireEvent.press(screen.getByText('Invite'));
  expect(app.getPathname()).toBe(`/crawl/${PLANNED_CRAWL_ID}/invite`);
});

test('/route/nope shows not found', async () => {
  await renderApp('/route/nope');
  expect(screen.getByText('Route not found')).toBeTruthy();
});

test('/route/nope/share shows not found', async () => {
  await renderApp('/route/nope/share');
  expect(screen.getByText('Route not found')).toBeTruthy();
});

test('/crawl/nope/planned shows not found', async () => {
  await renderApp('/crawl/nope/planned');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('/crawl/nope/planned/settings shows not found', async () => {
  await renderApp('/crawl/nope/planned/settings');
  expect(screen.getByText('Crawl not found')).toBeTruthy();
});

test('a crawl with no routeFrom shows a plain Route label on the planned screen', async () => {
  await renderApp(`/crawl/${ACTIVE_CRAWL_ID}/planned`);
  expect(findCrawl(ACTIVE_CRAWL_ID)!.routeFrom).toBeUndefined();
  expect(screen.getByText('Route')).toBeTruthy();
});
