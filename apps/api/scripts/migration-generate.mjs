// Cross-platform wrapper: npm run migration:generate -w @izi-crawler/api --name=AddVenues
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import console from 'node:console';

const name = process.env.npm_config_name;
if (!name || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
  console.error(
    'migration:generate needs --name=<MigrationName>: a letter followed by letters, digits or underscores.',
  );
  process.exit(1);
}

const require = createRequire(import.meta.url);
const nestCli = (() => {
  const pkgPath = require.resolve('@nestjs/cli/package.json');
  const bin = JSON.parse(readFileSync(pkgPath, 'utf8')).bin;
  return resolve(dirname(pkgPath), typeof bin === 'string' ? bin : bin.nest);
})();
const typeormCli = require.resolve('typeorm/cli.js');

// No shell: arguments go straight to node, so nothing is interpreted.
const run = (cli, args) =>
  spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' }).status ?? 1;

const build = run(nestCli, ['build']);
if (build !== 0) process.exit(build);
process.exit(
  run(typeormCli, [
    'migration:generate',
    '-d',
    'dist/database/data-source.js',
    `src/database/migrations/${name}`,
    ...process.argv.slice(2),
  ]),
);
