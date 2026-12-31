import {
  POOL_FOLDER,
  POOL_SIZE,
  type PoolFolder,
  type PoolStorage,
  removeBrokenSqlitePool,
} from './sqlite-web-pool';

type FakeFile = Uint8Array | 'busy';

// A file of the pool: its header, with the database's path at the start, and its data.
function poolFile(path: string, dataBytes = 0): Uint8Array {
  const bytes = new Uint8Array(4096 + dataBytes);
  bytes.set(new TextEncoder().encode(path));
  return bytes;
}

function fakeStorage(files: FakeFile[] | null, extra: { folderInPool?: boolean } = {}) {
  const removed: string[] = [];
  const pool: PoolFolder = {
    getDirectoryHandle: async () => {
      throw new Error('no folders in the pool');
    },
    removeEntry: async () => {
      throw new Error('the pool removes nothing itself');
    },
    async *values() {
      if (extra.folderInPool) yield { kind: 'directory' };
      for (const file of files ?? []) {
        yield {
          kind: 'file',
          getFile: async () => {
            if (file === 'busy') throw new Error('NoModificationAllowedError');
            return {
              size: file.length,
              slice: (start: number, end: number) => ({
                arrayBuffer: async () => file.slice(start, end).buffer as ArrayBuffer,
              }),
            };
          },
        };
      }
    },
  };
  const root: PoolFolder = {
    getDirectoryHandle: async (name) => {
      if (name !== POOL_FOLDER || files === null) throw new Error('NotFoundError');
      return pool;
    },
    removeEntry: async (name, options) => {
      expect(options).toEqual({ recursive: true });
      removed.push(name);
    },
    async *values() {},
  };
  const storage: PoolStorage = { getDirectory: async () => root };
  return { storage, removed };
}

const empty = () => new Uint8Array(0);
const free = () => poolFile('');

describe('removeBrokenSqlitePool', () => {
  it('removes a pool that was left with too few files and no database', async () => {
    const { storage, removed } = fakeStorage([free(), free(), empty()]);
    expect(await removeBrokenSqlitePool(storage)).toBe(true);
    expect(removed).toEqual([POOL_FOLDER]);
  });

  it('removes a pool of one file that was never written', async () => {
    const { storage, removed } = fakeStorage([empty()]);
    expect(await removeBrokenSqlitePool(storage)).toBe(true);
    expect(removed).toEqual([POOL_FOLDER]);
  });

  it('leaves a whole pool, with or without a database', async () => {
    const whole = Array.from({ length: POOL_SIZE }, free);
    const first = fakeStorage(whole);
    expect(await removeBrokenSqlitePool(first.storage)).toBe(false);
    expect(first.removed).toEqual([]);
    const second = fakeStorage([poolFile('/izi.db', 8192), ...whole.slice(1)]);
    expect(await removeBrokenSqlitePool(second.storage)).toBe(false);
    expect(second.removed).toEqual([]);
  });

  it('never removes a small pool that holds a database', async () => {
    const { storage, removed } = fakeStorage([free(), poolFile('/izi.db', 8192)]);
    expect(await removeBrokenSqlitePool(storage)).toBe(false);
    expect(removed).toEqual([]);
  });

  it('never removes a pool with a file that names a database, even one with no data', async () => {
    const { storage, removed } = fakeStorage([poolFile('/izi.db')]);
    expect(await removeBrokenSqlitePool(storage)).toBe(false);
    expect(removed).toEqual([]);
  });

  it('never removes a pool with a file larger than a free one', async () => {
    const { storage, removed } = fakeStorage([poolFile('', 512)]);
    expect(await removeBrokenSqlitePool(storage)).toBe(false);
    expect(removed).toEqual([]);
  });

  it('leaves a pool with a file it cannot read: another page has it open', async () => {
    const { storage, removed } = fakeStorage([free(), 'busy']);
    expect(await removeBrokenSqlitePool(storage)).toBe(false);
    expect(removed).toEqual([]);
  });

  it('leaves a pool that holds something that is not a file', async () => {
    const { storage, removed } = fakeStorage([free()], { folderInPool: true });
    expect(await removeBrokenSqlitePool(storage)).toBe(false);
    expect(removed).toEqual([]);
  });

  it('does nothing when there is no pool yet, or an empty one', async () => {
    const none = fakeStorage(null);
    expect(await removeBrokenSqlitePool(none.storage)).toBe(false);
    const hollow = fakeStorage([]);
    expect(await removeBrokenSqlitePool(hollow.storage)).toBe(false);
    expect(hollow.removed).toEqual([]);
  });

  it('does nothing, and does not reject, with no file storage', async () => {
    expect(await removeBrokenSqlitePool(null)).toBe(false);
    const broken: PoolStorage = {
      getDirectory: async () => {
        throw new Error('UnknownError');
      },
    };
    expect(await removeBrokenSqlitePool(broken)).toBe(false);
  });
});
