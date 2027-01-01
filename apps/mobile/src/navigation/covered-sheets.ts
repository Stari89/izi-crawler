// The routes of the root stack that the phones draw as a sheet or a modal (see the root layout).
export const SHEET_ROUTES: readonly string[] = [
  'new',
  'crawl/[crawlId]/member/[personId]',
  'crawl/plan/choose-route',
];

type StackState = { index: number; routes: readonly { name: string }[] };

// A sheet is the top of the stack or it is not there. Its own rows replace it, but a link that
// arrives while it is open puts a screen on top of it. iOS then draws that screen, and every
// later one, as a card inside the sheet's modal, with its header pushed down; and on both phones
// "back" would lead to a sheet that was left long ago.
//
// Returns the stack without the sheets that have a screen above them, or null when there is none.
// The top is the route at `index`: the routes after it are preloaded ones, and they stay.
export function withoutCoveredSheets<S extends StackState>(state: S): S | null {
  const isCovered = ({ name }: { name: string }, i: number) =>
    i < state.index && SHEET_ROUTES.includes(name);
  const covered = state.routes.filter(isCovered).length;
  if (covered === 0) return null;
  const routes = state.routes.filter((route, i) => !isCovered(route, i));
  return { ...state, routes, index: state.index - covered };
}
