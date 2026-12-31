import { createTestDatabase } from './db/testing/test-database';
import { migrate } from './db/migrate';
import { migrations } from './db/migrations';
import { ensureIdentity } from './identity/identity';
import { createMemoryKeyStore } from './identity/key-store';
import { keepSiteData, siteDataState } from './keep-site-data';
import { setName } from './me';

jest.mock('expo-crypto', () => jest.requireActual('./testing/expo-crypto-node'));

describe('keepSiteData', () => {
  it('asks the browser and says what it answered', async () => {
    const persist = jest.fn(async () => true);
    expect(await keepSiteData({ persist })).toBe('kept');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(await keepSiteData({ persist: async () => false })).toBe('not-kept');
  });

  it('where there is nothing to ask (the phones), it does nothing', async () => {
    expect(await keepSiteData(undefined)).toBe('unsupported');
    expect(await keepSiteData({})).toBe('unsupported');
    // Under Jest, as on the phones, the real navigator has no storage.
    expect(await keepSiteData()).toBe('unsupported');
  });

  it('a browser that fails to answer is one that does not keep the data', async () => {
    const persist = async () => {
      throw new Error('not allowed');
    };
    expect(await keepSiteData({ persist })).toBe('not-kept');
  });
});

describe('siteDataState', () => {
  it('reads the state without asking for anything', async () => {
    const persist = jest.fn(async () => true);
    expect(await siteDataState({ persist, persisted: async () => false })).toBe('not-kept');
    expect(await siteDataState({ persist, persisted: async () => true })).toBe('kept');
    expect(persist).not.toHaveBeenCalled();
    expect(await siteDataState({})).toBe('unsupported');
  });
});

describe('saving a name', () => {
  const navigatorOf = () => globalThis as { navigator?: { storage?: unknown } };
  let hadNavigator: boolean;
  let storageBefore: unknown;

  beforeEach(() => {
    hadNavigator = navigatorOf().navigator !== undefined;
    if (!hadNavigator) navigatorOf().navigator = {};
    storageBefore = navigatorOf().navigator!.storage;
  });

  afterEach(() => {
    if (hadNavigator) navigatorOf().navigator!.storage = storageBefore;
    else delete navigatorOf().navigator;
  });

  async function identified() {
    const database = createTestDatabase();
    await migrate(database, migrations);
    await ensureIdentity(database, createMemoryKeyStore());
    return database;
  }

  it('asks the browser to keep the data, at once and every time', async () => {
    const persist = jest.fn(async () => false);
    navigatorOf().navigator!.storage = { persist };
    const database = await identified();

    const saving = setName(database, 'Ana');
    // Before the name is written: a browser that asks the person needs the press.
    expect(persist).toHaveBeenCalledTimes(1);
    await saving;
    await setName(database, 'Ana K');
    expect(persist).toHaveBeenCalledTimes(2);
    await database.close();
  });

  it('a name that is not valid asks nothing', async () => {
    const persist = jest.fn(async () => true);
    navigatorOf().navigator!.storage = { persist };
    const database = await identified();
    await expect(setName(database, '   ')).rejects.toThrow();
    expect(persist).not.toHaveBeenCalled();
    await database.close();
  });

  it('a browser that fails to answer does not fail the save', async () => {
    navigatorOf().navigator!.storage = {
      persist: async () => {
        throw new Error('not allowed');
      },
    };
    const database = await identified();
    await setName(database, 'Ana');
    expect(await database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    await database.close();
  });
});
