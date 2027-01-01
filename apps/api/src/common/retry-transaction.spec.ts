import { Logger } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import {
  TRANSACTION_TRIES,
  TryAgain,
  isDeadlock,
  isRandomClash,
  retryTransaction,
} from './retry-transaction.js';

/** A data source whose transactions run the work with no database. */
function fakeDataSource() {
  const transaction = vi.fn((work: (tx: EntityManager) => Promise<unknown>) =>
    work({} as EntityManager),
  );
  return { ds: { transaction } as unknown as DataSource, transaction };
}

const deadlock = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });
const wrappedDeadlock = () =>
  Object.assign(new Error('deadlock detected'), { driverError: { code: '40P01' } });
const uniqueViolation = (constraint?: string) =>
  Object.assign(new Error('duplicate key'), { code: '23505', constraint });
const codeClash = () => uniqueViolation('crawls_invite_code');
const wrappedCodeClash = () =>
  Object.assign(new Error('duplicate key'), {
    driverError: { code: '23505', constraint: 'crawls_invite_code' },
  });
const exhausted = () => new Error('out of tries');

describe('retryTransaction', () => {
  // Each lost deadlock is logged as a warning: kept out of the test run's output.
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('answers with the work’s result and runs it once when nothing fails', async () => {
    const { ds, transaction } = fakeDataSource();
    await expect(retryTransaction(ds, async () => 'done', exhausted)).resolves.toBe('done');
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a deadlock', deadlock],
    ['a deadlock the driver reported', wrappedDeadlock],
    ['TryAgain', () => new TryAgain()],
    ['two transactions picking one invite code', codeClash],
    ['an invite code clash the driver reported', wrappedCodeClash],
  ])('runs the work again after %s, in a new transaction', async (_name, make) => {
    const { ds, transaction } = fakeDataSource();
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(make())
      .mockResolvedValue('done');
    await expect(retryTransaction(ds, work, exhausted)).resolves.toBe('done');
    expect(work).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('gives up after the third try with what `exhausted` makes of the last error', async () => {
    const { ds } = fakeDataSource();
    const made = vi.fn((cause: unknown) => new Error('out of tries', { cause }));
    const work = vi
      .fn<() => Promise<string>>()
      .mockImplementation(() => Promise.reject(deadlock()));
    await expect(retryTransaction(ds, work, made)).rejects.toThrow('out of tries');
    expect(made).toHaveBeenCalledTimes(1);
    expect(made.mock.calls[0]![0]).toMatchObject({ code: '40P01' });
    expect(TRANSACTION_TRIES).toBe(3);
    expect(work).toHaveBeenCalledTimes(3);
  });

  it('succeeds on the third try', async () => {
    const { ds } = fakeDataSource();
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(deadlock())
      .mockRejectedValueOnce(new TryAgain())
      .mockResolvedValue('done');
    await expect(retryTransaction(ds, work, exhausted)).resolves.toBe('done');
    expect(work).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['a unique violation with no index named', () => uniqueViolation()],
    ['a unique violation of another index', () => uniqueViolation('devices_public_key_key')],
    [
      'another error on the invite code index',
      () => Object.assign(new Error('check'), { code: '23514', constraint: 'crawls_invite_code' }),
    ],
    ['an error with no code', () => new Error('broken')],
  ])('throws %s at once, as it is', async (_name, make) => {
    const { ds } = fakeDataSource();
    const other = make();
    const work = vi.fn<() => Promise<string>>().mockRejectedValue(other);
    await expect(retryTransaction(ds, work, exhausted)).rejects.toBe(other);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('gives up after the third invite code clash too', async () => {
    const { ds } = fakeDataSource();
    const work = vi
      .fn<() => Promise<string>>()
      .mockImplementation(() => Promise.reject(codeClash()));
    await expect(retryTransaction(ds, work, exhausted)).rejects.toThrow('out of tries');
    expect(work).toHaveBeenCalledTimes(3);
  });
});

describe('what retryTransaction logs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs every deadlock as a warning with its code, and never a TryAgain or a code clash', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { ds } = fakeDataSource();
    const work = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TryAgain())
      .mockRejectedValueOnce(deadlock())
      .mockResolvedValue('done');
    await retryTransaction(ds, work, exhausted);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('try 2 of 3');
    expect(warn.mock.calls[0]![0]).toContain('code 40P01');
    warn.mockClear();
    const clashing = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(codeClash())
      .mockResolvedValue('done');
    await retryTransaction(ds, clashing, exhausted);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('isRandomClash', () => {
  it('knows a clash by the unique violation and the index’s name together', () => {
    expect(isRandomClash(codeClash())).toBe(true);
    expect(isRandomClash(wrappedCodeClash())).toBe(true);
    expect(isRandomClash(uniqueViolation('crawl_members_pkey'))).toBe(false);
    expect(isRandomClash(deadlock())).toBe(false);
    expect(isRandomClash(null)).toBe(false);
  });
});

describe('isDeadlock', () => {
  it('knows a deadlock by its code only', () => {
    expect(isDeadlock(deadlock())).toBe(true);
    expect(isDeadlock(wrappedDeadlock())).toBe(true);
    expect(isDeadlock(new Error('deadlock detected'))).toBe(false);
    expect(isDeadlock(null)).toBe(false);
    expect(isDeadlock('40P01')).toBe(false);
  });
});
