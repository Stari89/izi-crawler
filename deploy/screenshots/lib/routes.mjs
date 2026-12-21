// The route rules of the native lanes (Android, iOS), where a route is opened as a deep link in Expo Go.

// Sheets drawn over another screen: the parent is opened first, so the sheet has its real screen beneath.
export const PARENT = { '/new': '/crawls', '/crawl/plan/choose-route': '/crawl/plan' };

// Routes come from the branch and end up in a device's shell (inside single quotes): letters, digits and
// a few URL characters only, never a quote, space, ;, $, `, |, >, < or a backslash.
const SAFE_ROUTE = /^\/[A-Za-z0-9/_.~%-]*(\?[A-Za-z0-9_.~%=&-]*)?$/;

export function safeRoute(route) {
  return typeof route === 'string' && SAFE_ROUTE.test(route);
}

// A bare / link does nothing once the app is open: a query makes it a new address.
export function routeToOpen(route) {
  return route === '/' ? '/?r=1' : route;
}

const routePath = (route) => route.split('?')[0];

// The / screen first (it is the pass's Welcome baseline), then the others in their order, then the sheets
// (routes with a parent), with /new the very last.
export function orderScreens(screens) {
  const isSheet = (screen) => Object.hasOwn(PARENT, routePath(screen.route));
  const isNew = (screen) => routePath(screen.route) === '/new';
  return [
    ...screens.filter((screen) => screen.route === '/'),
    ...screens.filter((screen) => screen.route !== '/' && !isSheet(screen)),
    ...screens.filter((screen) => isSheet(screen) && !isNew(screen)),
    ...screens.filter(isNew),
  ];
}
