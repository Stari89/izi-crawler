import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { createSwitchingDatabase, DatabaseChangingError } from './switching-database';

const opened: Database[] = [];

async function newDatabase(marker: string): Promise<Database> {
  const db = createTestDatabase();
  await migrate(db, migrations);
  await db.run("INSERT INTO meta (key, value) VALUES ('which', ?)", [marker]);
  opened.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.close()));
});

const which = (db: Database) => db.get("SELECT value FROM meta WHERE key = 'which'");

it('passes reads, writes and transactions to the attached database', async () => {
  const switching = createSwitchingDatabase();
  const first = await newDatabase('first');
  await switching.attach(first);
  expect(await which(switching.database)).toEqual({ value: 'first' });
  await switching.database.run("INSERT INTO meta (key, value) VALUES ('a', '1')");
  await switching.database.transaction((tx) =>
    tx.run("INSERT INTO meta (key, value) VALUES ('b', '2')"),
  );
  expect(await first.all("SELECT key FROM meta WHERE key IN ('a', 'b') ORDER BY key")).toEqual([
    { key: 'a' },
    { key: 'b' },
  ]);
  expect(await switching.database.all("SELECT key FROM meta WHERE key = 'a'")).toEqual([
    { key: 'a' },
  ]);
});

it('holds a read made with nothing attached, and answers it from the next database', async () => {
  const switching = createSwitchingDatabase();
  const early = which(switching.database);
  await switching.attach(await newDatabase('first'));
  expect(await early).toEqual({ value: 'first' });

  switching.detach();
  const during = which(switching.database);
  const second = await newDatabase('second');
  await switching.attach(second);
  expect(await during).toEqual({ value: 'second' });
});

it('refuses a write made with nothing attached: it must not land in the next database', async () => {
  const switching = createSwitchingDatabase();
  const insert = "INSERT INTO meta (key, value) VALUES ('late', 'x')";
  await expect(switching.database.run(insert)).rejects.toBeInstanceOf(DatabaseChangingError);
  await switching.attach(await newDatabase('first'));
  switching.detach();
  await expect(switching.database.run(insert)).rejects.toBeInstanceOf(DatabaseChangingError);
  await expect(switching.database.transaction((tx) => tx.run(insert))).rejects.toBeInstanceOf(
    DatabaseChangingError,
  );
  const second = await newDatabase('second');
  await switching.attach(second);
  expect(await second.get("SELECT value FROM meta WHERE key = 'late'")).toBeNull();
  await switching.database.run(insert);
  expect(await second.get("SELECT value FROM meta WHERE key = 'late'")).toEqual({ value: 'x' });
});

it("tells listeners of the attached database's writes, and not of one it left", async () => {
  const switching = createSwitchingDatabase();
  const first = await newDatabase('first');
  const second = await newDatabase('second');
  await switching.attach(first);
  const heard: string[][] = [];
  const off = switching.database.onChange((tables) => heard.push([...tables].sort()));

  await first.run("INSERT INTO meta (key, value) VALUES ('a', '1')");
  expect(heard).toEqual([['meta']]);

  switching.detach();
  await first.run("INSERT INTO meta (key, value) VALUES ('b', '2')");
  expect(heard).toHaveLength(1);

  await switching.attach(second);
  // Every table: whatever a screen shows has to be read again.
  expect(heard).toHaveLength(2);
  expect(heard[1]).toEqual(expect.arrayContaining(['identity', 'me', 'meta', 'outbox', 'crawls']));

  await first.run("INSERT INTO meta (key, value) VALUES ('c', '3')");
  expect(heard).toHaveLength(2);
  await second.run("INSERT INTO meta (key, value) VALUES ('d', '4')");
  expect(heard).toHaveLength(3);

  off();
  await second.run("INSERT INTO meta (key, value) VALUES ('e', '5')");
  expect(heard).toHaveLength(3);
});

it('a listener that throws does not keep the others from hearing', async () => {
  const switching = createSwitchingDatabase();
  const heard = jest.fn();
  switching.database.onChange(() => {
    throw new Error('listener');
  });
  switching.database.onChange(heard);
  await switching.attach(await newDatabase('first'));
  expect(heard).toHaveBeenCalledTimes(1);
});

it('does not let a screen close it', async () => {
  const switching = createSwitchingDatabase();
  const first = await newDatabase('first');
  await switching.attach(first);
  await expect(switching.database.close()).rejects.toThrow('closed by the app only');
  expect(await which(first)).toEqual({ value: 'first' });
});
