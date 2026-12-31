import { deleteExpoDatabase, isDatabaseNotFound } from './expo-engine';

// The real one: the set-up file replaces it for every other test.
jest.unmock('./expo-engine');

const mockDelete = jest.fn();
jest.mock('expo-sqlite', () => ({
  deleteDatabaseAsync: (...args: unknown[]) => mockDelete(...args),
}));

afterEach(() => mockDelete.mockReset());

describe('deleteExpoDatabase', () => {
  it('ignores a missing file (Android and iOS messages)', async () => {
    mockDelete.mockRejectedValueOnce(new Error("Database 'fixture-a.db' not found"));
    await expect(deleteExpoDatabase('fixture-a.db')).resolves.toBeUndefined();
    mockDelete.mockRejectedValueOnce(
      new Error('Calling the function has failed -> Caused by: Database /x/fixture-a.db not found'),
    );
    await expect(deleteExpoDatabase('fixture-a.db')).resolves.toBeUndefined();
  });

  it('rejects when the database is open or the file cannot be removed', async () => {
    mockDelete.mockRejectedValueOnce(
      new Error(
        "Unable to delete database 'fixture-a.db' that is currently open. Close it prior to deletion.",
      ),
    );
    await expect(deleteExpoDatabase('fixture-a.db')).rejects.toThrow('currently open');
    mockDelete.mockRejectedValueOnce(
      new Error("Unable to delete the database file for 'a' database"),
    );
    await expect(deleteExpoDatabase('a')).rejects.toThrow('Unable to delete');
  });

  it('resolves when the delete works', async () => {
    mockDelete.mockResolvedValueOnce(undefined);
    await expect(deleteExpoDatabase('a.db')).resolves.toBeUndefined();
    expect(mockDelete).toHaveBeenCalledWith('a.db');
  });
});

describe('isDatabaseNotFound', () => {
  it('is false for other errors', () => {
    expect(isDatabaseNotFound(new Error('disk full'))).toBe(false);
    expect(isDatabaseNotFound('Database x not found, currently open')).toBe(false);
  });
});
