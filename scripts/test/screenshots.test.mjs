import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBranch, dispatchArgs } from '../screenshots.mjs';

const sha = 'a'.repeat(40);

test('checkBranch: a detached HEAD', () => {
  assert.equal(
    checkBranch({ branch: 'HEAD', head: sha, remoteHead: sha }),
    'check out a branch first',
  );
});

test('checkBranch: a branch that is not on origin', () => {
  assert.equal(
    checkBranch({ branch: 'feature/x', head: sha, remoteHead: null }),
    'push feature/x first',
  );
});

test('checkBranch: a branch that differs from origin', () => {
  assert.equal(
    checkBranch({ branch: 'feature/x', head: sha, remoteHead: 'b'.repeat(40) }),
    'feature/x differs from origin/feature/x: push or pull first',
  );
});

test('checkBranch: a pushed branch', () => {
  assert.equal(checkBranch({ branch: 'feature/x', head: sha, remoteHead: sha }), null);
});

test('dispatchArgs', () => {
  assert.deepEqual(dispatchArgs('feature/x', ['-f', 'only=crawls']), [
    'workflow',
    'run',
    'screenshots.yml',
    '--ref',
    'main',
    '-f',
    'ref=feature/x',
    '-f',
    'only=crawls',
  ]);
});
