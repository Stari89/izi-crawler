import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLog, createResults, minutes, shortReason, shotFile, withTimeout } from '../lib/lane.mjs';

test('createLog prints the clock, the time since it began and the lane', () => {
  let now = Date.UTC(2026, 11, 21, 9, 5, 3);
  const lines = [];
  const log = createLog('android', { now: () => now, write: (line) => lines.push(line) });
  log('started');
  now += 65 * 60 * 1000 + 7000;
  log('done');
  assert.deepEqual(lines, ['[09:05:03 +00:00] android: started', '[10:10:10 +65:07] android: done']);
});

test('minutes', () => {
  assert.equal(minutes(0), '0:00');
  assert.equal(minutes(130400), '2:10');
  assert.equal(minutes(3725000), '62:05');
});

const here = path.dirname(fileURLToPath(import.meta.url));
const lane = path.join(here, '..', 'lib', 'lane.mjs');

test('withTimeout rejects with the rounded seconds', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 1400), /^Error: timed out after 1 s$/);
  assert.equal(await withTimeout(Promise.resolve('done'), 1000), 'done');
});

test('shortReason keeps the first line and 120 characters', () => {
  assert.equal(shortReason(new Error('a\nb')), 'a');
  const reason = shortReason(new Error('x'.repeat(200)));
  assert.equal(reason.length, 120);
  assert.ok(reason.endsWith('...'));
});

test('shotFile', () => {
  assert.equal(shotFile('android', 's22-portrait', '00-welcome'), 'android/s22-portrait/00-welcome.png');
});

test('results hold finished passes and passes in progress', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lane-'));
  try {
    const results = createResults('x', dir);
    const a = results.begin('a');
    const b = results.begin('b');
    a.record({ screenIndex: 0, file: 'x/a/0.png' });
    b.record({ screenIndex: 0, missing: 'why' });
    a.finish();
    const expected = [
      { passId: 'a', screenIndex: 0, file: 'x/a/0.png' },
      { passId: 'b', screenIndex: 0, missing: 'why' },
    ];
    assert.deepEqual(results.soFar(), expected);
    const written = JSON.parse(readFileSync(path.join(dir, 'results-x.json'), 'utf8'));
    assert.deepEqual(written, { platform: 'x', shots: expected });
    assert.ok(!existsSync(path.join(dir, 'results-x.json.tmp')));
    assert.equal(results.taken(), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(
  'a signal writes the results and exits 143',
  { skip: process.platform === 'win32' ? 'signals are not delivered on Windows' : false },
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lane-'));
    try {
      const script = path.join(dir, 'stopped.mjs');
      writeFileSync(
        script,
        [
          `import { createResults, onStop } from ${JSON.stringify(pathToFileURL(lane).href)};`,
          `const results = createResults('x', ${JSON.stringify(dir)});`,
          `results.begin('a').record({ screenIndex: 0, file: 'x/a/0.png' });`,
          `onStop({ name: 'stopped', results, stop: () => new Promise(() => {}), graceMs: 300 });`,
          `console.log('ready');`,
          `setInterval(() => {}, 1000);`,
        ].join('\n'),
      );
      const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      const exited = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
      try {
        const until = Date.now() + 10000;
        while (!stdout.includes('ready')) {
          if (Date.now() > until) throw new Error(`never ready: ${stderr}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const started = Date.now();
        child.kill('SIGTERM');
        const code = await exited;
        assert.equal(code, 143);
        assert.ok(Date.now() - started < 3000, 'took 3 s or more to exit');
        const written = JSON.parse(readFileSync(path.join(dir, 'results-x.json'), 'utf8'));
        assert.deepEqual(written, { platform: 'x', shots: [{ passId: 'a', screenIndex: 0, file: 'x/a/0.png' }] });
        assert.match(stderr, /stopped by SIGTERM; kept 1 screenshots/);
      } finally {
        child.kill('SIGKILL');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
