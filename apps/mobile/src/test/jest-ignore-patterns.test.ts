import fs from 'node:fs';
import path from 'node:path';

// Jest's ignore patterns are regular expressions matched against a file's full path.
// A pattern with <rootDir> gets the checkout's path pasted in unescaped, and on Windows
// Jest then keeps a backslash before a regex character as an escape: a checkout under
// ".claude\worktrees" gave "\.claude", which no path matches, so Jest ran the Playwright
// files. A pattern with no <rootDir> and "/" between the folders works everywhere.

const mobileDir = path.join(__dirname, '..', '..');
const config = JSON.parse(fs.readFileSync(path.join(mobileDir, 'package.json'), 'utf8'))
  .jest as Record<string, unknown>;
const regexOptions = [
  'testPathIgnorePatterns',
  'transformIgnorePatterns',
  'modulePathIgnorePatterns',
  'watchPathIgnorePatterns',
  'coveragePathIgnorePatterns',
  'testRegex',
];
const ignorePatterns = config.testPathIgnorePatterns as string[];

// What Jest does to a pattern on Windows (replacePathSepForRegex in jest-regex-util).
function onWindows(pattern: string): string {
  return pattern.replace(/(\/|(.)?\\(?![[\]{}()*+?.^$|\\]))/g, (_match, _sep, before?: string) =>
    before && before !== '\\' ? `${before}\\\\` : '\\\\',
  );
}

function ignored(file: string, patterns: string[]): boolean {
  return patterns.some((pattern) => new RegExp(pattern).test(file));
}

const checkouts = {
  posix: ['/home/dev/repo', '/home/dev/c++ (old)/repo/.claude/worktrees/one'],
  windows: ['D:\\development\\repo', 'D:\\dev (old)\\repo\\.claude\\worktrees\\one'],
};
const e2eFiles = fs
  .readdirSync(path.join(mobileDir, 'e2e'))
  .map((name) => `apps/mobile/e2e/${name}`);
const jestFiles = [
  'apps/mobile/app.config.test.ts',
  'apps/mobile/src/test/screens.test.tsx',
  'apps/mobile/src/data/e2e/some.test.ts',
];

describe("Jest's ignore patterns", () => {
  it('have no <rootDir> in a regular expression', () => {
    for (const option of regexOptions) {
      const value = config[option] ?? [];
      for (const pattern of Array.isArray(value) ? value : [value]) {
        expect({ option, pattern, hasRootDir: String(pattern).includes('<rootDir>') }).toEqual({
          option,
          pattern,
          hasRootDir: false,
        });
      }
    }
  });

  it('finds the Playwright files to check', () => {
    expect(e2eFiles).toContain('apps/mobile/e2e/routes.spec.ts');
  });

  it.each(checkouts.posix)(
    'leave out the Playwright files on Linux and macOS, in %s',
    (checkout) => {
      for (const file of e2eFiles)
        expect([file, ignored(`${checkout}/${file}`, ignorePatterns)]).toEqual([file, true]);
      for (const file of jestFiles)
        expect([file, ignored(`${checkout}/${file}`, ignorePatterns)]).toEqual([file, false]);
    },
  );

  it.each(checkouts.windows)('leave out the Playwright files on Windows, in %s', (checkout) => {
    const patterns = ignorePatterns.map(onWindows);
    const native = (file: string) => `${checkout}\\${file.split('/').join('\\')}`;
    for (const file of e2eFiles)
      expect([file, ignored(native(file), patterns)]).toEqual([file, true]);
    for (const file of jestFiles)
      expect([file, ignored(native(file), patterns)]).toEqual([file, false]);
  });

  it('showed the bug: the old pattern missed a checkout under a dot folder on Windows', () => {
    const checkout = 'D:\\development\\repo\\.claude\\worktrees\\one';
    const old = onWindows(`${checkout}\\apps\\mobile/e2e/`);
    expect(new RegExp(old).test(`${checkout}\\apps\\mobile\\e2e\\routes.spec.ts`)).toBe(false);
  });
});
