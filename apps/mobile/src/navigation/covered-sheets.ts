// The routes of the root stack that the phones draw as a sheet (see the root layout).
export const SHEET_ROUTES: readonly string[] = ['new', 'crawl/[crawlId]/member/[personId]'];

type StackState = { index: number; routes: readonly { name: string }[] };

// A sheet is the top of the stack or it is not there. Its own rows replace it, but a link that
// arrives while it is open puts a screen on top of it. iOS then draws that screen, and every
// later one, as a card inside the sheet's modal, with its header pushed down; and on both phones
// "back" would lead to a sheet that was left long ago.
//
// Returns the stack without the sheets that have a screen above them, or null when there is none.
export function withoutCoveredSheets<S extends StackState>(state: S): S | null {
  const last = state.routes.length - 1;
  const routes = state.routes.filter(({ name }, i) => i === last || !SHEET_ROUTES.includes(name));
  if (routes.length === state.routes.length) return null;
  return { ...state, routes, index: routes.length - 1 };
}
