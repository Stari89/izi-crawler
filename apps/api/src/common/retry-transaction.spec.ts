import { Logger } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { TRANSACTION_TRIES, TryAgain, isDeadlock, retryTransaction } from './retry-transaction.js';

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

  it('throws any other error at once, as it is', async () => {
    const { ds } = fakeDataSource();
    const other = Object.assign(new Error('duplicate key'), { code: '23505' });
    const work = vi.fn<() => Promise<string>>().mockRejectedValue(other);
    await expect(retryTransaction(ds, work, exhausted)).rejects.toBe(other);
    expect(work).toHaveBeenCalledTimes(1);
  });
});

describe('what retryTransaction logs', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs every deadlock as a warning with its code, and never a TryAgain', async () => {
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
