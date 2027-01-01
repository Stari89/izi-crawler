import type { ApiErrorCode } from '@izi-crawler/shared';

import type { Database } from '../db/types';
import { ensureIdentity, IdentityKeyMissingError, readIdentity } from '../identity/identity';
import { createMemoryKeyStore, type KeyStore } from '../identity/key-store';
import { setApiReachable, watchSystemConnection } from '../online';
import type { Opened } from '../open';
import { hasWaiting } from '../outbox/outbox';
import { ApiResponseError, ApiUnreachableError, type SyncApi } from '../sync/api';
import { startSync, type SyncRunner } from '../sync/runner';
import { createSession, type Session as ApiSession } from '../sync/session';
import {
  clearDevice,
  deleteOnServer,
  isDeleteRequested,
  markDeleteRequested,
  unmarkDeleteRequested,
} from './delete-my-data';
import { createSwitchingDatabase } from './switching-database';
import type { PageVisibility } from './page-visibility';
import type { Held, TabHold } from './tab-hold';

// Why no sync runs.
// 'quiet': the device never registered and has nothing to send, so it has nothing to ask either.
export type SyncOff =
  'fixture' | 'no-api-url' | 'key-missing' | 'delete-pending' | 'paused' | 'quiet';

export type AppDataState =
  // `isFirst`: no database has been open in this run yet, so there is nothing to show.
  // `waitsForTab` (the web): the tab that had the data has not closed its database yet, for
  // longer than a moment.
  | { kind: 'opening'; isFirst: boolean; waitsForTab?: true }
  | { kind: 'failed'; isFirst: boolean; message: string }
  // The web: a newer tab took the app's data. Nothing is open here until useHere(), or until
  // that tab is closed. (A tab of a touch device that let go because it was hidden is
  // `opening`, or keeps the message it had.)
  | { kind: 'elsewhere'; isFirst: boolean }
  | {
      kind: 'open';
      fixture: string | null;
      // The running sync, or null with the reason in `syncOff`.
      runner: SyncRunner | null;
      syncOff: SyncOff | null;
      // The server was asked to delete the person and did not answer.
      deletePending: boolean;
      // The identity is registered and its private key is gone: this device cannot sync again.
      keyMissing: boolean;
    };

// 'deleted': the device is as on first open.
// 'not-deleted': the server could not be asked or refused; nothing changed anywhere.
// 'pending': the server was asked and did not answer. It is asked again when the app next opens
// and on the next call; the sync stays off until then.
export type DeleteOutcome = 'deleted' | 'not-deleted' | 'pending';

// 'ended': the server ended the crawl, and this device's copy says so already.
// 'unreached': no answer came. The server may have ended it all the same: the next sync tells.
// 'not-admin', 'not-found': the server's refusals. 'not-found' also for a crawl it no longer has.
// 'try-again': the crawl changed under the call three times over (409 `try_again`); nothing ended.
// 'failed': any other answer of the server.
// 'off': this database has no server to ask (a fixture, no API address, a lost key, a deletion
// that has not finished).
export type EndCrawlOutcome =
  'ended' | 'unreached' | 'not-admin' | 'not-found' | 'try-again' | 'failed' | 'off';

// What a call that needs a connection came to (see `call`).
// 'ok': the server did it. `synced` says whether a sync that began after the answer has pulled:
// when false, the change is made all the same and shows on this device with the next sync.
// 'off': this database has no server to ask (a fixture, no API address, a lost key, a deletion
// that has not finished).
// 'unreached': no answer came. The server may have done it all the same: the next sync tells.
// 'refused': the server's answer, with its code when it gave one.
export type CallOutcome<T> =
  | { kind: 'ok'; value: T; synced: boolean }
  | { kind: 'off' }
  | { kind: 'unreached' }
  | { kind: 'refused'; status: number; code: ApiErrorCode | null };

export type AppData = {
  // The one database of the run, for the screens' hooks and actions. See switching-database.ts.
  readonly database: Database;
  state(): AppDataState;
  onState(listener: () => void): () => void;
  // Makes this the open database: null for the app's own, or a fixture's name as
  // resolveFixtureName gives it. One at a time: the one that is open is closed first.
  // (The web on a touch device: a tab whose page is hidden opens it when the page is shown.)
  open(fixture: string | null): void;
  // After a failed open.
  retry(): void;
  // The web, "Use it here": takes the app's data back from the tab that took it.
  useHere(): void;
  // "Delete my data". Rejects only for a fault of the app itself.
  deleteMyData(): Promise<DeleteOutcome>;
  // "End the crawl": asks the server, which needs a connection. Rejects only for a fault of the
  // app itself.
  endCrawl(crawlId: string): Promise<EndCrawlOutcome>;
  // The one way to ask the server for something that needs a connection and is no outbox
  // action (crawl settings; asking to join and the rest of feature 2). `make` gets the API and
  // a token of the sync's own session, and is run in the app's queue, so the database cannot
  // close or be cleared under it. A device that never registered registers first. Nothing is
  // written from the answer: after it, one sync runs and is waited for, outside the queue, and
  // the feeds bring what changed. With `thenSync: false` no sync follows an answer, and
  // `synced` is false: for a call that changes nothing on the server (looking an invite up).
  // Rejects only for a fault of the app itself.
  call<T>(
    make: (api: SyncApi, accessToken: string) => Promise<T>,
    opts?: { thenSync?: boolean },
  ): Promise<CallOutcome<T>>;
  // One sync cycle now, and whether it ended well (the runner's `syncNow`): for what must be on
  // the server before a call is made, such as a name that still waits. A device that never
  // registered registers first. False where no sync runs.
  syncNow(): Promise<boolean>;
  // Dev → Sync. Starting also ends the quiet state: the device registers.
  pauseSync(): Promise<void>;
  startSyncNow(): Promise<void>;
  requestSync(): void;
  // One cycle with the smaller pull, if the sync is idle (the runner's poll). For a screen that
  // waits for others' changes; does nothing without a running sync.
  poll(): void;
  // Stops the sync, waits for it and closes the database.
  close(): Promise<void>;
};

export type AppDataDeps = {
  // openAppDatabase.
  open(fixture: string | null): Promise<Opened>;
  // Null when nothing says where the API is.
  createApi(): SyncApi | null;
  deviceKeyStore: KeyStore;
  // The web: what lets one browser tab at a time have the data (tab-hold.ts). Null or left out
  // where nothing else can open the files: on the phones.
  tabHold?: TabHold | null;
  // The web, with `tabHold`: lets go of the database files themselves once the database is
  // closed, so the next tab can open them (releaseAppFiles).
  releaseFiles?(): Promise<unknown>;
  // How long the tab that had the data may take to close its database before the state says
  // that this one waits for it.
  tabWaitMs?: number;
  // How long a tab that lost waits, once no tab has the data, before it takes the data back
  // by itself: time for a tab that is being loaded again to take it first.
  takeBackDelayMs?: number;
  // The web on touch devices, with `tabHold`: whether the page is hidden (page-visibility.ts).
  // With it, this tab lets go of the data when it is hidden and takes it back when it is
  // shown. Null or left out elsewhere: a desktop browser, the phones.
  pageVisibility?: PageVisibility | null;
  // How long a tab that is shown again waits for the data to be free before it says that
  // another tab has it: time for the tab that was in front to let go.
  shownWaitMs?: number;
};

type Session = {
  // The database itself, never the switching one: the sync stays on the file it started on.
  database: Database;
  fixture: string | null;
  keyStore: KeyStore;
  api: SyncApi | null;
  // What signs this identity's calls in, for the sync and for ending a crawl: one registration
  // and one token between them. Null when nothing may be asked of the server.
  apiSession: ApiSession | null;
  runner: SyncRunner | null;
  syncOff: SyncOff | null;
  offOutbox: (() => void) | null;
  isPaused: boolean;
  isForced: boolean;
  deletePending: boolean;
  keyMissing: boolean;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Holds the app's one open database and its sync. Everything that opens, closes, clears or
// syncs runs through one queue, one job after the other.
export function createAppData(deps: AppDataDeps): AppData {
  const switching = createSwitchingDatabase();
  const listeners = new Set<() => void>();
  let state: AppDataState = { kind: 'opening', isFirst: true };
  let hasOpened = false;
  let session: Session | null = null;
  let wanted: string | null = null;
  // open() detached the screens' database ahead of the change it queued.
  let isHeldBack = false;
  let queue: Promise<unknown> = Promise.resolve();
  // The system's word on the connection is followed for as long as a database is open, with a
  // sync or without one: the screens show it either way.
  let stopWatching: (() => void) | null = null;
  // The web. `held`: this tab has the app's data, and with it the right to open the files.
  // Whenever a session is open, this is set.
  const tabHold = deps.tabHold ?? null;
  let held: Held | null = null;
  // A newer tab has the data. Nothing opens here until useHere().
  let isElsewhere = false;
  let stopWaitingForFree: AbortController | null = null;
  // Set for the next taking only. 'if-free': the tab takes the data back by itself, and so
  // only when no tab has it. 'when-free-soon': the tab is shown again, and also waits a moment
  // for the tab that was in front to let go.
  let takeMode: 'steal' | 'if-free' | 'when-free-soon' = 'steal';
  // The web on touch devices. `isAway`: the page is hidden. This tab then holds nothing and
  // takes nothing, because the browser may freeze it at any moment, and a frozen tab cannot
  // let go.
  const visibility = tabHold ? (deps.pageVisibility ?? null) : null;
  let isAway = visibility?.isHidden() ?? false;
  // open() was called, and close() not since.
  let isStarted = false;
  // Stops the taking that is in progress: the page is hidden meanwhile, or "Use it here" is
  // pressed while the tab tries by itself.
  let stopTaking: AbortController | null = null;
  // A taking that is no steal is in progress, under the message "open in another tab".
  let isTakingByItself = false;
  // "Use it here" was pressed: the next taking takes from whichever tab has the data, whatever
  // else asked for a taking meanwhile. Forgotten when the page is hidden.
  let wantsSteal = false;
  // Whether the session that was closed last had a deletion the server did not answer.
  let wasDeletePending = false;

  function setState(next: AppDataState): void {
    state = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A listener's fault must not stall the queue.
      }
    }
  }

  function publish(): void {
    if (!session) return;
    const { fixture, runner, syncOff, deletePending, keyMissing } = session;
    setState({ kind: 'open', fixture, runner, syncOff, deletePending, keyMissing });
  }

  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = queue.then(job);
    queue = result.catch(() => undefined);
    return result;
  }

  async function stopSync(s: Session): Promise<void> {
    s.offOutbox?.();
    s.offOutbox = null;
    const { runner } = s;
    s.runner = null;
    if (runner) await runner.stop();
  }

  // Starts the sync, or records why it does not run. Inside the queue only.
  async function arrangeSync(s: Session): Promise<void> {
    await stopSync(s);
    const off = await (async (): Promise<SyncOff | null> => {
      if (s.fixture !== null) return 'fixture';
      if (!s.api) return 'no-api-url';
      if (s.keyMissing) return 'key-missing';
      if (s.deletePending) return 'delete-pending';
      if (s.isPaused) return 'paused';
      if (s.isForced) return null;
      const identity = await readIdentity(s.database);
      return identity?.registered || (await hasWaiting(s.database)) ? null : 'quiet';
    })();
    s.syncOff = off;
    // A new one each time: after "Delete my data" the old one holds a token of the identity that
    // is gone. A paused sync still leaves the server there to ask; a quiet device has nothing
    // there.
    const hasServer = off === null || off === 'paused';
    s.apiSession =
      hasServer && s.api
        ? createSession({ database: s.database, api: s.api, keyStore: s.keyStore })
        : null;
    // Only a running sync knows whether the API answers. Without one, the last failure would
    // stand for ever: nothing is known, which is not "offline".
    if (off !== null) setApiReachable(true);
    if (off === null) {
      s.runner = startSync({
        database: s.database,
        api: s.api!,
        keyStore: s.keyStore,
        session: s.apiSession!,
      });
    } else if (off === 'quiet') {
      // The first action ends the quiet.
      s.offOutbox = s.database.onChange((tables) => {
        if (!tables.has('outbox')) return;
        void enqueue(async () => {
          if (session !== s || s.syncOff !== 'quiet') return;
          await arrangeSync(s);
          publish();
        });
      });
      // An action written between the look above and the listener would wait unseen.
      if (await hasWaiting(s.database)) await arrangeSync(s);
    }
  }

  async function closeSession(): Promise<void> {
    const s = session;
    if (!s) return;
    session = null;
    wasDeletePending = s.deletePending;
    await stopSync(s);
    switching.detach();
    await s.database.close().catch(() => undefined);
  }

  // Lets the screens read `database`, unless another one has been asked for by now, or is asked
  // for while this attaches: then the reads go on waiting for that one.
  async function attachIfWanted(database: Database, fixture: string | null): Promise<void> {
    isHeldBack = !(await switching.attach(database, () => wanted === fixture));
  }

  function useHere(): void {
    if (isAway) return;
    if (isElsewhere) {
      // Remembered apart from `takeMode`, which a try of the tab's own that is already in the
      // queue would set again.
      wantsSteal = true;
      takeBack(false);
      return;
    }
    // The tab is trying to take the data by itself right now (it was shown again, or the data
    // came free), with the message still up: the press ends that try, and takes.
    if (isTakingByItself) {
      isTakingByItself = false;
      wantsSteal = true;
      stopTaking?.abort();
      void enqueue(openWanted);
    }
  }

  // `onlyIfFree`: this tab takes the data back by itself, and so only when no tab has it.
  function takeBack(onlyIfFree: boolean): void {
    if (!isElsewhere) return;
    isElsewhere = false;
    takeMode = onlyIfFree ? 'if-free' : 'steal';
    stopWaitingForFree?.abort();
    stopWaitingForFree = null;
    void enqueue(openWanted);
  }

  // Inside the queue only, with no session open and nothing held. A hidden tab does not wait
  // for the data to be free: it would take it, and a hidden tab holds nothing.
  function goElsewhere(waits = true): void {
    isElsewhere = true;
    if (state.kind !== 'elsewhere') setState({ kind: 'elsewhere', isFirst: !hasOpened });
    if (waits && !isAway) waitForFree();
  }

  // Touch devices: the page was hidden. Called inside the browser's event, and everything that
  // can be done at once is done here: the tab may be frozen a moment later.
  function goAway(): void {
    if (isAway) return;
    isAway = true;
    wantsSteal = false;
    stopWaitingForFree?.abort();
    stopWaitingForFree = null;
    // A taking that waits for another tab would keep the queue, and the letting go behind it.
    stopTaking?.abort();
    // Whatever waits for the server ends as it does with no connection, so nothing in the
    // queue waits for an answer.
    session?.api?.close?.();
    void enqueue(letGo).catch(() => undefined);
  }

  // Inside the queue only. It always runs to its end, shown again or not: the calls were ended
  // when the page was hidden, so the session is of no use any more.
  async function letGo(): Promise<void> {
    if (!session && !held) return;
    // The cover, before the database goes: the tab may be shown again while this runs.
    if (state.kind === 'open') setState({ kind: 'opening', isFirst: !hasOpened });
    // Again here: a session that was made after the page was hidden has its own calls.
    session?.api?.close?.();
    await closeSession();
    // The calls that were ended count as "no answer": that is not known of the server now.
    setApiReachable(true);
    if (held) {
      await freeFiles();
      // Only now, with the database closed and its files free.
      held?.release();
      held = null;
    }
  }

  // Touch devices: the page is shown again. It takes the data only if no tab has it, and never
  // from a tab that is in use: on a tablet two windows can be in front at once.
  function comeBack(): void {
    if (!isAway) return;
    isAway = false;
    void enqueue(async () => {
      // Hidden again meanwhile, or the app was closed here.
      if (isAway || !isStarted) return;
      isElsewhere = false;
      stopWaitingForFree?.abort();
      stopWaitingForFree = null;
      takeMode = 'when-free-soon';
      await openWanted();
    }).catch(() => undefined);
  }

  visibility?.onChange(() => (visibility.isHidden() ? goAway() : comeBack()));

  // When the tab that has the data is closed, no tab has it: this one takes it back by
  // itself, so the screen never says "open in another tab" when there is none. A tab that is
  // loaded again lets go for a moment too, and so does a closed tab with two tabs waiting: so
  // this one waits a moment, and then takes the data only if it is still free.
  function waitForFree(): void {
    const waiting = (stopWaitingForFree = new AbortController());
    const isCurrent = () => stopWaitingForFree === waiting;
    tabHold!.whenFree(waiting.signal).then(
      () => {
        if (!isCurrent()) return;
        setTimeout(() => {
          if (isCurrent()) takeBack(true);
        }, deps.takeBackDelayMs ?? 1000);
      },
      (error: unknown) => {
        // An abort that was not asked for from here: a tab took the data in the moment this
        // one looked. Anything else is the browser refusing: asking again would not help.
        const isAbort = (error as { name?: unknown } | null)?.name === 'AbortError';
        if (isCurrent() && !waiting.signal.aborted && isAbort) waitForFree();
      },
    );
  }

  // A newer tab took the data. Inside the queue only: whatever was running on the database
  // (an opening, "Delete my data", an end of a crawl) has ended by now.
  async function lose(lost: Held): Promise<void> {
    if (held !== lost) return;
    // Again here: a session that was made after the loss became known has its own calls.
    session?.api?.close?.();
    await closeSession();
    // The calls that were ended count as "no answer": that is not known of the server now.
    setApiReachable(true);
    await freeFiles();
    held = null;
    // Only now, with the database closed and its files free: the newer tab opens them.
    lost.release();
    goElsewhere();
  }

  // If the files cannot be freed, the next tab's open fails and says so: it is not left
  // waiting for a tab that has nothing more to give.
  async function freeFiles(): Promise<void> {
    try {
      await deps.releaseFiles?.();
    } catch {
      // As when they cannot be freed.
    }
  }

  // Takes the data for this tab and waits for the tab that had it to close its database.
  // 'elsewhere': another tab has it (a still newer one took it meanwhile, or it was not free).
  // 'given-up': the taking was stopped from here, and no tab took anything from this one.
  async function takeForThisTab(): Promise<'taken' | 'elsewhere' | 'given-up'> {
    if (!tabHold || held) return 'taken';
    const slow = setTimeout(
      () => setState({ kind: 'opening', isFirst: !hasOpened, waitsForTab: true }),
      deps.tabWaitMs ?? 3000,
    );
    const mode = takeMode;
    takeMode = 'steal';
    const taking = (stopTaking = new AbortController());
    const { signal } = taking;
    let taken: Held | null;
    try {
      taken = await tabHold.take({ onlyIfFree: mode !== 'steal', signal });
      if (!taken && mode === 'when-free-soon' && !signal.aborted) {
        // The tab that was in front lets go when it is hidden, which can come a moment after
        // this one is shown. A tab that stays in front keeps the data: then this one gives up.
        const waiting = new AbortController();
        const stop = () => waiting.abort();
        const timer = setTimeout(stop, deps.shownWaitMs ?? 2000);
        signal.addEventListener('abort', stop);
        try {
          await tabHold.whenFree(waiting.signal);
        } catch {
          // Not free in time, or taken in the moment this one looked: the next line tells.
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', stop);
        }
        taken = signal.aborted ? null : await tabHold.take({ onlyIfFree: true, signal });
      }
    } finally {
      clearTimeout(slow);
      if (stopTaking === taking) stopTaking = null;
    }
    if (!taken) return signal.aborted ? 'given-up' : 'elsewhere';
    held = taken;
    void taken.lost.then(() => {
      // At once, not in the queue: the newer tab waits for this one, and this one must not
      // keep it waiting for an answer from the server. Whatever is running ends as it does
      // with no connection.
      if (held === taken) session?.api?.close?.();
      return enqueue(() => lose(taken)).catch(() => undefined);
    });
    return 'taken';
  }

  async function openWanted(): Promise<void> {
    // A hidden tab opens nothing: it does when it is shown.
    if (isElsewhere || isAway) return;
    if (session && session.fixture === wanted) {
      takeMode = 'steal';
      wantsSteal = false;
      // open() may have held the reads back for a change that was then asked back again.
      if (isHeldBack) {
        try {
          await attachIfWanted(session.database, session.fixture);
        } catch (error) {
          await closeSession();
          setState({ kind: 'failed', isFirst: !hasOpened, message: messageOf(error) });
        }
      }
      return;
    }
    isHeldBack = false;
    if (wantsSteal) {
      wantsSteal = false;
      takeMode = 'steal';
    }
    await closeSession();
    // A tab that takes the data back by itself keeps its message until it has the data: the
    // data may not be free after all.
    // A tab that is shown again keeps a message it had in the same way.
    const byItself =
      takeMode === 'if-free' || (takeMode === 'when-free-soon' && state.kind === 'elsewhere');
    if (!byItself) setState({ kind: 'opening', isFirst: !hasOpened });
    let opened: Opened | null = null;
    try {
      isTakingByItself = byItself;
      const took = await takeForThisTab().finally(() => (isTakingByItself = false));
      // Given up (the page was hidden, or "Use it here" was pressed): what comes next in the
      // queue says what this tab shows.
      if (took === 'given-up') return;
      if (took === 'elsewhere') {
        goElsewhere();
        return;
      }
      // Hidden in the moment it got the data: a hidden tab holds nothing.
      if (isAway) {
        await letGo();
        return;
      }
    } catch (error) {
      if (byItself) {
        // The browser refused: the message stays, and "Use it here" is still there to press.
        goElsewhere(false);
        return;
      }
      setState({ kind: 'failed', isFirst: !hasOpened, message: messageOf(error) });
      return;
    }
    // After the wait for the other tab: the route may name another database by now.
    const asked = wanted;
    try {
      // "Waiting for another tab", once shown, stays until the open ends: the page's first
      // open has nothing else to show.
      if (state.kind !== 'opening') setState({ kind: 'opening', isFirst: !hasOpened });
      opened = await deps.open(asked);
      // Hidden while it opened: no session is made, and everything goes back at once.
      if (isAway) {
        await opened.database.close().catch(() => undefined);
        await letGo();
        return;
      }
      stopWatching ??= watchSystemConnection();
      const { database, fixture } = opened;
      // A fixture never gets the device's key store: saving there would replace the real key.
      const keyStore = fixture === null ? deps.deviceKeyStore : createMemoryKeyStore();
      let keyMissing = false;
      if (fixture !== null) {
        // A fixture's own identity stands as it is; it has no key and never syncs.
        if (!(await readIdentity(database))) await ensureIdentity(database, keyStore);
      } else {
        try {
          await ensureIdentity(database, keyStore);
        } catch (error) {
          if (!(error instanceof IdentityKeyMissingError)) throw error;
          keyMissing = true;
        }
      }
      const s: Session = {
        database,
        fixture,
        keyStore,
        // Made below, once it is sure that this session will be.
        api: null,
        apiSession: null,
        runner: null,
        syncOff: null,
        offOutbox: null,
        isPaused: false,
        isForced: false,
        deletePending: fixture === null && (await isDeleteRequested(database)),
        keyMissing,
      };
      // Another database was asked for meanwhile: this one answers nobody, and the queue's next
      // turn replaces it.
      await attachIfWanted(database, asked);
      // Hidden by now: as above, before there is a session or a sync.
      if (isAway) {
        switching.detach();
        await database.close().catch(() => undefined);
        await letGo();
        return;
      }
      s.api = fixture === null ? deps.createApi() : null;
      session = s;
      hasOpened = true;
      await arrangeSync(s);
      publish();
      // A deletion the server did not answer is finished as soon as the app is open again.
      if (s.deletePending) {
        // Only for this database: another may be open by the time the queue gets here.
        void enqueue(async () => (session === s ? deleteNow() : undefined)).catch(() => undefined);
      }
    } catch (error) {
      session = null;
      switching.detach();
      await opened?.database.close().catch(() => undefined);
      setState({ kind: 'failed', isFirst: !hasOpened, message: messageOf(error) });
    }
  }

  async function deleteNow(): Promise<DeleteOutcome> {
    const s = session;
    // Nothing is asked now. A deletion the server did not answer earlier is still that.
    if (!s && hasLetGo()) return wasDeletePending ? 'pending' : 'not-deleted';
    if (!s) throw new Error('No database is open');
    // First the sync stops, and its cycle in flight ends: a first cycle may be registering the
    // device right now, and what it did decides whether the server has anything to delete.
    await stopSync(s);
    const identity = await readIdentity(s.database);
    // A fixture has no server. A registered identity without its key cannot ask the server
    // for anything, now or later: only the device can be cleared.
    const asksServer = s.fixture === null && identity?.registered === true && !s.keyMissing;
    if (asksServer) {
      if (!s.api) {
        await arrangeSync(s);
        throw new Error('API URL not configured');
      }
      const wasPending = s.deletePending;
      await markDeleteRequested(s.database);
      s.deletePending = true;
      await arrangeSync(s);
      publish();
      const deletion = await deleteOnServer({
        api: s.api,
        keyStore: s.keyStore,
        deviceId: identity.deviceId,
      });
      // An earlier attempt may have reached the server: only it can say whether the person is
      // gone. When it says the device is still known ('not-deleted'), nothing is pending any more.
      if (deletion === 'unknown' || (deletion === 'unreached' && wasPending)) {
        publish();
        return 'pending';
      }
      if (deletion !== 'deleted') {
        await unmarkDeleteRequested(s.database);
        s.deletePending = false;
        await arrangeSync(s);
        publish();
        return 'not-deleted';
      }
    }
    await clearDevice(s.database);
    // The mark went with the rows. Whatever fails from here on, the state says what is true.
    s.deletePending = s.isPaused = s.isForced = false;
    try {
      await s.keyStore.clear();
      s.keyMissing = false;
      await ensureIdentity(s.database, s.keyStore);
    } finally {
      // A new runner: its session holds no token of the identity that is gone.
      await arrangeSync(s);
      publish();
    }
    return 'deleted';
  }

  // The web: this tab has no database because it let go of the data (it is hidden, another
  // tab has it, or it is on its way back). What is asked of the server then gets no answer;
  // it is no fault of the app.
  const hasLetGo = () =>
    tabHold !== null &&
    isStarted &&
    (isAway || isElsewhere || (hasOpened && state.kind !== 'failed'));

  async function endCrawlNow(crawlId: string): Promise<EndCrawlOutcome> {
    const s = session;
    if (!s && hasLetGo()) return 'unreached';
    if (!s) throw new Error('No database is open');
    const { api, apiSession } = s;
    const row = await s.database.get<{ ended_at: string | null; is_unsent: number }>(
      `SELECT ended_at, pending_action_id IN (SELECT id FROM outbox) AS is_unsent
       FROM crawls WHERE id = ?`,
      [crawlId],
    );
    if (!row) return 'not-found';
    if (row.ended_at !== null) return 'ended';
    // The server has never heard of it: such a crawl is discarded, not ended.
    if (row.is_unsent === 1) throw new Error('The crawl has not been sent yet');
    if (!api || !apiSession) return 'off';
    let endedAt: string | null;
    try {
      const { crawl } = await apiSession.withToken((token) => api.endCrawl(token, crawlId));
      endedAt = crawl.endedAt;
    } catch (error) {
      if (error instanceof ApiUnreachableError) {
        // The sync finds out too, shows "Offline" and keeps trying; and if the server did end
        // the crawl, its feed says so then.
        s.runner?.requestSync({ always: true });
        return 'unreached';
      }
      if (!(error instanceof ApiResponseError)) throw error;
      // A crawl the server no longer has leaves the device by the pull.
      s.runner?.requestSync({ always: true });
      if (error.code === 'not_admin') return 'not-admin';
      if (error.code === 'try_again') return 'try-again';
      return error.code === 'crawl_not_found' ? 'not-found' : 'failed';
    }
    // The feed brings the whole record. Until then the copy has the one thing that changed, so
    // the screens need not wait for a pull. Never a row that is gone: nothing would remove it.
    if (endedAt !== null) {
      await s.database.run('UPDATE crawls SET ended_at = ? WHERE id = ? AND ended_at IS NULL', [
        endedAt,
        crawlId,
      ]);
    }
    // Also after a cycle in flight: its pull may have asked before the crawl ended, and only
    // one that asks after it brings the end's own record and moves the feeds past it.
    s.runner?.requestSync({ always: true });
    return endedAt === null ? 'failed' : 'ended';
  }

  type Answered<T> = { kind: 'answered'; value: T; s: Session };

  // Inside the queue. The answer is not the end of it: see `call`.
  async function askServer<T>(
    make: (api: SyncApi, accessToken: string) => Promise<T>,
  ): Promise<Answered<T> | Exclude<CallOutcome<T>, { kind: 'ok' }>> {
    const s = session;
    if (!s && hasLetGo()) return { kind: 'unreached' };
    if (!s) throw new Error('No database is open');
    // A device that only looked around so far has something to ask now: it registers.
    if (s.syncOff === 'quiet') {
      s.isForced = true;
      await arrangeSync(s);
      publish();
    }
    const { api, apiSession } = s;
    if (!api || !apiSession) return { kind: 'off' };
    try {
      const value = await apiSession.withToken((token) => make(api, token));
      // An answer: the API is reached, whatever the last sync found. Not every call is followed
      // by a sync that would say so (`thenSync: false`).
      setApiReachable(true);
      return { kind: 'answered', value, s };
    } catch (error) {
      const isAnswer = error instanceof ApiResponseError;
      if (!isAnswer && !(error instanceof ApiUnreachableError)) throw error;
      // No answer: the call may have reached the server, and the sync shows "Offline" and keeps
      // trying. A refusal: what the device holds may be out of date (a crawl the server no
      // longer has, a role that was taken away), and the pull puts it right.
      s.runner?.requestSync({ always: true });
      return isAnswer
        ? { kind: 'refused', status: error.status, code: error.code }
        : { kind: 'unreached' };
    }
  }

  async function call<T>(
    make: (api: SyncApi, accessToken: string) => Promise<T>,
    opts: { thenSync?: boolean } = {},
  ): Promise<CallOutcome<T>> {
    const asked = await enqueue(() => askServer(make));
    if (asked.kind !== 'answered') return asked;
    if (opts.thenSync === false) return { kind: 'ok', value: asked.value, synced: false };
    // Outside the queue: a sync can take long, and an open, a close or "Delete my data" must
    // not wait for it. A runner that was stopped meanwhile answers false.
    const { s, value } = asked;
    const runner = session === s ? s.runner : null;
    const synced = runner ? await runner.syncNow() : false;
    return { kind: 'ok', value, synced };
  }

  async function syncNow(): Promise<boolean> {
    const s = await enqueue(async () => {
      const open = session;
      if (open?.syncOff === 'quiet') {
        open.isForced = true;
        await arrangeSync(open);
        publish();
      }
      return open;
    });
    // Outside the queue, as in `call`.
    const runner = s && session === s ? s.runner : null;
    return runner ? runner.syncNow() : false;
  }

  async function setSync(change: (s: Session) => void): Promise<void> {
    await enqueue(async () => {
      const s = session;
      if (!s) return;
      change(s);
      await arrangeSync(s);
      publish();
    });
  }

  return {
    database: switching.database,
    state: () => state,
    onState(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(fixture) {
      wanted = fixture;
      isStarted = true;
      // At once, not when the queue gets here: a screen that comes with the route that names
      // another database must not get one answer from the database that is on its way out.
      if (session && session.fixture !== fixture) {
        isHeldBack = true;
        switching.detach();
      }
      void enqueue(openWanted);
    },
    retry() {
      void enqueue(openWanted);
    },
    useHere,
    deleteMyData: () => enqueue(deleteNow),
    endCrawl: (crawlId) => enqueue(() => endCrawlNow(crawlId)),
    call,
    syncNow,
    pauseSync: () =>
      setSync((s) => {
        s.isPaused = true;
        s.isForced = false;
      }),
    startSyncNow: () =>
      setSync((s) => {
        s.isPaused = false;
        s.isForced = true;
      }),
    requestSync() {
      session?.runner?.requestSync();
    },
    poll() {
      session?.runner?.poll();
    },
    close: () =>
      enqueue(async () => {
        await closeSession();
        stopWatching?.();
        stopWatching = null;
        // The next tab may have the files, and nothing here waits for the data any more.
        if (held) await freeFiles();
        held?.release();
        held = null;
        isStarted = false;
        isElsewhere = false;
        stopWaitingForFree?.abort();
        stopWaitingForFree = null;
        setState({ kind: 'opening', isFirst: !hasOpened });
      }),
  };
}
