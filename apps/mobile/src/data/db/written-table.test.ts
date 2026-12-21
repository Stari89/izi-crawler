import { writtenTable } from './written-table';

describe('writtenTable', () => {
  it.each([
    ['INSERT INTO crawls (id) VALUES (?)'],
    ['insert or replace into "crawls" (id) VALUES (?)'],
    ['UPDATE crawls SET name = ?'],
    ['DELETE FROM crawls WHERE id = ?'],
    ['REPLACE INTO crawls (id) VALUES (?)'],
    ['  \n\tInSeRt   into   crawls (id) VALUES (?)'],
    ['update CRAWLS set x = 1'],
  ])('returns the table for %s', (sql) => {
    expect(writtenTable(sql)?.toLowerCase()).toBe('crawls');
  });

  it('returns the table name as written, without quotes', () => {
    expect(writtenTable('insert or replace into "crawls" (id) VALUES (?)')).toBe('crawls');
  });

  it.each([
    ['SELECT * FROM crawls'],
    ['CREATE TABLE crawls (id INTEGER) STRICT'],
    ['PRAGMA user_version'],
    ['BEGIN IMMEDIATE'],
  ])('returns null for %s', (sql) => {
    expect(writtenTable(sql)).toBeNull();
  });
});
