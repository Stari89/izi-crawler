import { resolve } from 'node:path';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { config } from 'dotenv';
import type { DataSource } from 'typeorm';
import { clearData } from './test-database.js';

config({ path: resolve(import.meta.dirname, '../../../../.env'), override: false, quiet: true });

/** A clock a test can move. */
export class FakeClock {
  private current: Date;

  constructor(start: Date = new Date()) {
    this.current = start;
  }

  now(): Date {
    return new Date(this.current);
  }

  set(date: Date): void {
    this.current = new Date(date);
  }

  advance(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

let originalDbName: string | undefined;
let changed = false;

/** Puts DB_NAME back; call it when the app is closed so other e2e files see their usual database. */
export function restoreDbName(): void {
  if (!changed) return;
  if (originalDbName === undefined) delete process.env.DB_NAME;
  else process.env.DB_NAME = originalDbName;
  changed = false;
}

/**
 * Boots AppModule on DB_NAME_TEST with migrations run and data cleared.
 * `controllers` adds test-only controllers to the testing module; they are behind the app's guard.
 */
export async function bootTestApp(
  options: { clock?: FakeClock; controllers?: Type[] } = {},
): Promise<{ app: INestApplication; ds: DataSource; clock: FakeClock }> {
  const testDbName = process.env.DB_NAME_TEST;
  if (!testDbName) throw new Error('DB_NAME_TEST must be set in the root .env');
  // After a first boot DB_NAME already holds the test name: compare with the remembered original.
  const realDbName = changed ? originalDbName : process.env.DB_NAME;
  if (testDbName === realDbName) throw new Error('DB_NAME_TEST must differ from DB_NAME');
  if (!changed) originalDbName = process.env.DB_NAME;
  process.env.DB_NAME = testDbName;
  changed = true;

  let app: INestApplication | undefined;
  try {
    const clock = options.clock ?? new FakeClock();
    // ConfigModule.forRoot() reads process.env when app.module is first evaluated,
    // so the module graph is imported fresh after the environment is set.
    vi.resetModules();
    const { AppModule } = await import('../../src/app.module.js');
    const { Clock } = await import('../../src/common/clock.js');
    const { DataSource: AppDataSource } = await import('typeorm');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: options.controllers ?? [],
    })
      .overrideProvider(Clock)
      .useValue(clock)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const ds = app.get(AppDataSource);
    // Never migrate or clear a database other than the test one.
    if (ds.options.database !== testDbName) {
      throw new Error(`The test app connected to ${String(ds.options.database)}, not DB_NAME_TEST`);
    }
    await ds.runMigrations({ transaction: 'all' });
    await clearData(ds);
    return { app, ds, clock };
  } catch (error) {
    await app?.close();
    restoreDbName();
    throw error;
  }
}
