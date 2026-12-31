import fs from 'node:fs';
import path from 'node:path';

import { screenList } from '@/dev/screen-list';

const appDir = path.join(__dirname, '..', 'app');
// `/` opens Crawls: there is no Welcome screen.
const redirects = new Set([
  'index.tsx',
  'crawl/[crawlId]/index.tsx',
  'observe/[crawlId]/index.tsx',
]);

function routeFiles(dir: string, prefix = ''): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`;
    return entry.isDirectory()
      ? routeFiles(path.join(dir, entry.name), `${relative}/`)
      : [relative];
  });
}

function toPattern(file: string): string {
  const segments = file
    .replace(/\.tsx$/, '')
    .split('/')
    .filter((segment) => !/^\(.*\)$/.test(segment));
  if (segments[segments.length - 1] === 'index') segments.pop();
  return `/${segments.join('/')}`;
}

test('the screen list covers every route file', () => {
  const patterns = routeFiles(appDir)
    .filter((file) => file.endsWith('.tsx'))
    .filter((file) => path.basename(file) !== '_layout.tsx')
    .filter((file) => !redirects.has(file.replace(/\([^)]*\)\//g, '')))
    .map(toPattern);
  expect(new Set(patterns)).toEqual(new Set(screenList.map((s) => s.path)));
});

test('screen list paths are unique', () => {
  const paths = screenList.filter((s) => !s.variant).map((s) => s.path);
  expect(new Set(paths).size).toBe(paths.length);
});
