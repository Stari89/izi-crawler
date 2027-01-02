import { REFUSALS } from '@izi-crawler/shared';

import {
  FIXTURE_CRAWL_ID,
  fixtureCheckInId,
  FIXTURE_INVITE_CODE,
  FIXTURE_MEMBER_ID,
} from '@/dev/fixture-ids';

import type { Queries } from '../db/types';
import { enqueue } from '../outbox/entries';
import { insertFixtureIdentity } from './named';
import type { Fixture } from './types';

// "Friday night" on a clock from two hours west to nine hours east of UTC; further west it is a
// Friday morning or afternoon, further east a Saturday morning.
const CLOCK = '2026-12-18T21:40:00.000Z';
const STARTED_AT = '2026-12-18T19:10:00.000Z';
const PERSON_ID = '00000000-0000-7000-8000-0000000b0001';
const NAME_ACTION_ID = '00000000-0000-7000-8000-0000000a0011';
const START_ACTION_ID = '00000000-0000-7000-8000-0000000a0012';

async function insertCrawl(
  db: Queries,
  crawl: { startedAt: string; endedAt?: string; pendingActionId?: string },
): Promise<void> {
  const { startedAt, endedAt = null, pendingActionId = null } = crawl;
  await db.run(
    'INSERT INTO crawls (id, started_at, ended_at, pending_action_id) VALUES (?, ?, ?, ?)',
    [FIXTURE_CRAWL_ID, startedAt, endedAt, pendingActionId],
  );
  await db.run(
    `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at, pending_action_id)
     VALUES (?, ?, 'Ana', 1, ?, ?)`,
    [FIXTURE_CRAWL_ID, PERSON_ID, startedAt, pendingActionId],
  );
}

// What the server tells the members of a crawl besides its record. A crawl that has ended has
// no code.
async function insertDetails(
  db: Queries,
  details: { inviteCode: string | null; letsIn?: 'admins' | 'members'; startedByName?: string },
): Promise<void> {
  const { inviteCode, letsIn = 'admins', startedByName = 'Ana' } = details;
  await db.run(
    'INSERT INTO crawl_details (crawl_id, invite_code, lets_in, started_by_name) VALUES (?, ?, ?, ?)',
    [FIXTURE_CRAWL_ID, inviteCode, letsIn, startedByName],
  );
}

const INVITE_CODE = FIXTURE_INVITE_CODE;

async function insertMember(
  db: Queries,
  member: { personId: string; name: string; isAdmin: boolean; joinedAt: string },
): Promise<void> {
  await db.run(
    `INSERT INTO crawl_members (crawl_id, person_id, name, is_admin, joined_at)
     VALUES (?, ?, ?, ?, ?)`,
    [FIXTURE_CRAWL_ID, member.personId, member.name, member.isAdmin ? 1 : 0, member.joinedAt],
  );
}

const BOR_ID = FIXTURE_MEMBER_ID;
const CITA_ID = '00000000-0000-7000-8000-0000000b0003';

// Two people wait to be let into the crawl: Dora, and Edo, who was removed from it earlier and
// whom only an admin may let back in. Every fixture holds both, also a plain member's, whose
// device the server would send only the one they may answer: the screens then show that the
// rule where the rows are read holds by itself.
async function insertRequests(db: Queries): Promise<void> {
  const requests = [
    ['00000000-0000-7000-8000-0000000e0011', 'Dora', '2026-12-18T21:36:00.000Z', 0],
    ['00000000-0000-7000-8000-0000000e0012', 'Edo', '2026-12-18T21:38:00.000Z', 1],
  ] as const;
  for (const [id, name, askedAt, removedEarlier] of requests) {
    await db.run(
      `INSERT INTO crawl_join_requests (id, crawl_id, name, asked_at, removed_earlier)
       VALUES (?, ?, ?, ?, ?)`,
      [id, FIXTURE_CRAWL_ID, name, askedAt, removedEarlier],
    );
  }
}

const enqueueStart = (db: Queries) =>
  enqueue(db, {
    id: START_ACTION_ID,
    type: 'start-crawl',
    happenedAt: STARTED_AT,
    crawlId: FIXTURE_CRAWL_ID,
  });

// Ana is in a crawl she started, and the server has it.
export const inACrawl: Fixture = {
  name: 'in-a-crawl',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, { startedAt: STARTED_AT });
    await insertDetails(db, { inviteCode: INVITE_CODE });
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 3)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 3)', [FIXTURE_CRAWL_ID]);
  },
};

// Ana's crawl with a name and two more members; she is its only admin, and only admins let
// people in. Two people wait to be let in, and she may answer both.
export const crewAdmin: Fixture = {
  name: 'crew-admin',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, { startedAt: STARTED_AT });
    await db.run("UPDATE crawls SET name = 'Stag night' WHERE id = ?", [FIXTURE_CRAWL_ID]);
    await insertMember(db, {
      personId: BOR_ID,
      name: 'Bor',
      isAdmin: false,
      joinedAt: '2026-12-18T19:25:00.000Z',
    });
    await insertMember(db, {
      personId: CITA_ID,
      name: 'Cita',
      isAdmin: false,
      joinedAt: '2026-12-18T19:40:00.000Z',
    });
    await insertDetails(db, { inviteCode: INVITE_CODE });
    await insertRequests(db);
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 3)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 8)', [FIXTURE_CRAWL_ID]);
  },
};

// Ana is a plain member of a crawl Bor started, where any member lets people in. The same two
// people wait: she may answer Dora, and Edo's request is Bor's to answer.
export const crewMember: Fixture = {
  name: 'crew-member',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await db.run('INSERT INTO crawls (id, started_at) VALUES (?, ?)', [
      FIXTURE_CRAWL_ID,
      STARTED_AT,
    ]);
    await insertMember(db, { personId: BOR_ID, name: 'Bor', isAdmin: true, joinedAt: STARTED_AT });
    await insertMember(db, {
      personId: PERSON_ID,
      name: 'Ana',
      isAdmin: false,
      joinedAt: '2026-12-18T19:25:00.000Z',
    });
    await insertDetails(db, { inviteCode: INVITE_CODE, letsIn: 'members', startedByName: 'Bor' });
    await insertRequests(db);
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 3)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 6)', [FIXTURE_CRAWL_ID]);
  },
};

// A first crawl started with no connection: the name and the start both wait to be sent.
export const startedOffline: Fixture = {
  name: 'started-offline',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, false);
    await db.run("INSERT INTO me (id, name, name_action_id) VALUES (1, 'Ana', ?)", [
      NAME_ACTION_ID,
    ]);
    await enqueue(db, {
      id: NAME_ACTION_ID,
      type: 'set-name',
      happenedAt: STARTED_AT,
      name: 'Ana',
    });
    await insertCrawl(db, { startedAt: STARTED_AT, pendingActionId: START_ACTION_ID });
    await enqueueStart(db);
  },
};

// A start the server would not take: not a crawl Ana is in, and it shows until it is discarded.
export const startRefused: Fixture = {
  name: 'start-refused',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, { startedAt: STARTED_AT, pendingActionId: START_ACTION_ID });
    await enqueueStart(db);
    await db.run(
      "UPDATE outbox SET status = 'refused', refusal_code = 'already_in_crawl', refusal_reason = ? WHERE id = ?",
      [REFUSALS.already_in_crawl, START_ACTION_ID],
    );
  },
};

// Ana's crawl of a week ago, ended. She is in no crawl now.
export const endedCrawl: Fixture = {
  name: 'ended-crawl',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await insertCrawl(db, {
      startedAt: '2026-12-11T19:10:00.000Z',
      endedAt: '2026-12-12T00:30:00.000Z',
    });
    await insertDetails(db, { inviteCode: null });
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 4)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 5)', [FIXTURE_CRAWL_ID]);
  },
};

const REQUEST_ID = '00000000-0000-7000-8000-0000000e0001';

async function insertMyRequest(db: Queries, status: 'waiting' | 'declined'): Promise<void> {
  await insertFixtureIdentity(db, true);
  await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
  await db.run(
    `INSERT INTO my_join_request
       (id, crawl_id, code, crawl_name, crawl_started_at, started_by_name, member_count,
        answered_by, status, asked_at)
     VALUES (?, ?, ?, 'Stag night', ?, 'Bor', 3, 'admins', ?, ?)`,
    [REQUEST_ID, FIXTURE_CRAWL_ID, INVITE_CODE, STARTED_AT, status, '2026-12-18T21:35:00.000Z'],
  );
  await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 2)");
}

// Ana asked to join Bor's crawl, and nobody has answered yet. She holds nothing of the crawl but
// what her request says of it.
export const waitingToJoin: Fixture = {
  name: 'waiting-to-join',
  clock: CLOCK,
  load: (db) => insertMyRequest(db, 'waiting'),
};

// Ana asked to join Bor's crawl and was not let in.
export const joinDeclined: Fixture = {
  name: 'join-declined',
  clock: CLOCK,
  load: (db) => insertMyRequest(db, 'declined'),
};

// Ana left Bor's crawl an hour ago, and it is still on. She holds it as it was when she left:
// Bor and Cita in it, and herself no longer. She is in no crawl now.
export const leftCrawl: Fixture = {
  name: 'left-crawl',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await db.run(
      "INSERT INTO crawls (id, name, started_at, left_at) VALUES (?, 'Stag night', ?, ?)",
      [FIXTURE_CRAWL_ID, STARTED_AT, '2026-12-18T20:40:00.000Z'],
    );
    await insertMember(db, { personId: BOR_ID, name: 'Bor', isAdmin: true, joinedAt: STARTED_AT });
    await insertMember(db, {
      personId: CITA_ID,
      name: 'Cita',
      isAdmin: false,
      joinedAt: '2026-12-18T19:40:00.000Z',
    });
    await insertDetails(db, { inviteCode: INVITE_CODE, startedByName: 'Bor' });
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 4)");
    await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, 7)', [FIXTURE_CRAWL_ID]);
  },
};

// Ana was removed from Bor's crawl. Nothing of it is left on her device but the notice.
export const removed: Fixture = {
  name: 'removed',
  clock: CLOCK,
  async load(db) {
    await insertFixtureIdentity(db, true);
    await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
    await db.run(
      `INSERT INTO removal_notices (crawl_id, removed_at, crawl_name, crawl_started_at)
       VALUES (?, ?, 'Stag night', ?)`,
      [FIXTURE_CRAWL_ID, '2026-12-18T21:30:00.000Z', STARTED_AT],
    );
    await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 5)");
  },
};

const PLACES = {
  lipa: '00000000-0000-7000-8000-0000000d0001',
  petKlobukov: '00000000-0000-7000-8000-0000000d0002',
  zlataRiba: '00000000-0000-7000-8000-0000000d0003',
  kavarnaRog: '00000000-0000-7000-8000-0000000d0004',
} as const;

async function insertPlace(
  db: Queries,
  place: { id: string; name: string; position?: readonly [number, number]; pending?: string },
): Promise<void> {
  const [lat, lng] = place.position ?? [null, null];
  await db.run(
    `INSERT INTO crawl_places (id, crawl_id, name, lat, lng, accuracy_m, source, pending_action_id)
     VALUES (?, ?, ?, ?, ?, ?, 'user', ?)`,
    [
      place.id,
      FIXTURE_CRAWL_ID,
      place.name,
      lat,
      lng,
      lat === null ? null : 12,
      place.pending ?? null,
    ],
  );
}

async function insertCheckIn(
  db: Queries,
  checkIn: {
    id: string;
    placeId: string;
    personId: string | null;
    name: string | null;
    at: string;
    pending?: string;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO check_ins (id, crawl_id, place_id, person_id, name, happened_at, pending_action_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      checkIn.id,
      FIXTURE_CRAWL_ID,
      checkIn.placeId,
      checkIn.personId,
      checkIn.name,
      checkIn.at,
      checkIn.pending ?? null,
    ],
  );
}

const checkInId = fixtureCheckInId;

// Bor's crawl, three stops into the night, with Ana a plain member of it. Bor opened the first
// two, and Cita came to the second; someone who has since deleted their data was at the first.
// The crew is now at the third, where Bor and Cita have checked in and Ana has not.
// With `leftAt`, Ana left the crawl then: she holds it as it was, without herself among the
// members and with the check-ins up to that moment. With `endedAt`, the crawl ended then.
async function insertNight(
  db: Queries,
  {
    leftAt = null,
    endedAt = null,
    asAdmin = false,
  }: { leftAt?: string | null; endedAt?: string | null; asAdmin?: boolean } = {},
): Promise<void> {
  await insertFixtureIdentity(db, true);
  await db.run("INSERT INTO me (id, name, server_name) VALUES (1, 'Ana', 'Ana')");
  await db.run(
    "INSERT INTO crawls (id, name, started_at, ended_at, left_at) VALUES (?, 'Stag night', ?, ?, ?)",
    [FIXTURE_CRAWL_ID, STARTED_AT, endedAt, leftAt],
  );
  await insertMember(db, { personId: BOR_ID, name: 'Bor', isAdmin: true, joinedAt: STARTED_AT });
  if (leftAt === null) {
    await insertMember(db, {
      personId: PERSON_ID,
      name: 'Ana',
      isAdmin: asAdmin,
      joinedAt: '2026-12-18T19:25:00.000Z',
    });
  }
  await insertMember(db, {
    personId: CITA_ID,
    name: 'Cita',
    isAdmin: false,
    joinedAt: '2026-12-18T19:40:00.000Z',
  });
  // A crawl that has ended has no code.
  await insertDetails(db, {
    inviteCode: endedAt === null ? INVITE_CODE : null,
    startedByName: 'Bor',
  });
  await insertPlace(db, { id: PLACES.lipa, name: 'Gostilna Lipa', position: [46.0511, 14.5051] });
  await insertPlace(db, { id: PLACES.petKlobukov, name: 'Pet klobukov' });
  const at = (time: string) => `2026-12-18T${time}:00.000Z`;
  const rows = [
    [1, PLACES.lipa, BOR_ID, 'Bor', at('19:20')],
    [2, PLACES.lipa, PERSON_ID, 'Ana', at('19:24')],
    [3, PLACES.lipa, null, null, at('19:31')],
    [4, PLACES.petKlobukov, BOR_ID, 'Bor', at('20:15')],
    [5, PLACES.petKlobukov, CITA_ID, 'Cita', at('20:18')],
    [6, PLACES.petKlobukov, PERSON_ID, 'Ana', at('20:21')],
    [7, PLACES.zlataRiba, BOR_ID, 'Bor', at('21:28')],
    [8, PLACES.zlataRiba, CITA_ID, 'Cita', at('21:30')],
  ] as const;
  // Someone who left holds nothing the crawl's feed got after they went.
  const held = rows.filter(([, , , , time]) => leftAt === null || time <= leftAt);
  if (held.some(([, placeId]) => placeId === PLACES.zlataRiba)) {
    await insertPlace(db, {
      id: PLACES.zlataRiba,
      name: 'Zlata riba',
      position: [46.0489, 14.5074],
    });
  }
  for (const [n, placeId, personId, name, time] of held) {
    await insertCheckIn(db, { id: checkInId(n), placeId, personId, name, at: time });
  }
  // The device heard from the server a moment ago.
  await db.run("INSERT INTO meta (key, value) VALUES ('sync.last_ok_at', ?)", [
    leftAt ?? endedAt ?? '2026-12-18T21:39:40.000Z',
  ]);
  await db.run("INSERT INTO feed_positions (feed, position) VALUES ('person', 3)");
  await db.run('INSERT INTO feed_positions (feed, position) VALUES (?, ?)', [
    FIXTURE_CRAWL_ID,
    leftAt === null ? 18 : 14,
  ]);
}

export const stops: Fixture = { name: 'stops', clock: CLOCK, load: (db) => insertNight(db) };

// The same night with Ana an admin of it, beside Bor: she may change every stop's venue and
// undo every check-in.
export const stopsAdmin: Fixture = {
  name: 'stops-admin',
  clock: CLOCK,
  load: (db) => insertNight(db, { asAdmin: true }),
};

// The morning after: the night ended at five past eleven, with its three stops.
export const pastStops: Fixture = {
  name: 'past-stops',
  clock: '2026-12-19T09:30:00.000Z',
  load: (db) => insertNight(db, { endedAt: '2026-12-18T23:05:00.000Z' }),
};

// Ana left the night at Pet klobukov, and the crawl is still on. She holds its first two stops,
// as they were: the second has no end she knows of.
export const leftStops: Fixture = {
  name: 'left-stops',
  clock: CLOCK,
  load: (db) => insertNight(db, { leftAt: '2026-12-18T20:40:00.000Z' }),
};

const CHECK_IN_WAITING_ID = '00000000-0000-7000-8000-0000000a0021';
const CHECK_IN_REFUSED_ID = '00000000-0000-7000-8000-0000000a0022';

// The same night with no connection since Zlata riba: Ana moved the crew on to a fourth place,
// and that check-in waits to be sent. An earlier one of hers the server would not take.
export const stopsWaiting: Fixture = {
  name: 'stops-waiting',
  clock: CLOCK,
  async load(db) {
    await insertNight(db);
    const refused = {
      id: '00000000-0000-7000-8000-0000000d0005',
      name: 'Bar Neon',
      lat: null,
      lng: null,
      accuracyM: null,
    };
    await insertPlace(db, { ...refused, pending: CHECK_IN_REFUSED_ID });
    await insertCheckIn(db, {
      id: checkInId(0),
      placeId: refused.id,
      personId: PERSON_ID,
      name: 'Ana',
      at: '2026-12-18T21:10:00.000Z',
      pending: CHECK_IN_REFUSED_ID,
    });
    await enqueue(db, {
      id: CHECK_IN_REFUSED_ID,
      type: 'check-in',
      happenedAt: '2026-12-18T21:10:00.000Z',
      crawlId: FIXTURE_CRAWL_ID,
      checkInId: checkInId(0),
      place: refused,
      after: checkInId(6),
    });
    await db.run(
      "UPDATE outbox SET status = 'refused', refusal_code = 'crawl_full', refusal_reason = ? WHERE id = ?",
      [REFUSALS.crawl_full, CHECK_IN_REFUSED_ID],
    );
    const waiting = {
      id: PLACES.kavarnaRog,
      name: 'Kavarna Rog',
      lat: 46.0502,
      lng: 14.5102,
      accuracyM: 12,
    };
    await insertPlace(db, {
      id: waiting.id,
      name: waiting.name,
      position: [waiting.lat, waiting.lng],
      pending: CHECK_IN_WAITING_ID,
    });
    await insertCheckIn(db, {
      id: checkInId(9),
      placeId: waiting.id,
      personId: PERSON_ID,
      name: 'Ana',
      at: '2026-12-18T21:36:00.000Z',
      pending: CHECK_IN_WAITING_ID,
    });
    await enqueue(db, {
      id: CHECK_IN_WAITING_ID,
      type: 'check-in',
      happenedAt: '2026-12-18T21:36:00.000Z',
      crawlId: FIXTURE_CRAWL_ID,
      checkInId: checkInId(9),
      place: waiting,
      after: checkInId(8),
    });
  },
};
