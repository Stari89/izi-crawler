import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { migrations } from './index.js';

const FILE_RE = /^(\d+)-.+\.ts$/;
const NAME_RE = /(\d+)$/;

const files = readdirSync(import.meta.dirname).filter(
  (f) => f !== 'index.ts' && !f.endsWith('.spec.ts') && f.endsWith('.ts'),
);
const listed = migrations.map((m) => NAME_RE.exec(m.name)![1]);

describe('migrations index', () => {
  it('lists every migration file in src/database/migrations', () => {
    const onDisk = files.map((f) => {
      expect(f).toMatch(FILE_RE);
      return FILE_RE.exec(f)![1];
    });
    expect([...listed].sort()).toEqual(onDisk.sort());
  });

  it('is in timestamp order', () => {
    expect(listed).toEqual([...listed].sort((a, b) => Number(a) - Number(b)));
  });
});
