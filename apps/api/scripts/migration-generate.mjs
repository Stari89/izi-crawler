// Cross-platform wrapper: npm run migration:generate -w @izi-crawler/api --name=AddVenues
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';

const name = process.env.npm_config_name;
if (!name) {
  console.error('Usage: npm run migration:generate -w @izi-crawler/api --name=<MigrationName>');
  process.exit(1);
}
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', shell: true }).status ?? 1;

const build = run('nest', ['build']);
if (build !== 0) process.exit(build);
process.exit(
  run('typeorm', [
    'migration:generate',
    '-d',
    'dist/database/data-source.js',
    `src/database/migrations/${name}`,
    ...process.argv.slice(2),
  ]),
);
