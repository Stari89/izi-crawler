// Prints a checkout's dev list as JSON: node read-screens.mjs <app-dir>   (<app-dir> is apps/mobile)
import { register } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const appDir = path.resolve(process.argv[2] ?? '');
const devDir = path.join(appDir, 'src', 'dev');
const listFile = path.join(devDir, 'screen-list.ts');

try {
  process.env.IZI_APP_SRC = path.join(appDir, 'src');
  register('./lib/ts-loader.mjs', import.meta.url);
  const { screenList } = await import(pathToFileURL(listFile).href);
  const { hrefPath } = await import(pathToFileURL(path.join(devDir, 'href-path.ts')).href);
  const screens = screenList.map((entry) => {
    const screen = { title: entry.title, group: entry.group, route: hrefPath(entry.href) };
    if (entry.variant) screen.variant = entry.variant;
    return screen;
  });
  console.log(JSON.stringify(screens, null, 1));
} catch (error) {
  console.error(`error: cannot read the dev list (${listFile}): ${error?.message ?? error}`);
  process.exit(1);
}
