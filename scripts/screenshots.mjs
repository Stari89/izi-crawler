// Starts the "Screenshots" workflow for the branch checked out here and prints the run's link.
// Usage: npm run screenshots                      (every screen)
//        npm run screenshots -- -f only=<text>    (only screens whose title or route contains <text>)
//        npm run screenshots -- -f android=false  (no Android; default true)
//        npm run screenshots -- -f ios=false      (no iOS; default true)
//        npm run screenshots -- -f web=false      (no web; default true)
//        npm run screenshots -- -f skip_phone_landscape=false   (phones in landscape too; default true)
// The -f options can be combined.
// The branch must be pushed and the same as origin's: the workflow shoots what GitHub has. The workflow
// itself always runs from main (--ref main); the branch is its `ref` input.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const WORKFLOW = 'screenshots.yml';

// Returns why the branch cannot be shot, or null when it can.
export function checkBranch({ branch, head, remoteHead }) {
  if (branch === 'HEAD') return 'check out a branch first';
  if (remoteHead === null) return `push ${branch} first`;
  if (head !== remoteHead) return `${branch} differs from origin/${branch}: push or pull first`;
  return null;
}

export function dispatchArgs(branch, extra) {
  return ['workflow', 'run', WORKFLOW, '--ref', 'main', '-f', `ref=${branch}`, ...extra];
}

// True when `git fetch origin <branch>` failed because origin has no such branch (its stderr).
export function isMissingRemoteRef(stderr) {
  return /couldn't find remote ref/i.test(stderr);
}

class Failure extends Error {}

// Runs a program without a shell; returns its trimmed stdout, or throws Failure with its stderr.
function run(program, args, { quiet = false } = {}) {
  const result = spawnSync(program, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error?.code === 'ENOENT') {
    throw new Failure(
      program === 'gh' ? 'install the GitHub CLI (gh) first' : `${program} is not installed`,
    );
  }
  if (result.error) throw new Failure(`${program}: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = result.stderr.trim() || `exit code ${result.status}`;
    throw new Failure(quiet ? detail : `${program} ${args[0]} failed: ${detail}`);
  }
  return result.stdout.trim();
}

function newestRun() {
  const runs = JSON.parse(
    run('gh', ['run', 'list', '--workflow', WORKFLOW, '--limit', '1', '--json', 'databaseId,url']),
  );
  return runs[0] ?? null;
}

async function main() {
  const extra = process.argv.slice(2);
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
  const head = run('git', ['rev-parse', 'HEAD']);
  let remoteHead = null;
  if (branch !== 'HEAD') {
    let fetched = false;
    try {
      run('git', ['fetch', '--quiet', 'origin', branch], { quiet: true });
      fetched = true;
    } catch (error) {
      // Only a branch origin does not have means "push first"; any other fetch failure is its own error.
      if (!(error instanceof Failure) || !isMissingRemoteRef(error.message)) {
        throw new Failure(`git fetch origin ${branch} failed: ${error.message}`);
      }
    }
    // FETCH_HEAD is the commit the fetch just got, whatever the remote's fetch refspec maps it to.
    if (fetched) {
      try {
        remoteHead = run('git', ['rev-parse', '--verify', '--quiet', 'FETCH_HEAD^{commit}']);
      } catch {
        throw new Failure(
          `git fetch origin ${branch} worked, but its commit (FETCH_HEAD) cannot be read`,
        );
      }
    }
  }
  const problem = checkBranch({ branch, head, remoteHead });
  if (problem) throw new Failure(problem);

  const before = newestRun();
  run('gh', dispatchArgs(branch, extra));
  console.log(`Started Screenshots for ${branch} (${head.slice(0, 7)}).`);

  // The new run takes a few seconds to show up in the list.
  for (let waited = 0; waited < 20; waited += 2) {
    await sleep(2000);
    const latest = newestRun();
    if (latest && latest.databaseId !== before?.databaseId) {
      console.log(latest.url);
      return;
    }
  }
  console.log(`The run has not shown up yet; look for it with: gh run list --workflow ${WORKFLOW}`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`error: ${error instanceof Failure ? error.message : (error?.stack ?? error)}`);
    process.exitCode = 1;
  });
}
