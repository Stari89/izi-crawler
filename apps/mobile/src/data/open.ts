import { resetClock, setClock } from './clock';
import type { Database, Engine } from './db/types';
import { createDatabase } from './db/database';
import { migrate } from './db/migrate';
import { migrations } from './db/migrations';
import type { Fixture } from './fixtures/types';
import { resetIdSource, setIdSource } from './ids';

export type Opened = { database: Database; fixture: string | null };

const APP_DATABASE = 'izi.db';

// A counting source of valid UUID text: the same sequence every time.
function countingIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };
}

// The same steps on any engine, for tests. With a fixture: migrate, load it in one
// transaction, pin the clock and the IDs. Without: migrate and pin nothing.
export async function prepareDatabase(engine: Engine, fixture: Fixture | null): Promise<Database> {
  const database = createDatabase(engine);
  try {
    await migrate(database, migrations);
    if (fixture) {
      await database.transaction((tx) => fixture.load(tx));
      const pinned = new Date(fixture.clock);
      setClock(() => new Date(pinned));
      setIdSource(countingIds());
    }
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
  return database;
}

// Loaded on use, not at the top, so Jest never imports expo-sqlite.
function loadEngineModule(): typeof import('./db/expo-engine') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./db/expo-engine');
}

function findFixture(name: string | null | undefined): Fixture | null {
  if (!name) return null;
  // The condition is written out here, not read from fixturesEnabled: Metro folds __DEV__ and
  // process.env.EXPO_PUBLIC_* only at the site, and drops the require when it is statically
  // false. Keep it equal to fixtures/enabled.ts.
  if (__DEV__ || process.env.EXPO_PUBLIC_FIXTURES === '1') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { fixtures } = require('./fixtures') as typeof import('./fixtures');
    return Object.hasOwn(fixtures, name) ? fixtures[name]! : null;
  }
  return null;
}

// One chain per file name: an open or a close of a file starts only when the one before it on the
// same file has settled (succeeded or failed). On the web a file cannot be opened while the
// connection that held it is still closing.
const chains = new Map<string, Promise<unknown>>();

function inChain<T>(fileName: string, job: () => Promise<T>): Promise<T> {
  const result = (chains.get(fileName) ?? Promise.resolve()).then(job);
  chains.set(
    fileName,
    result.catch(() => undefined),
  );
  return result;
}

// The database with a close that is part of its file's chain, and that closes once.
function chained(fileName: string, database: Database): Database {
  let closing: Promise<void> | undefined;
  return {
    ...database,
    close: () => (closing ??= inChain(fileName, () => database.close())),
  };
}

export type OpenOptions = {
  // Aborting it makes the opening give up: the database is closed inside the chain, so the next
  // opening of the file waits for that, and the call rejects with the signal's reason.
  signal?: AbortSignal;
};

// Opens izi.db, or fixture-<name>.db rebuilt from the fixture when fixtures are on and the
// name is known. A rejection (for example a second browser tab) reaches the caller. Openings and
// closings of one file run one after the other; close the result with its own close().
export async function openAppDatabase(
  fixtureName?: string | null,
  options: OpenOptions = {},
): Promise<Opened> {
  const { signal } = options;
  // Loaded here, not at the top, so Jest never imports expo-sqlite.
  const engine = loadEngineModule();
  const fixture = findFixture(fixtureName);
  const fileName = fixture ? `fixture-${fixture.name}.db` : APP_DATABASE;
  return inChain(fileName, async () => {
    signal?.throwIfAborted();
    let database: Database;
    if (fixture) {
      await engine.deleteExpoDatabase(fileName);
      database = await prepareDatabase(await engine.openExpoEngine(fileName), fixture);
    } else {
      database = await prepareDatabase(await engine.openExpoEngine(fileName), null);
      // A fixture visited earlier pinned the clock and the IDs; the real database gets the real ones.
      resetClock();
      resetIdSource();
    }
    if (signal?.aborted) {
      await database.close().catch(() => undefined);
      signal.throwIfAborted();
    }
    return { database: chained(fileName, database), fixture: fixture ? fixture.name : null };
  });
}
