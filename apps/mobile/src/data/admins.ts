import type { AppData, CallOutcome } from './app/app-data';

// What an admin does to the crew: removing a member, making a member an admin, and stopping
// being one. Each needs a connection, and the device writes nothing itself: the crawl's feed
// brings the change (see `call` in app/app-data.ts), and a removed person's own feed takes the
// crawl from their device. After a refusal the call has asked for a sync, which puts right what
// this device holds.
//
// None of them is ever made again by itself. They set a state and carry no ID of their own, so
// a call sent again later acts on the crawl as it is then: a removal whose answer was lost,
// sent again after another admin let the person back in, would remove them again.

// What every one of them can come to besides its own outcomes.
// 'ended': the crawl has ended.
// 'not-found': the server has no such crawl for this person: they are not in it any more.
// 'try-again': the crawl changed under the call three times over; nothing was done.
// 'off': this database has no server to ask (a fixture, no API address, a lost key).
// 'unreached': no answer came. The server may have done it all the same: the next sync tells.
// 'failed': any other answer of the server.
type Common = 'ended' | 'not-found' | 'try-again' | 'off' | 'unreached' | 'failed';

// 'removed': the server took the member out (or they were out already), and the sync that
//   followed has brought it to this device.
// 'removed-unseen': the server did it, and this device shows it with the next sync.
// 'is-admin': the member is an admin (by now): an admin is never removed.
// 'not-admin': this person is not an admin (any more).
export type RemoveMemberOutcome = 'removed' | 'removed-unseen' | 'is-admin' | 'not-admin' | Common;

// 'made': the member is an admin (or was one already), and this device has it.
// 'made-unseen': the server did it, and this device shows it with the next sync.
// 'gone': the person is not in the crawl any more: they left, or were removed.
// 'not-admin': this person is not an admin (any more).
export type MakeAdminOutcome = 'made' | 'made-unseen' | 'gone' | 'not-admin' | Common;

// 'stepped-down': the person is a plain member (or was one already), and this device has it.
// 'stepped-down-unseen': the server did it, and this device shows it with the next sync.
// 'only-admin': no other admin is left (any more), and a crawl with members has an admin.
export type StepDownOutcome = 'stepped-down' | 'stepped-down-unseen' | 'only-admin' | Common;

const COMMON: Partial<Record<string, Common>> = {
  crawl_ended: 'ended',
  crawl_not_found: 'not-found',
  try_again: 'try-again',
};

function outcomeOf<Done extends string, Own extends string>(
  outcome: CallOutcome<unknown>,
  done: Done,
  unseen: Done,
  own: Partial<Record<string, Own>>,
): Done | Own | Common {
  if (outcome.kind === 'ok') return outcome.synced ? done : unseen;
  if (outcome.kind !== 'refused') return outcome.kind;
  const { code } = outcome;
  return (code !== null && (own[code] ?? COMMON[code])) || 'failed';
}

// "Remove from the crawl", for an admin, on a member who is no admin.
export async function removeMember(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
  personId: string,
): Promise<RemoveMemberOutcome> {
  const outcome = await appData.call((api, token) => api.removeMember(token, crawlId, personId));
  return outcomeOf<'removed' | 'removed-unseen', 'is-admin' | 'not-admin'>(
    outcome,
    'removed',
    'removed-unseen',
    { target_is_admin: 'is-admin', not_admin: 'not-admin' },
  );
}

// "Make admin", for an admin, on a member. The new admin is one among equals: nobody can take
// the role from them again.
export async function makeAdmin(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
  personId: string,
): Promise<MakeAdminOutcome> {
  const outcome = await appData.call((api, token) => api.makeAdmin(token, crawlId, personId));
  return outcomeOf<'made' | 'made-unseen', 'gone' | 'not-admin'>(outcome, 'made', 'made-unseen', {
    member_gone: 'gone',
    not_admin: 'not-admin',
  });
}

// "Stop being an admin": the person stays in the crawl as a plain member.
export async function stepDown(
  appData: Pick<AppData, 'call'>,
  crawlId: string,
): Promise<StepDownOutcome> {
  const outcome = await appData.call((api, token) => api.stepDown(token, crawlId));
  return outcomeOf<'stepped-down' | 'stepped-down-unseen', 'only-admin'>(
    outcome,
    'stepped-down',
    'stepped-down-unseen',
    { only_admin: 'only-admin' },
  );
}
