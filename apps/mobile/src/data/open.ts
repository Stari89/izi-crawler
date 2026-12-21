import { setClock } from './clock';
import type { Database, Engine } from './db/types';
import { createDatabase } from './db/database';
import { migrate } from './db/migrate';
import { migrations } from './db/migrations';
import type { Fixture } from './fixtures/types';
import { setIdSource } from './ids';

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

// Opens izi.db, or fixture-<name>.db rebuilt from the fixture when fixtures are on and the
// name is known. A rejection (for example a second browser tab) reaches the caller.
export async function openAppDatabase(fixtureName?: string | null): Promise<Opened> {
  // Loaded here, not at the top, so Jest never imports expo-sqlite.
  const engine = loadEngineModule();
  const fixture = findFixture(fixtureName);
  if (!fixture) {
    return { database: await prepareDatabase(await engine.openExpoEngine(APP_DATABASE), null), fixture: null };
  }
  const fileName = `fixture-${fixture.name}.db`;
  await engine.deleteExpoDatabase(fileName);
  const database = await prepareDatabase(await engine.openExpoEngine(fileName), fixture);
  return { database, fixture: fixture.name };
}


