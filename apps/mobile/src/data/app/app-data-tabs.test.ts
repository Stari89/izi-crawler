import { resetClock } from '../clock';
import { startCrawl } from '../crawls';
import type { Engine } from '../db/types';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { resetIdSource } from '../ids';
import { setName } from '../me';
import { resetOnline } from '../online';
import { openAppDatabase } from '../open';
import { createFakeServer, type FakeServer } from '../sync/testing/fake-server';
import { type AppData, type AppDataState, createAppData } from './app-data';
import { DatabaseChangingError } from './switching-database';
import { createLocksTabHold, FILES_LOCK } from './tab-hold';
import { createFakeBrowser, type FakeBrowser, type FakeTab } from './testing/fake-locks';

// Two or three browser tabs of one site: an AppData each, over the same files, the same key
// store (localStorage is the site's, not the tab's) and the same browser's locks.

jest.mock('expo-crypto', () => jest.requireActual('../testing/expo-crypto-node'));
jest.mock('expo-network', () => ({
  NetworkStateType: { UNKNOWN: 'UNKNOWN' },
  getNetworkStateAsync: async () => ({}),
  addNetworkStateListener: () => ({ remove: () => undefined }),
}));

// The site's files, as the browser gives them out: the first tab that opens a database gets all
// of them, and keeps them when it closes the database. Only letting go of the files (or closing
// the tab) frees them for another tab. Which tab is asking is read from the lock every tab holds
// while it opens, closes or frees: the engine itself cannot tell the tabs of a test apart.
const mockFiles = new Map<string, Engine>();
const mockEvents: string[] = [];
let mockBrowser: FakeBrowser;
let mockFilesHeldBy: object | null = null;
let mockOpenFailure: Error | null = null;
jest.mock('../db/expo-engine', () => {
  const { FILES_LOCK } = jest.requireActual('./tab-hold') as typeof import('./tab-hold');
  const askingTab = () => mockBrowser.holderOf(FILES_LOCK);
  return {
    openExpoEngine: async (name: string) => {
      if (mockOpenFailure) throw mockOpenFailure;
      const tab = askingTab();
      if (tab === null) throw new Error('A tab opened a database without holding the files lock');
      if (mockFilesHeldBy !== null && mockFilesHeldBy !== tab) {
        throw new Error('No modification allowed: another tab has the files');
      }
      mockFilesHeldBy = tab;
      mockEvents.push(`open ${name}`);
      let engine = mockFiles.get(name);
      if (!engine)
        mockFiles.set(
          name,
          (engine = jest.requireActual('../db/testing/node-engine').createNodeEngine() as Engine),
        );
      return {
        ...engine,
        close: async () => {
          mockEvents.push(`close ${name}`);
        },
      };
    },
    deleteExpoDatabase: async (name: string) => {
      await mockFiles.get(name)?.close();
      mockFiles.delete(name);
    },
    releaseExpoFiles: async () => {
      if (mockFilesHeldBy !== null && mockFilesHeldBy === askingTab()) {
        mockFilesHeldBy = null;
        mockEvents.push('files let go');
      }
      return true;
    },
  };
});

let server: FakeServer;
let keyStore: KeyStore;
let browser: FakeBrowser;
let apps: AppData[];
let tabs: FakeTab[];

// A tab is a page of its own: what open.ts remembers (which files this page has open, the
// fixture's pin) is the tab's, not the browser's.
function newTab(options: { tabWaitMs?: number; freesFiles?: boolean } = {}): {
  app: AppData;
  tab: FakeTab;
} {
  const tab = browser.tab();
  let inThisTab!: typeof import('../open');
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    inThisTab = require('../open') as typeof import('../open');
  });
  const app = createAppData({
    open: (fixture) => inThisTab.openAppDatabase(fixture),
    createApi: () => server,
    deviceKeyStore: keyStore,
    tabHold: createLocksTabHold(tab),
    releaseFiles: options.freesFiles === false ? undefined : inThisTab.releaseAppFiles,
    tabWaitMs: options.tabWaitMs,
  });
  apps.push(app);
  tabs.push(tab);
  return { app, tab };
}

beforeEach(() => {
  server = createFakeServer();
  keyStore = createMemoryKeyStore();
  browser = mockBrowser = createFakeBrowser();
  apps = [];
  tabs = [];
  mockOpenFailure = null;
  mockEvents.length = 0;
});

afterEach(async () => {
  for (const app of apps) await app.close();
  for (const tab of tabs) tab.close();
  for (const engine of mockFiles.values()) await engine.close();
  mockFiles.clear();
  mockFilesHeldBy = null;
  resetOnline();
  resetClock();
  resetIdSource();
});

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 2000;
  while (Date.now() < end) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(
    `Timed out waiting until ${what}; states: ${apps.map((app) => JSON.stringify(app.state())).join(', ')}; events: ${mockEvents.join(', ')}`,
  );
}

const pause = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const kindOf = (app: AppData) => app.state().kind;
const isOpen = (app: AppData, fixture: string | null = null) => {
  const state: AppDataState = app.state();
  return state.kind === 'open' && state.fixture === fixture;
};

async function opened(app: AppData, fixture: string | null = null): Promise<void> {
  app.open(fixture);
  await until(() => isOpen(app, fixture), `the database ${fixture ?? 'of the app'} is open`);
}

describe('the newest tab wins', () => {
  it('a second tab takes the data, and the first closes its database before the second opens it', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab says the app is elsewhere');
    expect(a.state()).toEqual({ kind: 'elsewhere', isFirst: false });
    expect(mockEvents).toEqual(['open izi.db', 'close izi.db', 'files let go', 'open izi.db']);
  });

  it('a tab that cannot free its files leaves the newer tab with a failed open, which works once the old tab is closed', async () => {
    const first = newTab({ freesFiles: false });
    const b = newTab().app;
    await opened(first.app);
    b.open(null);
    await until(() => kindOf(b) === 'failed', 'the second tab could not open the files');
    expect(kindOf(first.app)).toBe('elsewhere');

    first.tab.close();
    mockFilesHeldBy = null;
    b.retry();
    await until(() => isOpen(b), 'the second tab has the data');
  });

  it('the second tab has what the first wrote, and sends what the first had not sent', async () => {
    const a = newTab().app;
    const b = newTab().app;
    server.offline(true);
    await opened(a);
    await setName(a.database, 'Ana');
    await startCrawl(a.database);
    await pause();
    expect(server.persons.size).toBe(0);

    await opened(b);
    expect(await b.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    server.offline(false);
    b.requestSync();
    await until(
      () => [...server.persons.values()].some((p) => p.name === 'Ana'),
      'the name arrived from the second tab',
    );
    await until(() => server.crawls.size === 1, 'the crawl arrived from the second tab');
  });

  it('the tab that lost stops its sync: it asks the server nothing more', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await setName(a.database, 'Ana');
    await until(() => server.persons.size === 1, 'the first tab registered');
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    await until(() => {
      const state = b.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the second tab's sync is idle");
    a.requestSync();
    const before = server.calls.length;
    await pause(60);
    expect(server.calls.length).toBe(before);
  });

  it('the screens of the tab that lost wait for their reads, and a write is refused', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');

    let answer: unknown = 'none yet';
    void a.database.get('SELECT COUNT(*) AS n FROM identity').then((row) => (answer = row));
    await pause();
    expect(answer).toBe('none yet');
    await expect(a.database.run("UPDATE me SET name = 'x'")).rejects.toBeInstanceOf(
      DatabaseChangingError,
    );

    // "Use it here": the read that waited is answered by the database, open again.
    a.useHere();
    await until(() => isOpen(a), 'the first tab has the data again');
    await until(() => answer !== 'none yet', 'the read was answered');
    expect(answer).toEqual({ n: 1 });
    await until(() => kindOf(b) === 'elsewhere', 'the second tab lost in turn');
    expect(mockEvents).toEqual([
      'open izi.db',
      'close izi.db',
      'files let go',
      'open izi.db',
      'close izi.db',
      'files let go',
      'open izi.db',
    ]);
  });

  it('of three tabs only the newest has the data, and any of them can take it back', async () => {
    const a = newTab().app;
    const b = newTab().app;
    const c = newTab().app;
    await opened(a);
    await opened(b);
    await opened(c);
    await until(() => kindOf(a) === 'elsewhere' && kindOf(b) === 'elsewhere', 'two tabs lost');

    a.useHere();
    await until(() => isOpen(a), 'the first tab has the data again');
    await until(() => kindOf(c) === 'elsewhere', 'the third tab lost');
    expect(kindOf(b)).toBe('elsewhere');
    expect(mockEvents.filter((event) => event.startsWith('open'))).toHaveLength(4);
  });

  it('a tab that opens while another still waits for the data leaves that one with nothing', async () => {
    const a = newTab().app;
    const b = newTab().app;
    const c = newTab().app;
    await opened(a);
    // The three at once: the second and the third both ask before the first has closed.
    b.open(null);
    c.open(null);
    await until(() => isOpen(c), 'the third tab has the data');
    await until(() => kindOf(a) === 'elsewhere' && kindOf(b) === 'elsewhere', 'two tabs lost');
    // The second never had a database open.
    expect(b.state()).toEqual({ kind: 'elsewhere', isFirst: true });
    expect(mockEvents).toEqual(['open izi.db', 'close izi.db', 'files let go', 'open izi.db']);
  });

  it('the tab that lost takes the data back by itself when the newer tab is closed', async () => {
    const a = newTab().app;
    const second = newTab();
    await opened(a);
    await opened(second.app);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');

    // The person closes the tab: nothing in it runs any more, and the browser closes its files.
    second.tab.close();
    mockFilesHeldBy = null;
    await until(() => isOpen(a), 'the first tab has the data again');
  });

  it('a route that names another database does not take the data back; "Use it here" then opens that one', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');

    a.open('named');
    a.retry();
    await pause();
    expect(kindOf(a)).toBe('elsewhere');
    expect(isOpen(b)).toBe(true);

    a.useHere();
    await until(() => isOpen(a, 'named'), 'the first tab has the fixture open');
    await until(() => kindOf(b) === 'elsewhere', 'the second tab lost');
  });

  it('a tab on a fixture and a tab on the real database take the data from each other too', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a, 'named');
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the fixture tab lost');
    a.useHere();
    await until(() => isOpen(a, 'named'), 'the fixture tab is back on its fixture');
    await until(() => kindOf(b) === 'elsewhere', 'the other tab lost');
  });

  it('a tab whose database did not open still gives the data up', async () => {
    const a = newTab().app;
    const b = newTab().app;
    mockOpenFailure = new Error('the disk is full');
    a.open(null);
    await until(() => kindOf(a) === 'failed', 'the first tab failed to open');
    mockOpenFailure = null;
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab says the app is elsewhere');
    expect(a.state()).toEqual({ kind: 'elsewhere', isFirst: true });
  });

  it('while the tab that has the data is busy, the newer one says that it waits, then opens', async () => {
    const a = newTab().app;
    const b = newTab({ tabWaitMs: 20 }).app;
    await opened(a);
    await setName(a.database, 'Ana');
    await until(() => server.persons.size === 1, 'the first tab registered');
    const crawlId = await startCrawl(a.database);
    await until(() => server.crawls.size === 1, 'the crawl arrived');
    await until(() => {
      const state = a.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the first tab's sync is idle");
    // The first tab is in the middle of a call to the server that takes a while.
    server.slow(150);
    const ending = a.endCrawl(crawlId);
    await pause(5);

    b.open(null);
    await until(
      () =>
        b.state().kind === 'opening' && (b.state() as { waitsForTab?: true }).waitsForTab === true,
      'the second tab says it waits for the other tab',
    );
    expect(await ending).toBe('ended');
    await until(() => isOpen(b), 'the second tab has the data');
    expect(await b.database.get('SELECT ended_at IS NOT NULL AS ended FROM crawls')).toEqual({
      ended: 1,
    });
  });

  it('closing the app in a tab lets the tab that waits have the data', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    await b.close();
    await until(() => isOpen(a), 'the first tab has the data again');
  });

  it('"Use it here" does nothing in the tab that has the data', async () => {
    const a = newTab().app;
    await opened(a);
    a.useHere();
    await pause();
    expect(isOpen(a)).toBe(true);
    expect(mockEvents).toEqual(['open izi.db']);
  });
});

describe('without the tab rule (the phones)', () => {
  it('the database opens as before', async () => {
    // The mock engine asks who holds the files lock; here a stand-in does, for the whole test.
    void browser.tab().request(FILES_LOCK, {}, () => new Promise(() => undefined));
    const app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => server,
      deviceKeyStore: keyStore,
    });
    apps.push(app);
    await opened(app);
    app.useHere();
    await pause();
    expect(isOpen(app)).toBe(true);
  });
});
