import { renderHook } from '@testing-library/react-native';
import { createElement, type ReactNode } from 'react';

import { setClock } from '../clock';
import { DatabaseProvider } from '../DatabaseProvider';
import { migrate } from '../db/migrate';
import { migrations } from '../db/migrations';
import { createTestDatabase } from '../db/testing/test-database';
import type { Database } from '../db/types';
import { ensureIdentity, type Identity } from '../identity/identity';
import { createMemoryKeyStore } from '../identity/key-store';
import { setIdSource } from '../ids';

export const PINNED_TIME = '2026-12-31T18:00:00.000Z';

// The clock stands still, and each ID sorts before the one made earlier: nothing passes by
// ordering on either of them. Undo with resetClock() and resetIdSource().
export function pinClockAndIds(): void {
  setClock(() => new Date(PINNED_TIME));
  let next = 0xffff;
  setIdSource(() => `${(next--).toString(16).padStart(8, '0')}-0000-7000-8000-000000000000`);
}

// A migrated database with the device's identity. The test file mocks expo-crypto.
export async function createDeviceDatabase(): Promise<{ db: Database; identity: Identity }> {
  const db = createTestDatabase();
  await migrate(db, migrations);
  return { db, identity: await ensureIdentity(db, createMemoryKeyStore()) };
}

export function renderDataHook<T>(db: Database, hook: () => T) {
  return renderHook(hook, {
    wrapper: (props: { children: ReactNode }) =>
      createElement(DatabaseProvider, { database: db, children: props.children }),
  });
}

// Every table an action can change, to check what was written.
export async function readActionTables(db: Database) {
  return {
    me: await db.all('SELECT * FROM me'),
    crawls: await db.all('SELECT * FROM crawls ORDER BY rowid'),
    members: await db.all('SELECT * FROM crawl_members ORDER BY rowid'),
    outbox: await db.all('SELECT * FROM outbox ORDER BY seq'),
  };
}

// What the server's refusal does to an entry.
export async function refuseEntry(db: Database, actionId: string, code: string, reason: string) {
  await db.run(
    "UPDATE outbox SET status = 'refused', refusal_code = ?, refusal_reason = ? WHERE id = ?",
    [code, reason, actionId],
  );
}
