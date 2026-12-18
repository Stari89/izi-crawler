import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.join(__dirname, '..');

// Files that later tasks of the restyle rewrite; each task removes its files from this list.
const pending = [
  'app/(home)/_layout.tsx',
  'app/(home)/crawls.tsx',
  'app/new.tsx',
  'app/crawl/[crawlId]/(tabs)/_layout.tsx',
  'app/observe/[crawlId]/(tabs)/_layout.tsx',
  'components/CrawlTitleRow.tsx',
  'components/CrewStrip.tsx',
  'components/TabBarWithMiddleButton.tsx',
  'components/crawl-tabs/MapTab.tsx',
];

function collect(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full === path.join(srcDir, 'components', 'ui')) continue;
      out.push(...collect(full));
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

const files = [...collect(path.join(srcDir, 'app')), ...collect(path.join(srcDir, 'components'))]
  .map((f) => path.relative(srcDir, f).split(path.sep).join('/'))
  .filter((f) => !pending.includes(f));

describe('dark frame', () => {
  it.each(files)('%s is readable on dark', (file) => {
    const source = fs.readFileSync(path.join(srcDir, file), 'utf8');
    const rnImport = /import\s*\{([^}]*)\}\s*from\s*'react-native'/g;
    for (const match of source.matchAll(rnImport)) {
      expect(`${file} imports Text from react-native: ${/\bText\b/.test(match[1])}`).toMatch(
        /: false$/,
      );
    }
    if (source.includes('borderWidth')) {
      const hasColor = source.includes('borderColor') || source.includes('border-border');
      expect(`${file} has borderWidth without a border colour: ${!hasColor}`).toMatch(/: false$/);
    }
    expect(`${file} has a hard-coded colour: ${/#[0-9a-fA-F]{3,8}\b/.test(source)}`).toMatch(
      /: false$/,
    );
  });
});
