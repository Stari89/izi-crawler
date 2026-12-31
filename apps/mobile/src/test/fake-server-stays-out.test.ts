import fs from 'node:fs';
import path from 'node:path';

const mobileDir = path.join(__dirname, '..', '..');
const testingDir = 'src/data/sync/testing/';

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
  .filter((file) => !file.startsWith(testingDir))
  .filter((file) => !/\.(test\.tsx?|apitest\.ts)$/.test(file));

describe('the fake server stays out of the app', () => {
  it('reads the app and the browser tests', () => {
    expect(files).toContain('src/data/sync/http-api.ts');
    expect(files).toContain('e2e/global-setup.ts');
  });

  it('no file outside the tests names it', () => {
    // The second text is how a file inside src/data/sync/ would import it.
    const naming = files.filter((file) =>
      /sync\/testing|testing\/fake-server/.test(
        fs.readFileSync(path.join(mobileDir, file), 'utf8'),
      ),
    );
    expect(naming).toEqual([]);
  });
});
