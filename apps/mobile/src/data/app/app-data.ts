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

// Why no sync runs.
// 'quiet': the device never registered and has nothing to send, so it has nothing to ask either.
export type SyncOff =
  'fixture' | 'no-api-url' | 'key-missing' | 'delete-pending' | 'paused' | 'quiet';

export type AppDataState =
  // `isFirst`: no database has been open in this run yet, so there is nothing to show.
  | { kind: 'opening'; isFirst: boolean }
  | { kind: 'failed'; isFirst: boolean; message: string }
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
// 'failed': any other answer of the server.
// 'off': this database has no server to ask (a fixture, no API address, a lost key, a deletion
// that has not finished).
export type EndCrawlOutcome = 'ended' | 'unreached' | 'not-admin' | 'not-found' | 'failed' | 'off';

export type AppData = {
  // The one database of the run, for the screens' hooks and actions. See switching-database.ts.
  readonly database: Database;
  state(): AppDataState;
  onState(listener: () => void): () => void;
  // Makes this the open database: null for the app's own, or a fixture's name as
  // resolveFixtureName gives it. One at a time: the one that is open is closed first.
  open(fixture: string | null): void;
  // After a failed open.
  retry(): void;
  // "Delete my data". Rejects only for a fault of the app itself.
  deleteMyData(): Promise<DeleteOutcome>;
  // "End the crawl": asks the server, which needs a connection. Rejects only for a fault of the
  // app itself.
  endCrawl(crawlId: string): Promise<EndCrawlOutcome>;
  // Dev → Sync. Starting also ends the quiet state: the device registers.
  pauseSync(): Promise<void>;
  startSyncNow(): Promise<void>;
  requestSync(): void;
  // Stops the sync, waits for it and closes the database.
  close(): Promise<void>;
};

export type AppDataDeps = {
  // openAppDatabase.
  open(fixture: string | null): Promise<Opened>;
  // Null when nothing says where the API is.
  createApi(): SyncApi | null;
  deviceKeyStore: KeyStore;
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
    await stopSync(s);
    switching.detach();
    await s.database.close().catch(() => undefined);
  }

  // Lets the screens read `database`, unless another one has been asked for by now, or is asked
  // for while this attaches: then the reads go on waiting for that one.
  async function attachIfWanted(database: Database, fixture: string | null): Promise<void> {
    isHeldBack = !(await switching.attach(database, () => wanted === fixture));
  }

  async function openWanted(): Promise<void> {
    if (session && session.fixture === wanted) {
      // open() may have held the reads back for a change that was then asked back again.
      if (isHeldBack) await attachIfWanted(session.database, session.fixture);
      return;
    }
    isHeldBack = false;
    await closeSession();
    setState({ kind: 'opening', isFirst: !hasOpened });
    let opened: Opened | null = null;
    const asked = wanted;
    try {
      opened = await deps.open(asked);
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
        api: fixture === null ? deps.createApi() : null,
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

  async function endCrawlNow(crawlId: string): Promise<EndCrawlOutcome> {
    const s = session;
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
    deleteMyData: () => enqueue(deleteNow),
    endCrawl: (crawlId) => enqueue(() => endCrawlNow(crawlId)),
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
    close: () =>
      enqueue(async () => {
        await closeSession();
        stopWatching?.();
        stopWatching = null;
        setState({ kind: 'opening', isFirst: !hasOpened });
      }),
  };
}
