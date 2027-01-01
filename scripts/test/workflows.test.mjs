// The repository is public, so a pull request from a fork brings its own workflow files. These rules
// keep the hosts (the mini PC and the Mac) out of reach of anything a pull request can start.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';

const folder = new URL('../../.github/workflows/', import.meta.url);
const files = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name));

// Only someone with write access can start these, or GitHub's own clock.
const TRIGGERS_FOR_THE_HOSTS = ['schedule', 'workflow_call', 'workflow_dispatch'];

// The keys of a workflow's `on:` block (two spaces in), or the triggers of its short forms.
export function triggersOf(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^(on|'on'|"on"):/.test(line));
  if (start === -1) return [];
  const inline = lines[start].replace(/^[^:]+:/, '').replace(/#.*$/, '').trim();
  if (inline !== '') return inline.replace(/[[\]]/g, '').split(',').map((name) => name.trim()).filter(Boolean);
  const triggers = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const key = /^ {2}([A-Za-z_]+):/.exec(line);
    if (key) triggers.push(key[1]);
  }
  return triggers;
}

test('triggersOf reads the block form and the short forms', () => {
  assert.deepEqual(triggersOf('name: x\non:\n  push:\n    branches: [main]\n  pull_request:\n\njobs:\n  a:\n'), ['push', 'pull_request']);
  assert.deepEqual(triggersOf('on: [push, pull_request]\njobs:\n'), ['push', 'pull_request']);
  assert.deepEqual(triggersOf('on: workflow_dispatch # by hand\njobs:\n'), ['workflow_dispatch']);
  assert.deepEqual(triggersOf('jobs:\n'), []);
});

test('there are workflows to check, and each has triggers', () => {
  assert.ok(files.length >= 5, `only ${files.length} workflow files`);
  for (const name of files) {
    assert.notDeepEqual(triggersOf(readFileSync(new URL(name, folder), 'utf8')), [], `${name}: no triggers found`);
  }
});

for (const name of files) {
  const text = readFileSync(new URL(name, folder), 'utf8');
  const triggers = triggersOf(text);

  // It runs a fork's pull request with the repository's secrets and a token that can write.
  test(`${name}: never pull_request_target`, () => {
    assert.equal(triggers.includes('pull_request_target'), false);
    assert.doesNotMatch(text, /pull_request_target/);
  });

  if (/self-hosted/.test(text)) {
    test(`${name}: runs on a host, so only someone with write access can start it`, () => {
      const others = triggers.filter((trigger) => !TRIGGERS_FOR_THE_HOSTS.includes(trigger));
      assert.deepEqual(others, [], `a workflow with a self-hosted job may only have ${TRIGGERS_FOR_THE_HOSTS.join(', ')}`);
    });
  }
}
