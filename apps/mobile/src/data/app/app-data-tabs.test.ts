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
import { ApiUnreachableError, type SyncApi } from '../sync/api';
import { createLocksTabHold, FILES_LOCK, type TabHold } from './tab-hold';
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
function newTab(
  options: {
    tabWaitMs?: number;
    takeBackDelayMs?: number;
    // What letting go of the files does: 'no' is a page with nothing for it, 'fails' is a
    // worker that does not answer, 'throws' one that breaks.
    freesFiles?: 'no' | 'fails' | 'throws';
    hold?: (hold: TabHold) => TabHold;
    api?: () => SyncApi;
  } = {},
): {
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
    createApi: options.api ?? (() => server),
    deviceKeyStore: keyStore,
    tabHold: (options.hold ?? ((hold) => hold))(createLocksTabHold(tab)),
    releaseFiles:
      options.freesFiles === 'no'
        ? undefined
        : options.freesFiles === 'fails'
          ? async () => false
          : options.freesFiles === 'throws'
            ? async () => {
                throw new Error('The worker broke');
              }
            : inThisTab.releaseAppFiles,
    tabWaitMs: options.tabWaitMs,
    // Short, so that a test does not wait a second for a tab to take the data back.
    takeBackDelayMs: options.takeBackDelayMs ?? 20,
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

  it.each(['no', 'fails', 'throws'] as const)(
    'a tab that cannot free its files (%s) still gives the data up: the newer tab gets a failed open, which works once the old tab is closed',
    async (freesFiles) => {
      const first = newTab({ freesFiles });
      const b = newTab().app;
      await opened(first.app);
      b.open(null);
      await until(() => kindOf(b) === 'failed', 'the second tab could not open the files');
      await until(() => kindOf(first.app) === 'elsewhere', 'the first tab gave the data up');
      expect(browser.holderOf(FILES_LOCK)).not.toBe(first.tab);

      // The person closes the old tab: the browser closes its files.
      first.tab.close();
      mockFilesHeldBy = null;
      b.retry();
      await until(() => isOpen(b), 'the second tab has the data');
    },
  );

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
    const stateOfA = a.state();
    const runnerOfA = stateOfA.kind === 'open' ? stateOfA.runner! : null!;
    expect(runnerOfA).toBeTruthy();
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    await until(() => {
      const state = b.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the second tab's sync is idle");
    a.requestSync();
    const before = server.calls.length;
    // Asked directly too: a runner that was left running would answer this.
    runnerOfA.requestSync({ always: true });
    await pause(60);
    expect(server.calls.length).toBe(before);
  });

  it('the tab that lost ends its calls to the server at once: the newer tab does not wait for an answer', async () => {
    // Each session's own connection to the server, which close() really closes.
    const made: { isClosed: boolean }[] = [];
    const closingApi = (): SyncApi => {
      const mine = { isClosed: false };
      made.push(mine);
      let endNow: ((error: Error) => void) | null = null;
      const guarded =
        <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
        (...args: A): Promise<R> => {
          if (mine.isClosed) return Promise.reject(new ApiUnreachableError('closed'));
          return Promise.race([
            call(...args),
            new Promise<never>((_resolve, reject) => (endNow = reject)),
          ]);
        };
      return {
        registerDevice: guarded(server.registerDevice),
        challenge: guarded(server.challenge),
        token: guarded(server.token),
        push: guarded(server.push),
        pull: guarded(server.pull),
        endCrawl: guarded(server.endCrawl),
        leaveCrawl: guarded(server.leaveCrawl),
        changeCrawlSettings: guarded(server.changeCrawlSettings),
        lookUpInvite: guarded(server.lookUpInvite),
        askToJoin: guarded(server.askToJoin),
        cancelJoinRequest: guarded(server.cancelJoinRequest),
        answerJoinRequest: guarded(server.answerJoinRequest),
        removeMember: guarded(server.removeMember),
        makeAdmin: guarded(server.makeAdmin),
        stepDown: guarded(server.stepDown),
        deleteMe: guarded(server.deleteMe),
        close() {
          mine.isClosed = true;
          endNow?.(new ApiUnreachableError('closed'));
        },
      };
    };
    const a = newTab({ api: closingApi }).app;
    const b = newTab().app;
    await opened(a);
    await setName(a.database, 'Ana');
    await until(() => server.persons.size === 1, 'the first tab registered');
    const crawlId = await startCrawl(a.database);
    await until(() => server.crawls.size === 1, 'the crawl arrived');
    await until(() => {
      const state = a.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the first tab's sync is idle");

    // The first tab is in the middle of a call that the server takes very long to answer.
    server.slow(1500);
    const ending = a.endCrawl(crawlId);
    await pause(5);
    const started = Date.now();
    b.open(null);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab gave the data up');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await ending).not.toBe('ended');
    expect(made).toEqual([{ isClosed: true }]);
    server.slow(0);
    await until(() => isOpen(b), 'the second tab has the data');

    // Taking the data back makes a new connection: the closed one would send nothing.
    a.useHere();
    await until(() => isOpen(a), 'the first tab has the data again');
    expect(made).toEqual([{ isClosed: true }, { isClosed: false }]);
    await setName(a.database, 'Ana K');
    await until(
      () => [...server.persons.values()].some((person) => person.name === 'Ana K'),
      'the new name arrived through the new connection',
    );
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

  it('a tab that is loaded again keeps the data: the tab that lost does not take it in between', async () => {
    const a = newTab({ takeBackDelayMs: 60 }).app;
    const second = newTab();
    await opened(a);
    await opened(second.app);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    mockEvents.length = 0;

    // A reload: the page goes, and the same tab's new page takes the data a moment later.
    second.tab.close();
    mockFilesHeldBy = null;
    await pause(10);
    const again = newTab().app;
    const seen: string[] = [];
    a.onState(() => seen.push(kindOf(a)));
    await opened(again);
    await pause(120);
    expect(isOpen(again)).toBe(true);
    expect(kindOf(a)).toBe('elsewhere');
    // Its message never gave way to anything: it looked, and the data was not free.
    expect(seen).toEqual([]);
    expect(mockEvents).toEqual(['open izi.db']);

    // And when that tab is closed for good, the first one still comes back.
    tabs[tabs.length - 1]!.close();
    mockFilesHeldBy = null;
    await until(() => isOpen(a), 'the first tab has the data again');
  });

  it('of two tabs that lost, one takes the data back when the newest is closed, and the other does not take it from that one', async () => {
    const a = newTab().app;
    const b = newTab().app;
    const third = newTab();
    await opened(a);
    await opened(b);
    await opened(third.app);
    await until(
      () => kindOf(a) === 'elsewhere' && kindOf(b) === 'elsewhere',
      'the first two tabs lost',
    );
    mockEvents.length = 0;

    third.tab.close();
    mockFilesHeldBy = null;
    await until(() => isOpen(a) || isOpen(b), 'one of the two has the data');
    await pause(120);
    expect([kindOf(a), kindOf(b)].sort()).toEqual(['elsewhere', 'open']);
    expect(mockEvents).toEqual(['open izi.db']);
  });

  it('"Use it here" pressed twice opens the database once', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    mockEvents.length = 0;
    a.useHere();
    a.useHere();
    await until(() => isOpen(a), 'the first tab has the data again');
    await until(() => kindOf(b) === 'elsewhere', 'the second tab lost');
    await pause(60);
    expect(mockEvents).toEqual(['close izi.db', 'files let go', 'open izi.db']);
    expect(isOpen(a)).toBe(true);
  });

  it('a tab that took the data back and lost it again still comes back by itself, once', async () => {
    const a = newTab().app;
    const second = newTab();
    await opened(a);
    await opened(second.app);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    a.useHere();
    await until(() => isOpen(a), 'the first tab has the data again');
    second.app.useHere();
    await until(() => isOpen(second.app), 'the second tab took it back');
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost again');
    mockEvents.length = 0;

    second.tab.close();
    mockFilesHeldBy = null;
    await until(() => isOpen(a), 'the first tab has the data again');
    await pause(60);
    expect(mockEvents).toEqual(['open izi.db']);
  });

  it('an app that was closed while it said "open in another tab" stays closed when that tab goes', async () => {
    const a = newTab().app;
    const second = newTab();
    await opened(a);
    await opened(second.app);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    await a.close();
    mockEvents.length = 0;

    second.tab.close();
    mockFilesHeldBy = null;
    await pause(120);
    expect(mockEvents).toEqual([]);
    expect(isOpen(a)).toBe(false);
  });

  it('a tab whose own try to take the data back is refused keeps its message, and "Use it here" still works', async () => {
    let refuses = false;
    const first = newTab({
      hold: (hold) => ({
        ...hold,
        take: (opts) =>
          refuses && opts?.onlyIfFree
            ? Promise.reject(new Error('The browser said no'))
            : hold.take(opts),
      }),
    });
    const second = newTab();
    await opened(first.app);
    await opened(second.app);
    await until(() => kindOf(first.app) === 'elsewhere', 'the first tab lost');
    refuses = true;
    const seen: string[] = [];
    first.app.onState(() => seen.push(kindOf(first.app)));

    second.tab.close();
    mockFilesHeldBy = null;
    await pause(120);
    expect(kindOf(first.app)).toBe('elsewhere');
    expect(seen).toEqual([]);

    first.app.useHere();
    await until(() => isOpen(first.app), 'the first tab has the data again');
  });

  it('a browser that refuses the lock leaves a failed open, and "Try again" asks once more', async () => {
    let refuses = true;
    const a = newTab({
      hold: (hold) => ({
        ...hold,
        take: (opts) =>
          refuses ? Promise.reject(new Error('The browser said no')) : hold.take(opts),
      }),
    }).app;
    a.open(null);
    await until(() => kindOf(a) === 'failed', 'the open failed');
    expect(a.state()).toEqual({ kind: 'failed', isFirst: true, message: 'The browser said no' });
    refuses = false;
    a.retry();
    await until(() => isOpen(a), 'the tab has the data');
  });

  it('a tab that loses the data in the middle of its open finishes, closes and gives it up', async () => {
    const a = newTab().app;
    const b = newTab().app;
    a.open(null);
    await until(() => mockEvents.includes('open izi.db'), 'the first tab is opening its database');
    b.open(null);
    await until(() => isOpen(b), 'the second tab has the data');
    expect(kindOf(a)).toBe('elsewhere');
    expect(mockEvents).toEqual(['open izi.db', 'close izi.db', 'files let go', 'open izi.db']);
  });

  it('a tab that loses the data while it changes to a fixture gives it up, and "Use it here" opens the fixture', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    a.open('in-a-crawl');
    b.open(null);
    await until(() => isOpen(b), 'the second tab has the data');
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    a.useHere();
    await until(() => isOpen(a, 'in-a-crawl'), 'the first tab has its fixture');
  });

  it('"Waiting for another tab" stays until the database is open', async () => {
    const a = newTab().app;
    const b = newTab({ tabWaitMs: 20 }).app;
    await opened(a);
    await setName(a.database, 'Ana');
    await until(() => server.persons.size === 1, 'the first tab registered');
    const crawlId = await startCrawl(a.database);
    await until(() => server.crawls.size === 1, 'the crawl arrived');
    server.slow(150);
    const ending = a.endCrawl(crawlId);
    await pause(5);

    const seen: string[] = [];
    b.onState(() => {
      const state = b.state();
      seen.push(
        state.kind === 'opening' ? (state.waitsForTab ? 'waiting' : 'opening') : state.kind,
      );
    });
    b.open(null);
    await ending;
    await until(() => isOpen(b), 'the second tab has the data');
    // Never back to a plain "opening": a page's first open would show nothing then.
    expect(seen.filter((kind, i) => kind !== seen[i - 1])).toEqual(['opening', 'waiting', 'open']);
  });

  it('an app that is closed just as it loses the data does not say "open in another tab", and does not come back', async () => {
    const a = newTab().app;
    const second = newTab();
    await opened(a);
    second.app.open(null);
    await a.close();
    await until(() => isOpen(second.app), 'the second tab has the data');
    await pause(60);
    expect(kindOf(a)).not.toBe('elsewhere');

    second.tab.close();
    mockFilesHeldBy = null;
    await pause(120);
    expect(isOpen(a)).toBe(false);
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
