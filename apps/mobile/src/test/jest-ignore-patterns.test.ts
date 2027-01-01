import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Jest's ignore patterns are regular expressions matched against a file's full path.
// A pattern with <rootDir> gets the checkout's path pasted in unescaped, on every system: a
// "+" or a "(" in it changes the pattern. On Windows Jest also keeps a backslash before a regex
// character as an escape: a checkout under ".claude\worktrees" gave "\.claude", which no path
// matches, so Jest ran the Playwright files. A pattern with no <rootDir> and "/" between the
// folders works everywhere.

const mobileDir = path.join(__dirname, '..', '..');
// "apps/mobile", read from the real folders: a renamed folder fails here, not silently.
const workspace = path
  .relative(path.join(mobileDir, '..', '..'), mobileDir)
  .split(path.sep)
  .join('/');
const config = JSON.parse(fs.readFileSync(path.join(mobileDir, 'package.json'), 'utf8'))
  .jest as Record<string, unknown>;
// The options in which Jest replaces <rootDir> inside a regular expression. jest.api.config.js
// spreads this same config, so it has the same patterns.
const regexOptions = [
  'testPathIgnorePatterns',
  'transformIgnorePatterns',
  'modulePathIgnorePatterns',
  'watchPathIgnorePatterns',
  'coveragePathIgnorePatterns',
  'unmockedModulePathPatterns',
];
const ignorePatterns = config.testPathIgnorePatterns as string[];

// Jest's own conversion of a pattern for the system it runs on, from the copy jest-config uses.
const { replacePathSepForRegex } = createRequire(require.resolve('jest-config'))(
  'jest-regex-util',
) as { replacePathSepForRegex: (pattern: string) => string };

// What that conversion does on Windows, so that the Windows cases also run on Linux.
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
const e2eNames = fs.readdirSync(path.join(mobileDir, 'e2e'));
const e2eFiles = e2eNames.map((name) => `${workspace}/e2e/${name}`);
const jestFiles = [
  `${workspace}/app.config.test.ts`,
  `${workspace}/src/test/screens.test.tsx`,
  `${workspace}/src/data/e2e/some.test.ts`,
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
    expect(e2eNames).toContain('routes.spec.ts');
  });

  it("leave out the real Playwright files on this system, with Jest's own conversion", () => {
    const patterns = ignorePatterns.map(replacePathSepForRegex);
    for (const name of e2eNames) {
      expect([name, ignored(path.join(mobileDir, 'e2e', name), patterns)]).toEqual([name, true]);
    }
    expect(ignored(__filename, patterns)).toBe(false);
    expect(ignored(path.join(mobileDir, 'app.config.test.ts'), patterns)).toBe(false);
  });

  it("the Windows conversion here is Jest's own", () => {
    if (path.sep !== '\\') return;
    const samples = [
      ...ignorePatterns,
      'D:\\a\\.b\\(c)/e2e/',
      '/node_modules/(?!(x|y))',
      '\\.css$',
    ];
    for (const pattern of samples) expect(onWindows(pattern)).toBe(replacePathSepForRegex(pattern));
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
});
