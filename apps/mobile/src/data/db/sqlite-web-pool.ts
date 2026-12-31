// The web only. expo-sqlite (~58.0.19) keeps its databases in a pool of files in the browser's
// private file storage, in one folder. It makes the pool, six files, the first time the site
// is used, and only when the folder is empty. A page that goes away in the middle of that
// (a reload, a second navigation; seen in Firefox) leaves a folder with fewer files, which no
// later page ever fills: every open then fails with "cannot create file", for good.
//
// So before a page first asks SQLite for a file, a pool that is too small and holds no database
// is removed, and expo-sqlite makes a whole one. A pool that holds anything is never touched.
//
// This depends on expo-sqlite's internals (web/wa-sqlite/AccessHandlePoolVFS.js: the folder's
// name, the pool's size, and a file's layout: the database's path at the start of a
// 4096-byte header, empty for a file that holds none). Check it on every Expo upgrade; the tab
// tests in three browsers do (see CLAUDE.md).

export const POOL_FOLDER = 'expo-sqlite';
export const POOL_SIZE = 6;
const HEADER_SIZE = 4096;

interface PoolFile {
  size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

interface PoolEntry {
  kind: string;
  getFile?(): Promise<PoolFile>;
}

export interface PoolFolder {
  getDirectoryHandle(name: string): Promise<PoolFolder>;
  removeEntry(name: string, options: { recursive: boolean }): Promise<void>;
  values(): AsyncIterable<PoolEntry>;
}

export interface PoolStorage {
  getDirectory(): Promise<PoolFolder>;
}

function browserStorage(): PoolStorage | null {
  const storage = (globalThis as { navigator?: { storage?: Partial<PoolStorage> } }).navigator
    ?.storage;
  return typeof storage?.getDirectory === 'function' ? (storage as PoolStorage) : null;
}

async function holdsNothing(entry: PoolEntry): Promise<boolean> {
  if (entry.kind !== 'file' || !entry.getFile) return false;
  const file = await entry.getFile();
  if (file.size === 0) return true;
  if (file.size > HEADER_SIZE) return false;
  const start = new Uint8Array(await file.slice(0, 1).arrayBuffer());
  return start[0] === 0;
}

// True when a broken pool was removed. Never rejects: anything it cannot read (no file
// storage, a file another page has open) leaves the pool as it is.
export async function removeBrokenSqlitePool(
  storage: PoolStorage | null = browserStorage(),
): Promise<boolean> {
  if (!storage) return false;
  try {
    const root = await storage.getDirectory();
    const pool = await root.getDirectoryHandle(POOL_FOLDER);
    let count = 0;
    for await (const entry of pool.values()) {
      count += 1;
      if (count >= POOL_SIZE || !(await holdsNothing(entry))) return false;
    }
    if (count === 0) return false;
    await root.removeEntry(POOL_FOLDER, { recursive: true });
    return true;
  } catch {
    return false;
  }
}
