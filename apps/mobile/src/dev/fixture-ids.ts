// Plain data, and no imports: the dev list reads it where there are no packages (Screenshots),
// and the fixtures in src/data/fixtures/ give their crawl this ID.
export const FIXTURE_CRAWL_ID = '00000000-0000-7000-8000-0000000c0001';
// The invite code of the fixtures' crawl. Not a code of any crawl: the server makes them.
export const FIXTURE_INVITE_CODE = 'K7P2QX';
// The check-ins of the fixtures' night, by their number. A stop's address names any check-in
// of the stop: 1 is in the first stop, 4 in the second, 7 in the one the crew is at, and 9 is
// the one that waits to be sent in `stops-waiting`.
export const fixtureCheckInId = (n: number) => `00000000-0000-7000-8000-0000000f000${n}`;
// Bor, a member of the fixtures' crawl other than the person whose device it is: the one a
// member's sheet is shown for.
export const FIXTURE_MEMBER_ID = '00000000-0000-7000-8000-0000000b0002';
