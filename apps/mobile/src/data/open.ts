import { resetClock, setClock } from './clock';
import type { Database, Engine } from './db/types';
import { createDatabase } from './db/database';
import { migrate } from './db/migrate';
import { migrations } from './db/migrations';
import type { Fixture } from './fixtures/types';
import { resetIdSource, setIdSource } from './ids';

export type Opened = { database: Database; fixture: string | null };

// The file is open already: a second connection would have its own queue and its own listeners.
export class DatabaseAlreadyOpenError extends Error {
  constructor(fileName: string) {
    super(`The database ${fileName} is already open`);
    this.name = 'DatabaseAlreadyOpenError';
  }
}

const APP_DATABASE = 'izi.db';

// A counting source of valid UUID text: the same sequence every time.
function countingIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
  };
}

// Migrates, and loads the fixture in one transaction. Pins nothing.
async function buildDatabase(engine: Engine, fixture: Fixture | null): Promise<Database> {
  const database = createDatabase(engine);
  try {
    await migrate(database, migrations);
    if (fixture) await database.transaction((tx) => fixture.load(tx));
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
  return database;
}

// The clock and the ID source are process-wide, so a fixture's pin is owned by one open database:
// only the owner's close, or another open, takes it away.
let pinOwner: symbol | null = null;

function pin(fixture: Fixture): symbol {
  const owner = Symbol(fixture.name);
  pinOwner = owner;
  const pinned = new Date(fixture.clock);
  setClock(() => new Date(pinned));
  setIdSource(countingIds());
  return owner;
}

function unpin(owner: symbol | null): void {
  if (owner !== null && pinOwner !== owner) return;
  pinOwner = null;
  resetClock();
  resetIdSource();
}

// The same steps on any engine, for tests: migrate, and with a fixture load it and pin the clock
// and the IDs (nothing unpins them; a test resets them). openAppDatabase does not use this: it
// pins only once its open has succeeded and was not given up, and unpins on close.
export async function prepareDatabase(engine: Engine, fixture: Fixture | null): Promise<Database> {
  const database = await buildDatabase(engine, fixture);
  if (fixture) pin(fixture);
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
    const { fixtureLibrary } = require('./fixtures') as typeof import('./fixtures');
    // The marker is read here, so the fixtures cannot be in a bundle without it.
    const { marker, fixtures } = fixtureLibrary;
    if (!marker) return null;
    return Object.hasOwn(fixtures, name) ? fixtures[name]! : null;
  }
  return null;
}

// The fixture's name when fixtures are on in this build and the name is one of them; else null,
// and the app's own database is the one that opens.
export function resolveFixtureName(name: string | null | undefined): string | null {
  return findFixture(name)?.name ?? null;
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

// The files that are open now. A file leaves when its close has ended, also a failed one: the
// connection is not usable after it either way.
const openFiles = new Set<string>();

// The database with a close that is part of its file's chain, and that closes once.
function chained(fileName: string, database: Database, pinned: symbol | null): Database {
  let closing: Promise<void> | undefined;
  return {
    ...database,
    close: () =>
      (closing ??= inChain(fileName, async () => {
        try {
          await database.close();
        } finally {
          openFiles.delete(fileName);
          if (pinned) unpin(pinned);
        }
      })),
  };
}

export type OpenOptions = {
  // Aborting it makes the opening give up: the database is closed inside the chain, so the next
  // opening of the file waits for that, and the call rejects with the signal's reason.
  signal?: AbortSignal;
};

// Opens izi.db, or fixture-<name>.db rebuilt from the fixture when fixtures are on and the
// name is known. A rejection (for example a second browser tab) reaches the caller. Openings and
// closings of one file run one after the other; close the result with its own close(). A file
// that is open is not opened again: that rejects with DatabaseAlreadyOpenError until its close
// has ended.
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
    if (openFiles.has(fileName)) throw new DatabaseAlreadyOpenError(fileName);
    let database: Database;
    if (fixture) {
      await engine.deleteExpoDatabase(fileName);
      database = await buildDatabase(await engine.openExpoEngine(fileName), fixture);
    } else {
      database = await buildDatabase(await engine.openExpoEngine(fileName), null);
    }
    if (signal?.aborted) {
      await database.close().catch(() => undefined);
      signal.throwIfAborted();
    }
    // Only now, with the open done and not given up: an open that is aborted pins nothing.
    let pinned: symbol | null = null;
    if (fixture) {
      pinned = pin(fixture);
    } else {
      // A fixture visited earlier pinned the clock and the IDs; the real database gets the real ones.
      unpin(null);
    }
    openFiles.add(fileName);
    return {
      database: chained(fileName, database, pinned),
      fixture: fixture ? fixture.name : null,
    };
  });
}

// The web only: lets go of the database files themselves, for another browser tab, once every
// database here is closed. True when they are free (always, on the phones). Never rejects.
export async function releaseAppFiles(): Promise<boolean> {
  try {
    return await loadEngineModule().releaseExpoFiles();
  } catch {
    return false;
  }
}
