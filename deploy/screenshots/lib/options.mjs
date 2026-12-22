// Command line options and input files of the native shooters. A UsageError is the caller's mistake: the
// shooters print it as `error: <message>` and exit 1.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { shortReason } from './lane.mjs';

export class UsageError extends Error {}

export function usage(message) {
  throw new UsageError(message);
}

const camelCase = (name) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

// `required` are the names of the text options, `numbers` is { name: [default, min, max?] } of the whole
// numbers. Returns the values by their camelCase names (metro-port is metroPort).
export function parseOptions({ required, numbers }, args = process.argv.slice(2)) {
  const options = {};
  for (const name of required) options[name] = { type: 'string' };
  for (const [name, [fallback]] of Object.entries(numbers)) options[name] = { type: 'string', default: String(fallback) };
  let values;
  try {
    ({ values } = parseArgs({ args, options }));
  } catch (error) {
    usage(error.message);
  }
  const parsed = {};
  for (const name of required) {
    if (!values[name]) usage(`missing --${name}`);
    parsed[camelCase(name)] = values[name];
  }
  for (const [name, [, min, max]] of Object.entries(numbers)) {
    const value = Number(values[name]);
    if (!Number.isInteger(value) || value < min || value > (max ?? Number.MAX_SAFE_INTEGER)) {
      usage(`--${name} must be a whole number from ${min}${max === undefined ? '' : ` to ${max}`}`);
    }
    parsed[camelCase(name)] = value;
  }
  return parsed;
}

export function readJson(file, what) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return usage(`cannot read ${what} ${file}: ${shortReason(error)}`);
  }
}
