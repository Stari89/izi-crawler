// The invite codes a person asked to see in this run of the app: typed on "Join a crawl" and
// sent with "Join", or shown with "Show the crawl". Looking a code up registers a device the
// server does not know yet, and an install that only looks around is never registered: so a join
// link that was merely opened sends nothing until one of those presses. Kept in memory only,
// never in the address, so that a link cannot carry the press. A press is the person's who made
// it: after "Delete my data" the device is a new person, who has pressed nothing.
const pressed = new Set<string>();

const key = (personId: string, code: string) => `${personId} ${code}`;

export function noteInvitePress(personId: string, code: string): void {
  pressed.add(key(personId, code));
}

export function wasInvitePressed(personId: string, code: string): boolean {
  return pressed.has(key(personId, code));
}

// For tests.
export function forgetInvitePresses(): void {
  pressed.clear();
}
