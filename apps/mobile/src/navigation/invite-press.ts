// The invite codes the person asked to see in this run of the app: typed on "Join a crawl" and
// sent with "Join", or shown with "Show the crawl". Looking a code up registers a device the
// server does not know yet, and an install that only looks around is never registered: so a join
// link that was merely opened sends nothing until one of those presses. Kept in memory only,
// never in the address, so that a link cannot carry the press.
const pressed = new Set<string>();

export function noteInvitePress(code: string): void {
  pressed.add(code);
}

export function wasInvitePressed(code: string): boolean {
  return pressed.has(code);
}

// For tests.
export function forgetInvitePresses(): void {
  pressed.clear();
}
