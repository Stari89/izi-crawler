import type {
  AskToJoinOutcome,
  CancelJoinRequestOutcome,
  MyJoinRequest,
} from '@/data/join-requests';

export const NEEDS_CONNECTION = 'Needs a connection';
export const UNREACHED = 'Could not reach the server. Try again when you are back online.';
export const NO_SERVER = 'There is no server to ask here.';
export const TOO_MANY_TRIES = 'Too many tries. Wait a few minutes.';

// Who the person waits for. It names nobody.
export const waitingLine = (request: Pick<MyJoinRequest, 'answeredBy'>) =>
  request.answeredBy === 'members'
    ? 'Waiting for the crew to let you in'
    : 'Waiting for an admin to let you in';

// What the screen says after "Ask to join" or "Ask again". Null when there is nothing to say:
// the request shows by itself.
export function askLine(outcome: AskToJoinOutcome): string | null {
  switch (outcome) {
    case 'asked':
      return null;
    case 'asked-unseen':
      return 'You asked to join. It shows here after the next sync.';
    case 'name-not-sent':
      return 'Could not send your name. Try again when you are back online.';
    case 'name-missing':
      return 'The server does not have your name. Check it on Profile, then ask again.';
    case 'not-found':
      return 'Crawl not found. It may have ended.';
    case 'too-many-tries':
      return TOO_MANY_TRIES;
    case 'in-crawl':
      return 'You are in a crawl.';
    case 'waiting-elsewhere':
      return 'You asked to join another crawl. Cancel that first.';
    case 'full':
      return 'Too many people are waiting to join this crawl. Try again later.';
    case 'try-again':
      return 'Something changed meanwhile. Try again.';
    case 'off':
      return NO_SERVER;
    case 'unreached':
      return UNREACHED;
    case 'failed':
      return 'Could not ask to join.';
  }
}

// What the screen says after "Cancel" (a waiting request) or the close button (a declined one).
export function cancelLine(outcome: CancelJoinRequestOutcome, what: 'cancel' | 'close') {
  switch (outcome) {
    case 'gone':
      return null;
    case 'gone-unseen':
      return `${what === 'cancel' ? 'Cancelled' : 'Closed'}. It shows here after the next sync.`;
    case 'try-again':
      return 'Something changed meanwhile. Try again.';
    case 'off':
      return NO_SERVER;
    case 'unreached':
      return UNREACHED;
    case 'failed':
      return what === 'cancel' ? 'Could not cancel the request.' : 'Could not close it.';
  }
}

// A line that promises what the next sync shows: it is over once the request has changed.
export const isAboutNextSync = (line: string) => line.endsWith('after the next sync.');
