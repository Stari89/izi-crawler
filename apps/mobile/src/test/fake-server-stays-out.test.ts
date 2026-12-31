import fs from 'node:fs';
import path from 'node:path';

const mobileDir = path.join(__dirname, '..', '..');
// An import or require of a path with a testing/ segment.
const importsTesting =
  /(?:\bfrom|\bimport|\brequire(?:Actual)?\s*\(|\bimport\s*\()\s*['"](?:[^'"\n]*\/)?testing(?:\/[^'"\n]*)?['"]/;

function collect(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? collect(full) : [full];
  });
}

const files = ['src', 'e2e']
  .flatMap((dir) => collect(path.join(mobileDir, dir)))
  .map((file) => path.relative(mobileDir, file).split(path.sep).join('/'))
  .filter((file) => /\.[cm]?[jt]sx?$/.test(file))
  .filter((file) => !file.split('/').includes('testing'))
  .filter((file) => !/\.(test\.tsx?|apitest\.ts)$/.test(file))
  // Jest's own set-up file: only Jest loads it (package.json, setupFilesAfterEnv).
  .filter((file) => file !== 'src/test/setup.ts');

describe('the fake server and the test set-up stay out of the app', () => {
  it('reads the app and the browser tests', () => {
    expect(files).toContain('src/data/sync/http-api.ts');
    expect(files).toContain('e2e/global-setup.ts');
  });

  it('no file outside the tests imports from a testing folder', () => {
    const importing = files.filter((file) =>
      importsTesting.test(fs.readFileSync(path.join(mobileDir, file), 'utf8')),
    );
    expect(importing).toEqual([]);
  });
});
