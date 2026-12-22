import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBranch, dispatchArgs, isMissingRemoteRef } from '../screenshots.mjs';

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

test('dispatchArgs: the platform switches pass through', () => {
  assert.deepEqual(
    dispatchArgs('feature/x', ['-f', 'android=false', '-f', 'ios=false', '-f', 'skip_phone_landscape=false']),
    [
      'workflow',
      'run',
      'screenshots.yml',
      '--ref',
      'main',
      '-f',
      'ref=feature/x',
      '-f',
      'android=false',
      '-f',
      'ios=false',
      '-f',
      'skip_phone_landscape=false',
    ],
  );
});

test('isMissingRemoteRef: only a branch origin lacks', () => {
  assert.equal(isMissingRemoteRef("fatal: couldn't find remote ref feature/x"), true);
  assert.equal(isMissingRemoteRef('fatal: unable to access https://github.com/: timed out'), false);
  assert.equal(isMissingRemoteRef("fatal: 'origin' does not appear to be a git repository"), false);
});
