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
import type { PageVisibility } from './page-visibility';
import { createLocksTabHold, FILES_LOCK, TAB_LOCK, type TabHold } from './tab-hold';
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
// When set, an open waits for it after it has begun: for a test that acts in the middle.
let mockOpenGate: Promise<void> | null = null;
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
      await mockOpenGate;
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
    // A phone's or a tablet's browser: the tab lets go of the data while its page is hidden.
    page?: FakePage;
    shownWaitMs?: number;
    // In place of letting go of the files: for a tab that is frozen in the middle of it.
    releaseFiles?: () => Promise<unknown>;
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
    releaseFiles: options.releaseFiles
      ? options.releaseFiles
      : options.freesFiles === 'no'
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
    pageVisibility: options.page?.visibility,
    // Long, so that a slow machine never turns a wait into "open in another tab": the tests
    // that want that message set a short one.
    shownWaitMs: options.shownWaitMs ?? 1500,
  });
  apps.push(app);
  tabs.push(tab);
  return { app, tab };
}

// A page of a touch device's browser, which the test hides and shows as the person does by
// changing tabs. The listeners are called inside hide() and show(), as the browser calls them
// inside its event.
type FakePage = { visibility: PageVisibility; hide(): void; show(): void };

function fakePage(startsHidden = false): FakePage {
  let isHidden = startsHidden;
  const listeners = new Set<() => void>();
  const set = (hidden: boolean) => {
    isHidden = hidden;
    for (const listener of [...listeners]) listener();
  };
  return {
    visibility: {
      isHidden: () => isHidden,
      onChange(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    },
    hide: () => set(true),
    show: () => set(false),
  };
}

// A tab of a touch device, with its page.
function touchTab(options: Parameters<typeof newTab>[0] & { startsHidden?: boolean } = {}) {
  const page = fakePage(options.startsHidden);
  return { ...newTab({ ...options, page }), page };
}

// Each session's own connection to the server, which close() really closes.
function closingApiInto(made: { isClosed: boolean }[]): () => SyncApi {
  return (): SyncApi => {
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
      undoCheckIn: guarded(server.undoCheckIn),
      changeVenue: guarded(server.changeVenue),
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
}

beforeEach(() => {
  server = createFakeServer();
  keyStore = createMemoryKeyStore();
  browser = mockBrowser = createFakeBrowser();
  apps = [];
  tabs = [];
  mockOpenFailure = null;
  mockOpenGate = null;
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
    const made: { isClosed: boolean }[] = [];
    const closingApi = closingApiInto(made);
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

describe('on a touch device a hidden tab lets go of the data', () => {
  const holdsNothing = (tab: FakeTab) =>
    browser.holderOf(TAB_LOCK) !== tab && browser.holderOf(FILES_LOCK) !== tab;
  // A freeing of the files that does not end until the test says so: a tab that is slow, or
  // frozen, in the middle of its letting go.
  const gatedFiles = () => {
    let thaw!: () => void;
    const gate = new Promise<void>((resolve) => (thaw = resolve));
    return {
      thaw,
      releaseFiles: async () => {
        await gate;
        mockFilesHeldBy = null;
        mockEvents.push('files let go');
        return true;
      },
    };
  };
  const statesOf = (app: AppData): string[] => {
    const seen: string[] = [];
    app.onState(() => seen.push(kindOf(app)));
    return seen;
  };

  it('a tab that is hidden closes its database and lets go of both locks, with no other tab asking', async () => {
    const a = touchTab();
    await opened(a.app);
    // A page that is shown and is told so again does nothing.
    a.page.show();
    await pause();
    expect(mockEvents).toEqual(['open izi.db']);
    // The browser says it twice (the page is hidden, then left).
    a.page.hide();
    a.page.hide();
    await until(() => browser.holderOf(TAB_LOCK) === null, 'nobody has the data');
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
    expect(mockEvents).toEqual(['open izi.db', 'close izi.db', 'files let go']);
    // The cover, over the screens it had: not "open in another tab".
    expect(a.app.state()).toEqual({ kind: 'opening', isFirst: false });
    await expect(a.app.database.run("UPDATE me SET name = 'x'")).rejects.toBeInstanceOf(
      DatabaseChangingError,
    );
  });

  it('a second tab gets the data from a hidden tab that runs nothing any more, and the first gets it back when it is shown', async () => {
    const a = touchTab();
    const b = touchTab();
    const everSeenByA = statesOf(a.app);
    const everSeenByB = statesOf(b.app);
    await opened(a.app);
    // The person opens a new tab: the first goes to the background, and is frozen.
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the first tab let go');
    const seenByA = statesOf(a.app);

    // From here the first tab is as good as frozen: the test asks nothing of it. (Without the
    // rule it would still hold the files, and the second tab would wait for ever.)
    await opened(b.app);
    await pause(60);
    expect(seenByA).toEqual([]);

    // Back to the first tab: the second is hidden, the first is shown.
    b.page.hide();
    a.page.show();
    await until(() => isOpen(a.app), 'the first tab has the data again');
    await until(() => holdsNothing(b.tab), 'the second tab let go');
    expect(b.app.state()).toEqual({ kind: 'opening', isFirst: false });
    // Neither ever said "open in another tab".
    expect(everSeenByA).not.toContain('elsewhere');
    expect(everSeenByB).not.toContain('elsewhere');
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

  it('a tab that is shown a moment before the other is hidden waits for it, under the cover', async () => {
    const a = touchTab();
    const b = touchTab();
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the first tab let go');
    await opened(b.app);
    const seenByA = statesOf(a.app);
    const seenByB = statesOf(b.app);

    // The two events come in the other order.
    a.page.show();
    await pause(40);
    expect(kindOf(a.app)).toBe('opening');
    expect(isOpen(b.app)).toBe(true);
    b.page.hide();
    await until(() => isOpen(a.app), 'the first tab has the data again');
    expect(seenByA).not.toContain('elsewhere');
    expect(seenByB).not.toContain('elsewhere');
  });

  it('a tab that is shown never takes the data from a tab that is in front: it says where the app is', async () => {
    // A tablet with two windows side by side.
    const a = touchTab({ shownWaitMs: 40 });
    const b = touchTab();
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the first tab let go');
    await opened(b.app);
    mockEvents.length = 0;

    a.page.show();
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab says the app is elsewhere');
    await pause(60);
    expect(isOpen(b.app)).toBe(true);
    expect(mockEvents).toEqual([]);

    // "Use it here" is the person's word, and takes it.
    a.app.useHere();
    await until(() => isOpen(a.app), 'the first tab has the data');
    await until(() => kindOf(b.app) === 'elsewhere', 'the second tab lost');
  });

  it('a tab that says "open in another tab" gets the data by itself when the tab in front is hidden', async () => {
    const a = touchTab({ shownWaitMs: 40 });
    const b = touchTab();
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the first tab let go');
    await opened(b.app);
    a.page.show();
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab says the app is elsewhere');

    b.page.hide();
    await until(() => isOpen(a.app), 'the first tab has the data');
  });

  it('a hidden tab does not take the data back by itself when the newer tab is closed; it does when it is shown', async () => {
    const a = touchTab();
    const second = touchTab();
    await opened(a.app);
    // Both in front (a tablet): the first loses in the ordinary way.
    await opened(second.app);
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    a.page.hide();
    const seenByA = statesOf(a.app);

    second.tab.close();
    mockFilesHeldBy = null;
    await pause(120);
    expect(seenByA).toEqual([]);
    expect(browser.holderOf(TAB_LOCK)).toBeNull();

    a.page.show();
    await until(() => isOpen(a.app), 'the first tab has the data again');
  });

  it('a tab that loses the data while it is hidden and still closing does not wait to take it back', async () => {
    const a = touchTab();
    const b = touchTab();
    await opened(a.app);
    // Hidden, and a newer tab takes the data in the same moment.
    a.page.hide();
    await opened(b.app);
    await pause(60);
    expect(holdsNothing(a.tab)).toBe(true);
    b.page.hide();
    await until(() => browser.holderOf(TAB_LOCK) === null, 'the second tab let go');
    await pause(120);
    // Both hidden: neither takes anything.
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    expect(isOpen(a.app)).toBe(false);

    a.page.show();
    await until(() => isOpen(a.app), 'the first tab has the data again');
  });

  it('a page that is loaded hidden opens nothing, and takes nothing from the tab in front, until it is shown', async () => {
    const a = touchTab();
    await opened(a.app);
    const b = touchTab({ startsHidden: true });
    b.app.open(null);
    b.app.retry();
    await pause(60);
    expect(isOpen(a.app)).toBe(true);
    expect(b.app.state()).toEqual({ kind: 'opening', isFirst: true });
    expect(mockEvents).toEqual(['open izi.db']);

    a.page.hide();
    b.page.show();
    await until(() => isOpen(b.app), 'the second tab has the data');
    expect(a.app.state()).toEqual({ kind: 'opening', isFirst: false });
  });

  it('a hidden tab ends its calls to the server at once: it lets go without waiting for an answer', async () => {
    const made: { isClosed: boolean }[] = [];
    const a = touchTab({ api: closingApiInto(made) });
    await opened(a.app);
    await setName(a.app.database, 'Ana');
    await until(() => server.persons.size === 1, 'the tab registered');
    const crawlId = await startCrawl(a.app.database);
    await until(() => server.crawls.size === 1, 'the crawl arrived');
    await until(() => {
      const state = a.app.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the tab's sync is idle");

    // In the middle of a call that the server takes very long to answer.
    server.slow(1500);
    const callsBefore = server.calls.length;
    const ending = a.app.endCrawl(crawlId);
    await until(() => server.calls.length > callsBefore, 'the call is with the server');
    const started = Date.now();
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await ending).not.toBe('ended');
    expect(made).toEqual([{ isClosed: true }]);
    server.slow(0);

    // Shown again: a new connection, and the sync runs.
    a.page.show();
    await until(() => isOpen(a.app), 'the tab has the data again');
    expect(made).toEqual([{ isClosed: true }, { isClosed: false }]);
    await setName(a.app.database, 'Ana K');
    await until(
      () => [...server.persons.values()].some((person) => person.name === 'Ana K'),
      'the new name arrived',
    );
  });

  it('a tab that is hidden while it waits for a busy tab gives the taking up, and takes when it is shown', async () => {
    // An older tab (a desktop's way: it keeps the files until it has closed) that is busy.
    const older = (await createLocksTabHold(browser.tab()).take())!;
    const b = touchTab();
    b.app.open(null);
    await older.lost;
    await until(() => browser.holderOf(TAB_LOCK) === b.tab, 'the new tab took the data');

    b.page.hide();
    await until(() => browser.holderOf(TAB_LOCK) === null, 'the new tab gave the taking up');
    // The older tab lets go at last: the hidden tab must not get the files now.
    older.release();
    await pause(60);
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
    expect(isOpen(b.app)).toBe(false);
    expect(kindOf(b.app)).toBe('opening');

    b.page.show();
    await until(() => isOpen(b.app), 'the new tab has the data');
  });

  it('a tab that is hidden and shown again at once ends open, with a sync that works', async () => {
    const a = touchTab();
    await opened(a.app);
    a.page.hide();
    a.page.show();
    a.page.hide();
    a.page.show();
    await until(() => isOpen(a.app) && browser.holderOf(FILES_LOCK) === a.tab, 'the tab is open');
    await pause(60);
    expect(isOpen(a.app)).toBe(true);
    // It let go each time it was hidden, and every step ran in its turn.
    expect(mockEvents).toEqual([
      'open izi.db',
      'close izi.db',
      'files let go',
      'open izi.db',
      'close izi.db',
      'files let go',
      'open izi.db',
    ]);
    await setName(a.app.database, 'Ana');
    await until(
      () => [...server.persons.values()].some((person) => person.name === 'Ana'),
      'the name arrived',
    );
  });

  it('what a tab wrote just before it was hidden is in the next tab, which sends it', async () => {
    const a = touchTab();
    const b = touchTab();
    server.offline(true);
    await opened(a.app);
    // Not awaited: the write is on its way when the page is hidden.
    const written = setName(a.app.database, 'Ana');
    a.page.hide();
    await written;
    await until(() => holdsNothing(a.tab), 'the first tab let go');

    await opened(b.app);
    expect(await b.app.database.get('SELECT name FROM me')).toEqual({ name: 'Ana' });
    server.offline(false);
    b.app.requestSync();
    await until(
      () => [...server.persons.values()].some((person) => person.name === 'Ana'),
      'the name arrived from the second tab',
    );
  });

  it('a tab whose database did not open lets go when hidden, and tries again when shown', async () => {
    const a = touchTab();
    mockOpenFailure = new Error('the disk is full');
    a.app.open(null);
    await until(() => kindOf(a.app) === 'failed', 'the open failed');
    expect(browser.holderOf(TAB_LOCK)).toBe(a.tab);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    mockOpenFailure = null;
    a.page.show();
    await until(() => isOpen(a.app), 'the tab has the data');
  });

  it('an app that was closed while its page was hidden stays closed when the page is shown', async () => {
    const a = touchTab();
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    await a.app.close();
    mockEvents.length = 0;
    a.page.show();
    await pause(120);
    expect(mockEvents).toEqual([]);
    expect(isOpen(a.app)).toBe(false);
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
  });

  it('a tab that lost, was hidden and is shown while the other still has the data keeps its message all the while', async () => {
    const a = touchTab({ shownWaitMs: 40 });
    const b = touchTab();
    await opened(a.app);
    await opened(b.app);
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    a.page.hide();
    const seenByA = statesOf(a.app);
    a.page.show();
    await pause(150);
    expect(kindOf(a.app)).toBe('elsewhere');
    // Never the cover in between.
    expect(seenByA.filter((kind) => kind !== 'elsewhere')).toEqual([]);
    expect(isOpen(b.app)).toBe(true);
    // And it waits again for the data to be free.
    b.page.hide();
    await until(() => isOpen(a.app), 'the first tab has the data');
  });

  it('"Use it here" pressed while a shown tab still waits for the data takes it at once', async () => {
    const a = touchTab({ shownWaitMs: 1500 });
    const b = touchTab();
    await opened(a.app);
    await opened(b.app);
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    a.page.hide();
    a.page.show();
    await pause(40);
    expect(kindOf(a.app)).toBe('elsewhere');

    const started = Date.now();
    a.app.useHere();
    a.app.useHere();
    await until(() => isOpen(a.app), 'the first tab has the data');
    expect(Date.now() - started).toBeLessThan(1000);
    await until(() => kindOf(b.app) === 'elsewhere', 'the second tab lost');
    await pause(60);
    expect(isOpen(a.app)).toBe(true);
    expect(mockEvents.filter((event) => event.startsWith('open'))).toHaveLength(3);
  });

  it('"Use it here" pressed just as the page was hidden and shown again is not lost to the tab\'s own try', async () => {
    const a = touchTab({ shownWaitMs: 1500 });
    const b = touchTab();
    await opened(a.app);
    await opened(b.app);
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    a.page.hide();
    a.page.show();
    await pause(40);
    // A try of its own is in progress; the page blinks, and the press comes with it.
    a.page.hide();
    a.page.show();
    const started = Date.now();
    a.app.useHere();
    await until(() => isOpen(a.app), 'the first tab has the data');
    expect(Date.now() - started).toBeLessThan(1000);
    await until(() => kindOf(b.app) === 'elsewhere', 'the second tab lost');
  });

  it('a tab that is hidden in the moment it gets the data opens nothing and gives it back', async () => {
    const page = fakePage();
    let hidesOnTake = false;
    const a = newTab({
      page,
      hold: (hold) => ({
        ...hold,
        async take(opts) {
          const held = await hold.take(opts);
          if (hidesOnTake) page.hide();
          return held;
        },
      }),
    });
    hidesOnTake = true;
    a.app.open(null);
    await until(() => page.visibility.isHidden(), 'the page was hidden');
    hidesOnTake = false;
    await until(() => holdsNothing(a.tab), 'the tab let go');
    await pause(60);
    expect(mockEvents).toEqual([]);
    expect(a.app.state()).toEqual({ kind: 'opening', isFirst: true });

    page.show();
    await until(() => isOpen(a.app), 'the tab has the data');
  });

  it('a desktop tab that lost also answers "no answer" to what is asked of the server, and a closed app still faults', async () => {
    const a = newTab().app;
    const b = newTab().app;
    await opened(a);
    await opened(b);
    await until(() => kindOf(a) === 'elsewhere', 'the first tab lost');
    expect(await a.call(async () => 'asked')).toEqual({ kind: 'unreached' });
    expect(await a.deleteMyData()).toBe('not-deleted');
    await a.close();
    await expect(a.call(async () => 'asked')).rejects.toThrow('No database is open');
  });

  it('a hidden tab stops waiting for the data to be free, at once', async () => {
    const waits: AbortSignal[] = [];
    const a = touchTab({
      hold: (hold) => ({
        ...hold,
        whenFree(signal) {
          waits.push(signal);
          return hold.whenFree(signal);
        },
      }),
    });
    const b = touchTab();
    await opened(a.app);
    await opened(b.app);
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    await until(() => waits.length === 1, 'the first tab waits for the data to be free');
    a.page.hide();
    // In the event itself: a frozen tab whose request is granted would hold the lock for good.
    expect(waits[0]!.aborted).toBe(true);
  });

  it('a tab that is hidden while it gives the data up to a newer tab does not wait for the data to be free', async () => {
    const waits: AbortSignal[] = [];
    const files = gatedFiles();
    const a = touchTab({
      releaseFiles: files.releaseFiles,
      hold: (hold) => ({
        ...hold,
        whenFree(signal) {
          waits.push(signal);
          return hold.whenFree(signal);
        },
      }),
    });
    const b = touchTab();
    await opened(a.app);
    // The newer tab takes, and the first is hidden before it has freed its files.
    b.app.open(null);
    await until(() => mockEvents.includes('close izi.db'), 'the first tab closed its database');
    a.page.hide();
    files.thaw();
    await until(() => isOpen(b.app), 'the second tab has the data');
    await until(() => kindOf(a.app) === 'elsewhere', 'the first tab lost');
    await pause(60);
    expect(waits).toHaveLength(0);

    b.page.hide();
    a.page.show();
    await until(() => isOpen(a.app), 'the first tab has the data again');
  });

  it('a tab that is hidden while it waits, shown again, for the data to be free gives the wait up and holds nothing', async () => {
    const a = touchTab({ shownWaitMs: 1500 });
    const b = touchTab();
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the first tab let go');
    await opened(b.app);
    mockEvents.length = 0;

    a.page.show();
    await pause(40);
    a.page.hide();
    await pause(40);
    // The other lets go now: the hidden tab must not take.
    b.page.hide();
    await until(() => browser.holderOf(TAB_LOCK) === null, 'the second tab let go');
    await pause(100);
    expect(browser.holderOf(TAB_LOCK)).toBeNull();
    expect(browser.holderOf(FILES_LOCK)).toBeNull();
    expect(mockEvents).toEqual(['close izi.db', 'files let go']);
    expect(kindOf(a.app)).toBe('opening');

    a.page.show();
    await until(() => isOpen(a.app), 'the first tab has the data again');
  });

  it('a tab that is hidden and shown at once while it waits for a busy tab never says "open in another tab"', async () => {
    const older = (await createLocksTabHold(browser.tab()).take())!;
    const b = touchTab();
    const seenByB = statesOf(b.app);
    b.app.open(null);
    await older.lost;
    await until(() => browser.holderOf(TAB_LOCK) === b.tab, 'the new tab took the data');

    b.page.hide();
    b.page.show();
    await pause(100);
    expect(seenByB).not.toContain('elsewhere');
    older.release();
    await until(() => isOpen(b.app), 'the new tab has the data');
    expect(seenByB).not.toContain('elsewhere');
  });

  it('a tab that is hidden while its database opens makes no session, and gives everything back', async () => {
    const made: { isClosed: boolean }[] = [];
    const a = touchTab({ api: closingApiInto(made) });
    const seenByA = statesOf(a.app);
    let carryOn!: () => void;
    mockOpenGate = new Promise<void>((resolve) => (carryOn = resolve));
    a.app.open(null);
    await until(() => mockEvents.includes('open izi.db'), 'the tab is opening its database');
    a.page.hide();
    mockOpenGate = null;
    carryOn();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    await pause(60);
    expect(seenByA).not.toContain('open');
    // No connection to the server was made for a session that never was.
    expect(made).toEqual([]);
    expect(mockEvents).toEqual(['open izi.db', 'close izi.db', 'files let go']);

    a.page.show();
    await until(() => isOpen(a.app), 'the tab has the data');
  });

  it('a tab that is frozen before it has let go keeps the next tab waiting; it finishes when it is shown, and is covered meanwhile', async () => {
    // What cannot be ruled out on a real phone: the browser freezes the tab in the middle of
    // its letting go. Here the freeing of the files never ends until the test says so.
    const files = gatedFiles();
    const a = touchTab({ releaseFiles: files.releaseFiles });
    const b = touchTab({ tabWaitMs: 20 });
    await opened(a.app);
    a.page.hide();
    await until(() => mockEvents.includes('close izi.db'), 'the first tab closed its database');
    // Covered from the start of the letting go: its screens could not write anything now.
    expect(a.app.state()).toEqual({ kind: 'opening', isFirst: false });
    expect(browser.holderOf(FILES_LOCK)).toBe(a.tab);

    // The new tab waits, and says so.
    b.app.open(null);
    await until(
      () => (b.app.state() as { waitsForTab?: true }).waitsForTab === true,
      'the second tab says it waits for the other tab',
    );
    // Back to the first tab: the second gives its taking up, the first thaws and carries on.
    b.page.hide();
    a.page.show();
    files.thaw();
    await until(() => isOpen(a.app), 'the first tab has the data again');
    expect(holdsNothing(b.tab)).toBe(true);
  });

  it('what is asked of the server while the tab has let go gets no answer, and is no fault of the app', async () => {
    const a = touchTab();
    await opened(a.app);
    await setName(a.app.database, 'Ana');
    await until(() => server.persons.size === 1, 'the tab registered');
    const crawlId = await startCrawl(a.app.database);
    await until(() => server.crawls.size === 1, 'the crawl arrived');
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    const before = server.calls.length;

    expect(await a.app.call(async () => 'asked')).toEqual({ kind: 'unreached' });
    expect(await a.app.endCrawl(crawlId)).toBe('unreached');
    expect(await a.app.deleteMyData()).toBe('not-deleted');
    expect(await a.app.syncNow()).toBe(false);
    expect(server.calls.length).toBe(before);

    a.page.show();
    await until(() => isOpen(a.app), 'the tab has the data again');
    expect(await a.app.endCrawl(crawlId)).toBe('ended');
  });

  it('"Delete my data" that is with the server when the tab is hidden stays pending, and is finished when the tab is shown', async () => {
    const a = touchTab({ api: closingApiInto([]) });
    await opened(a.app);
    await setName(a.app.database, 'Ana');
    await until(() => server.persons.size === 1, 'the tab registered');
    await until(() => {
      const state = a.app.state();
      return state.kind === 'open' && state.runner?.status().kind === 'idle';
    }, "the tab's sync is idle");

    // Slow enough for the deletion itself to be with the server when the page is hidden.
    server.slow(400);
    const callsBefore = server.calls.length;
    const deleting = a.app.deleteMyData();
    await until(
      () => server.calls.slice(callsBefore).some(({ call }) => call === 'deleteMe'),
      'the deletion is with the server',
    );
    a.page.hide();
    expect(await deleting).toBe('pending');
    await until(() => holdsNothing(a.tab), 'the tab let go');
    server.slow(0);

    a.page.show();
    await until(() => {
      const state = a.app.state();
      return state.kind === 'open' && !state.deletePending;
    }, 'the tab is open with nothing pending');
    expect(server.persons.size).toBe(0);
    expect(await a.app.database.get('SELECT COUNT(*) AS n FROM me')).toEqual({ n: 0 });
  });

  it('a touch tab that cannot free its files still lets go of the locks when hidden', async () => {
    const a = touchTab({ freesFiles: 'fails' });
    await opened(a.app);
    a.page.hide();
    await until(() => holdsNothing(a.tab), 'the tab let go');
    expect(a.app.state()).toEqual({ kind: 'opening', isFirst: false });
  });

  it('a desktop tab (no word on its page) keeps the data whatever happens to its page, and a touch tab still takes it as the newest', async () => {
    const a = newTab().app;
    const b = touchTab({ shownWaitMs: 40 });
    await opened(a);
    await opened(b.app);
    await until(() => kindOf(a) === 'elsewhere', 'the desktop tab lost to the newest tab');
    // The touch tab is hidden: the desktop tab, which waits, takes the data back by itself.
    b.page.hide();
    await until(() => isOpen(a), 'the desktop tab has the data again');
    // Shown again while the desktop tab has it: no steal.
    b.page.show();
    await until(() => kindOf(b.app) === 'elsewhere', 'the touch tab says the app is elsewhere');
    expect(isOpen(a)).toBe(true);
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

  it('a word on the page changes nothing where there is no tab rule', async () => {
    void browser.tab().request(FILES_LOCK, {}, () => new Promise(() => undefined));
    const page = fakePage();
    const app = createAppData({
      open: (fixture) => openAppDatabase(fixture),
      createApi: () => server,
      deviceKeyStore: keyStore,
      pageVisibility: page.visibility,
    });
    apps.push(app);
    await opened(app);
    page.hide();
    await pause(60);
    expect(isOpen(app)).toBe(true);
    expect(mockEvents).toEqual(['open izi.db']);
  });
});
