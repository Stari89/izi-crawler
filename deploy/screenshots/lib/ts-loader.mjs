// A tiny Node loader hook: resolves the app's "@/" alias and extensionless imports, so plain .mjs
// scripts can import the app's TypeScript (Node strips the types itself).
// The source root is the absolute path of apps/mobile/src, in IZI_APP_SRC.
// Used with module.registerHooks(): synchronous hooks that run in the importing thread.
import { existsSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';


// Bare packages replaced by empty stand-ins. The dev list only reads constants, and the container
// has no node_modules. Stubs win even when the real package is installed, so the result is the same
// everywhere. Any other bare import fails on purpose, even where Node could load it (CI has the app's
// node_modules), so a pull request that adds one fails in CI as it would in the container: add the
// package here (on main), or remove the import.
const reactHooks = ['useSyncExternalStore', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef', 'useContext', 'createContext'];
const STUBS = {
  react: `${reactHooks.map((name) => `export const ${name} = () => {};`).join('\n')}\nexport default { ${reactHooks.join(', ')} };\n`,
};
const STUB_PREFIX = 'izi-stub:';

function tryFile(base) {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const isBare = (specifier) =>
  !specifier.startsWith('@/') && !specifier.startsWith('./') && !specifier.startsWith('../') &&
  !specifier.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(specifier);

export function resolve(specifier, context, next) {
  if (Object.hasOwn(STUBS, specifier)) return { url: STUB_PREFIX + specifier, shortCircuit: true };
  if (isBare(specifier) && !isBuiltin(specifier)) {
    const from = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : context.parentURL;
    throw new Error(
      `the dev list imports the package '${specifier}' (from ${from}), and only ${Object.keys(STUBS).join(', ')} ` +
        'can be read without the app\'s node_modules: remove the import, or add a stand-in for the package to ' +
        'STUBS in deploy/screenshots/lib/ts-loader.mjs on main',
    );
  }
  let base = null;
  if (specifier.startsWith('@/')) {
    const SRC = process.env.IZI_APP_SRC;
    if (!SRC) throw new Error('IZI_APP_SRC is not set');
    base = path.join(SRC, specifier.slice(2));
  } else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
  }
  if (base) {
    const file = tryFile(base);
    if (file) return next(pathToFileURL(file).href, context);
  }
  return next(specifier, context);
}

export function load(url, context, next) {
  if (url.startsWith(STUB_PREFIX)) {
    return { format: 'module', source: STUBS[url.slice(STUB_PREFIX.length)], shortCircuit: true };
  }
  // Say the format of the app's TypeScript ourselves: the app's package.json has no "type", so Node would guess and warn.
  if (url.startsWith('file:') && (url.endsWith('.ts') || url.endsWith('.tsx'))) {
    return next(url, { ...context, format: 'module-typescript' });
  }
  return next(url, context);
}
