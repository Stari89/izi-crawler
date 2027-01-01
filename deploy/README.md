# deploy

Files that run on the host, outside the Docker images.

- `caddy/izi-crawler.caddy`: Caddy sites: izi-crawler.dko.si (status page; `/health/<env>` proxied to the environment's API and `/web/<env>` to its web's `/version.json`), the web sites staging.izi-crawler.dko.si and beta.izi-crawler.dko.si (proxied to the web containers, with `X-Robots-Tag: noindex` set here so the image stays the same for production), and the `api.<env>` and `s3.<env>` sites. `caddy/test/test-site.sh` adapts the file with the real Caddy in Docker and checks the routes; CI runs it in the `deploy-scripts` job.
- `www/`: the status page (`index.html`, `style.css`, `status.js`, `status-model.js`). `status-model.test.mjs` is tested with `npm run test:www`. The page reads `status/<env>.json`, written by `deploy.sh`. Under an environment with a `webVersion` in its file it shows a web line: a link to the web site and the live version, read from `/web/<env>` on the same host (green when it equals the API's version, `mismatch: web <v>, API <v>` when it differs, `down` when there is no answer). A file without `webVersion` (an environment deployed before the web, or by an old release tag's scripts) shows no web line.
- `host/`: files installed on the host by hand (see below).
- `mac/`: the Mac runners' setup scripts, the iOS build script and what the screenshots' iOS lane needs on the Mac (see "iOS builds" and "Screenshots", "The Mac").
- `screenshots/`: the Screenshots workflow's image, scripts, device list and page (see "Screenshots"). The workflow runs them from its own checkout of `main`; the copy on the host is for running `check-fence.sh` by hand.

The deploys on the self-hosted runner copy these files to the host: every deploy's host step copies `www/` (except `status/` and `apk/`) to `/srv/izi-crawler/www/`, the Caddy site file to `/srv/izi-crawler/deploy/caddy/` (applied with `izi-caddy-apply`), and `host/`, `scripts/`, `builder/` and `screenshots/` to `/srv/izi-crawler/deploy/`. The `host/` files take effect only once they are installed by hand with `sudo /srv/izi-crawler/deploy/host/install.sh` (see Host files below). The installed copies must stay identical to the files here.

## Per-environment Compose projects (staging, beta)

- `compose.yml`: the Compose project for one environment (PostgreSQL+PostGIS, Garage, API, the web, and a one-off `migrate` service). The `web` service runs `ghcr.io/stari89/izi-crawler-web:<IMAGE_TAG>`, the same tag as the API: a static Caddy server on port 8080 in the container, as a non-root user with all capabilities dropped, `no-new-privileges` and a 128 MB memory limit. Its health check (`/version.json`) is in the image.
- `garage/garage.toml`: Garage config shared by staging and beta.
- `env.template`: the `.env` template; secrets are empty and filled by `init-env.sh`.
- `scripts/`: `lib.sh` (helpers), `init-env.sh`, `compose.sh`, `deploy.sh`, `notify-discord.sh`; `scripts/test/rehearse-stack.sh` rehearses the whole stack in a temp directory (never run it on the mini PC; see Rehearsals below for what it needs).

Host layout, under `IZI_ROOT` (default `/srv/izi-crawler`):

```
<IZI_ROOT>/<env>/
  compose.yml      copy of deploy/compose.yml
  garage.toml      copy of deploy/garage/garage.toml
  .env             secrets (including AUTH_TOKEN_SECRET), host ports and CORS_ORIGINS, mode 600, never committed
  deployed.env     IMAGE_TAG=<tag> and WEB_IMAGE_TAG=<tag>, written by the deploy after it succeeds
  data/postgres/   PostgreSQL data
  data/garage/     Garage data
```

Create an environment's `.env` (refuses if it exists, never prints a secret):

```sh
deploy/scripts/init-env.sh staging
```

Run Compose for an environment (adds the project name, compose file and both env files):

```sh
deploy/scripts/compose.sh staging ps
deploy/scripts/compose.sh staging run --rm migrate
```

Host ports are bound to 127.0.0.1: staging API 3100, Garage S3 9100 and web 8100, beta 3200, 9200 and 8200.

Two `.env` keys belong to the web, and `init-env.sh` fills both for a new environment:

- `WEB_HOST_PORT`: the web's host port (8100 staging, 8200 beta).
- `CORS_ORIGINS`: the one list of browser origins the API accepts (comma separated; empty allows none). It is the environment's web site, `https://staging.izi-crawler.dko.si` or `https://beta.izi-crawler.dko.si`. The Compose file passes it to the API, and the API refuses to start if an entry is not an origin (`scheme://host[:port]`, no path or trailing slash).

An `.env` from before the web lacks both. `deploy.sh` adds them with those defaults (the values above), without changing any other line, and logs only the key names.

`AUTH_TOKEN_SECRET` is the API's token signing secret. `init-env.sh` generates it for a new environment, and `deploy.sh` adds a generated one to an older `.env` in the same way.

## Deploying (`scripts/deploy.sh`)

```sh
deploy/scripts/deploy.sh staging sha-1a2b3c4   # tag: main, sha-<7 hex> or vX.Y.Z
```

Run from a checkout of the repo; needs `jq`. One deploy brings up the API and the web at one tag. A deploy:

1. Validates the environment name, the tag, the env's `.env` (exists, mode 600, `API_HOST_PORT` a number, `WEB_HOST_PORT` a number if present) and that both images, `izi-crawler-api:<tag>` and `izi-crawler-web:<tag>`, exist in the registry. Any failure exits 2. Beta's pre-deploy backup runs after this, and a failure there exits 1; in both cases the deploy stops before it copies a file or pulls an image.
2. Adds `WEB_HOST_PORT`, `CORS_ORIGINS` and `AUTH_TOKEN_SECRET` to `.env` if they are missing (after the backup, so a failed backup leaves `.env` untouched), copies `compose.yml` and `garage.toml` into the env directory and creates `data/`.
3. Pulls the new images (`api`, `migrate`, `web`), then checks that the two are the same build: the API image's `APP_VERSION` must equal the `version` in the web image's `/srv/version.json`. If either cannot be read or they differ, it logs `the API image (<a>) and the web image (<w>) of <tag> are not the same build; CI may still be pushing one of them, retry when both image jobs are green` and exits 1 before anything starts, migrates, is swapped or is recorded (only step 2's `.env` keys and file copies have happened). For `main` this happens while CI's two image jobs are out of step or when the web job failed; retry when both image jobs are green.
4. Starts PostgreSQL and Garage and runs the migrations with the new image while the old API keeps running. If the migration fails the script exits 1 and the running API is untouched.
5. Swaps the API (`up -d --wait --wait-timeout 120`), then polls `/health` for up to 60 s. For `sha-...` and `vX.Y.Z` tags the reported version must equal the tag; for `main` any `sha-...` version is accepted. Otherwise it exits 1 (the new API is left as it is; roll back by deploying the previous tag).
6. Brings up the web (`up -d --wait --wait-timeout 120 web`), then polls `/version.json` for up to 60 s. The web must pass the same version rule and report the same version as the API (a backstop to the check in step 3). A failure exits 1 and leaves the new web as it is.
7. Only after a healthy API and web: writes `deployed.env` (`IMAGE_TAG` and `WEB_IMAGE_TAG`, one line each), `www/status/<env>.json` (`env`, `version`, `webVersion`, `deployedAt`) and appends to `www/status/<env>-history.json` (last 50 entries, each with `version`, `webVersion` and `deployedAt`). Every file is written to a temp file and moved into place.
8. Copies `deploy/www/` (except `status/` and `apk/`), the Caddy site file, and `host/`, `scripts/`, `builder/` and `screenshots/` (without their `test/` directories, and without `screenshots/node_modules`) to `IZI_ROOT` and runs `sudo /usr/local/sbin/izi-caddy-apply`.

`IZI_SKIP_PULL=1` and `IZI_SKIP_HOST=1` skip the pull and the host step (rehearsals only; with `IZI_SKIP_PULL=1` the image check looks for the images locally).

Caveats:

- `compose.yml` and `garage.toml` are copied before the migrations run, so a changed PostgreSQL or Garage definition recreates those containers even if the migration then fails. The API container itself is untouched.
- A failed web check leaves the new API and the new web running and records nothing, so `deployed.env` and the status page still name the previous version until a deploy succeeds.
- After a failed `main` deploy the host's local `:main` tag points at the image that failed, so `compose.sh staging up -d` would start it. Redeploy a known-good `sha-` tag to recover.
- An `IMAGE_TAG` exported in your shell overrides `deployed.env` for `compose.sh`. Do not keep one set.

### Rolling back staging

Deploy an older tag: `deploy/scripts/deploy.sh staging sha-<previous>`. The history in `www/status/staging-history.json` lists the versions that were live. Migrations are not reverted, so an old image must work with the current schema.

The older build must have a web image: a `sha-` build from before the web image existed is refused (exit 2, nothing changes), and so is the workflow's `sha` input for it.

Old release tags: a deploy runs the scripts of the ref it was started from, so deploying `v0.1.0` (which predates the web) runs that tag's own scripts. They deploy the API alone and put back that tag's Caddy site file and status page. The next deploy of a current ref puts it right. Until then a web that was running keeps running, but `deployed.env` loses its `WEB_IMAGE_TAG` line, so the health check stops watching that web, and the status page's file for it has no `webVersion`, so its web line disappears. Redeploying beta at `v0.1.0` also takes the staging web's site away (the old Caddy site file has no `staging.izi-crawler.dko.si`) until staging is deployed again. The old ref's `compose.yml` has no `CORS_ORIGINS`, so its API stops allowing the web's origin, and a web that is still running gets its API calls refused until a current ref is deployed. This paragraph is read from the old scripts; it was not tried on a host.

### Discord notifications

`scripts/notify-discord.sh "<message>"` posts to `$DISCORD_WEBHOOK_URL`. Without the variable, or when Discord is down, it logs a warning and exits 0. The URL is never printed.

`scripts/test/rehearse-deploy.sh` rehearses all of this (good deploy, repeat deploy, failing migration, a missing web image, a web at another version and a `main` whose two images differ (both refused before anything starts), an `.env` without the new keys, a malformed `WEB_HOST_PORT`, a missing `API_HOST_PORT`, invalid input) in a temp directory; CI runs it with `rehearse-stack.sh` and `rehearse-beta.sh` in the `deploy-scripts` job.

### Rehearsals

The three rehearsals (`rehearse-stack.sh`, `rehearse-deploy.sh`, `rehearse-beta.sh`) run the real Compose stack with locally built images, so they need both images built as `:rehearsal` first (the commands are at the top of `rehearse-stack.sh`; CI does this before them), and host ports 3100, 9100, 8100, 3200, 9200 and 8200 free on the machine that runs them. They refuse to start if a real `izi-staging` or `izi-beta` project exists or one of those ports is taken. The web images for the other tags they deploy are built from `izi-crawler-web:rehearsal` with only `version.json` changed. Never run them on the mini PC.

## The web image (`apps/mobile/Dockerfile`, CI job `web-image`)

`ghcr.io/stari89/izi-crawler-web` holds the Expo web export, served by Caddy (`apps/mobile/docker/Caddyfile`) on port 8080 in the container. It is built once and runs in every environment: the app config is the neutral `web` variant (named "Izi Crawler"), `EXPO_PUBLIC_API_URL` is never set, and the page finds its API from its own host (`api.<host>`; see `apps/mobile/src/api/api-url.ts`). The image carries `/version.json` (`{"version": "<version>"}`), which the health check, the status page and the deploy read. `<version>` is the build's version (`APP_VERSION`), not the tag it is deployed at: `sha-<7 hex>` for a build of `main` (also under the `main` tag) and `vX.Y.Z` for a release. Bundles and assets are cached for a year (they have content hashes), everything else is `no-store`, and a path that is not a file falls back to the app's page except under `/_expo/` and `/assets/`, where a missing file is a 404. The host's Caddy sets `noindex`, not the image.

CI (`.github/workflows/ci.yml`): the `web-image` job runs after `check`, builds the image with `APP_VERSION` set to the same version and tags the API image gets (`scripts/image-meta.sh` computes both, so the two jobs share one set of rules: `sha-<7 hex>` and `main` on `main`, `vX.Y.Z` for a release tag, `pr-<n>` on a pull request), starts a local API, runs `scripts/web-image-smoke.sh` against the built image and only then pushes it. Pull requests build and test it but never push. `ghcr-cleanup.yml` prunes `izi-crawler-web` like `izi-crawler-api` (a missing package is not an error).

## The runners and the public repository

The repository is public, and three self-hosted runners serve it: one on the mini PC, two on the Mac. A runner takes any job whose `runs-on` names its label, and a pull request from a fork brings its own workflow files. So a fork could change `ci.yml` to run on the mini PC, as the runner's user and outside the screenshots' fence. A personal account cannot tie a runner to certain workflows. Three things stand in the way, and all three must stay:

1. **The setting.** Settings, Actions, General, "Approval for running fork pull request workflows from contributors" is "Require approval for all external contributors". Nothing from a fork runs until the maintainer presses "Approve and run". Check it with `gh api repos/{owner}/{repo}/actions/permissions/fork-pr-contributor-approval`; the answer must say `all_external_contributors`.
2. **The rule for that button.** Read the whole diff first. Never approve a run for a pull request from a fork that changes anything under `.github/`: take the change over into a branch of the repository instead. Every new push to such a pull request needs its own approval and its own reading.
3. **The triggers.** A workflow with a self-hosted job starts only by hand, on a schedule or from another workflow (`workflow_dispatch`, `schedule`, `workflow_call`), and no workflow uses `pull_request_target`. `scripts/test/workflows.test.mjs` fails otherwise (`npm run test:scripts`).

The ruleset `main` (Settings, Rules) is the other half: nothing reaches `main` without a pull request that is up to date with it and whose CI jobs passed, so the workflows that run on the hosts, which always come from `main`, are only ever what went through a pull request.

What a run shows is public too:

- **Logs.** A run on a host prints the machine's name and paths in the runner user's home. That is accepted. Never print an address, a secret or the content of an `.env` in a step.
- **Artifacts.** Anyone signed in to GitHub can download them until they expire: screenshots, simulator builds, test results.
- **Secrets** (`DISCORD_WEBHOOK_URL`, `EXPO_TOKEN`) are not given to a pull request from a fork. Keep them out of any job that a pull request starts.

## Deploy to staging and beta (GitHub Actions)

`.github/workflows/deploy-staging.yml` ("Deploy to staging") and `.github/workflows/deploy-beta.yml` ("Deploy to beta") only call the reusable `.github/workflows/deploy-env.yml`, which runs `deploy.sh <environment> <tag>` on the self-hosted runner on the mini PC. The shared job holds everything below.

Deploy: Actions, "Deploy to staging" or "Deploy to beta", "Run workflow", and pick what to deploy in "Use workflow from". Staging takes `main` or a release tag `vX.Y.Z`; its optional `sha` field deploys a `sha-<short>` build instead (rollbacks). Beta takes only a release tag. From a terminal: `gh workflow run deploy-staging.yml --ref main` (or `--ref vX.Y.Z`, or `--ref main -f sha=sha-<short>`) and `gh workflow run deploy-beta.yml --ref vX.Y.Z`.

What it does: checks out the picked ref, validates the environment and tag, creates `/srv/izi-crawler/<environment>/.env` only if it is missing (secrets generated on the host, never printed), logs in to GHCR with a per-job Docker config that is removed at the end, then runs `deploy.sh`. Runs are serialized per environment (`concurrency: deploy-<environment>`, nothing is cancelled).

Ref guard: the job in `deploy-env.yml` has `if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/v')` (in a reusable workflow `github.ref` is the caller's ref). The workflow file and the scripts come from the ref chosen in the dispatch UI, so without the guard a feature-branch workflow could run on the host; with it, dispatching from any other branch does nothing. A release tag deploys with the deploy process as it was when it was tagged. The tag reaches the scripts only through an environment variable.

Discord: on success a message `✅ <env> deployed <version>: <run url>` is posted (the version comes from `www/status/<env>.json`, falling back to the tag). On failure the run is red and `<Env> deploy of <tag> failed: <run url>` is posted (if the secret is set). If the migrations failed, the old API keeps serving and nothing is recorded. If the new API did not become healthy it is left as is: fix forward, or roll back by deploying an older tag (see above). Read the log of the failed run first.

One-time setup (Task 8 of the CI plan): install and register the runner with the `mini-pc` label under the `gha-runner` user (in the `docker` group), then run the first staging deploy (its host step copies `host/`, `scripts/`, `builder/` and `screenshots/` to `/srv/izi-crawler/deploy/` but fails until the Caddy wrapper exists on a brand-new host) followed by `sudo /srv/izi-crawler/deploy/host/install.sh` (see Host files below), and add the `DISCORD_WEBHOOK_URL` repository secret.

## Android builds (`builder/`, `.github/workflows/build-android.yml`)

"Build Android" builds a signed APK with `eas build --local` in a throwaway builder container on the mini PC, publishes it to the status page (`www/apk/<profile>/`) and posts to Discord. Nothing is uploaded to Expo's build service; the Expo token is only used to look up the EAS project.

One-time setup (owner):

1. Create the EAS project and save its id as the `EAS_PROJECT_ID` repository variable (a variable, not a secret).
2. Create a robot-user access token in Expo and save it as the `EXPO_TOKEN` repository secret.
3. After the first staging deploy that includes `deploy/builder`, create the signing keystore once, in a terminal on the mini PC: `sudo -u gha-runner /srv/izi-crawler/deploy/builder/init-keystore.sh`. It writes `keystore.jks` and `credentials.json` to `/srv/izi-crawler/android/keystore/` (dir 700, files 600, owned by `gha-runner`) and refuses to run if either exists. Every APK is signed with this keystore: if it is lost or replaced, every tester must uninstall and reinstall the app.

Run a build: Actions, "Build Android", "Run workflow", pick the ref in "Use workflow from" and the profile. Only `main` and release tags `vX.Y.Z` can build (same ref guard as the deploys). `staging` builds `main` or a tag. `beta` builds a release tag that was already deployed to staging (it is checked against `www/status/staging-history.json`). From a terminal: `gh workflow run build-android.yml --ref main -f profile=staging`. Runs are serialized (`concurrency: build-android`, nothing is cancelled) and time out after 60 minutes. The mini PC has one runner, so a staging or beta deploy waits behind a running Android build (up to 60 minutes).

Version: the version name is the tag without the `v`, or for `main` the `git describe` from the last release tag (`0.1.0-12-g1a2b3c4`). The version code is the run number plus `VERSION_CODE_OFFSET` (at the top of the workflow, `0`). Android only installs an APK over an older one if its code is higher, so the code must never go down: if the workflow is ever renamed or recreated the run number restarts, so raise the offset above the last published code first (`versionCode` in `www/status/builds.json`). "Re-run jobs" keeps the run number, so a re-run republishes the same code (harmless).

Where things live under `/srv/izi-crawler/`:

- APKs: `www/apk/<profile>/izi-crawler-<profile>-<version>-b<build>.apk`, served by Caddy; the last 10 per profile are kept. `<build>` is the version code, so two builds of one commit are separate files; a re-run of the same build replaces its file. The status page shows it as "(build N)".
- The list the status page reads: `www/status/builds.json`, newest first. A missing or corrupt file is started over.
- Keystore: `android/keystore/` (see above). Build caches: `android/cache/` (npm and Gradle, safe to delete).

Restoring the keystore: the nightly backup copies it to the NAS share (`secrets/android-keystore/` in the backup). After a host loss, copy that directory back to `/srv/izi-crawler/android/keystore/` and set it up the same way: `sudo chown -R gha-runner: /srv/izi-crawler/android/keystore`, `chmod 700` on the directory and `chmod 600` on the files. Do not run `init-keystore.sh` instead: it would create a different key.

Failed builds: the run is red and Discord gets `Android <profile> build of <ref> failed: <run url>`. The cleanup step always removes `apps/mobile/credentials.json` (a copy of the keystore passwords that `build.sh` puts in the checkout), the output APK and any container labelled `izi-android-build` left by a cancelled or timed-out run. Before publishing, `build.sh` reads the APK's `versionCode` and `versionName` with `aapt2` (in a second container without network or secrets) and fails if they differ from the run's version.

Tests: `builder/test/` has plain-bash tests for the four scripts, with a stub in place of Docker; CI runs them in the `deploy-scripts` job. The builder image is built and smoke-tested by `.github/workflows/builder-image.yml` on pull requests and `main` that touch `deploy/builder/`; it is never pushed to a registry (the mini PC builds its own copy in each run).

## iOS builds (`mac/`, `.github/workflows/build-ios.yml`)

"Build iOS" builds the iOS **simulator** app with `eas build --local` on a Mac runner and keeps it as a run artifact for 7 days (a `.tar.gz` holding the `.app`). It is unsigned and needs no Apple Developer account. Phones cannot install it; it shows that iOS still builds, and it runs in the iOS Simulator. Signing and TestFlight come once the Apple account exists.

The Mac is borrowed, so nothing else depends on it. Without it, iOS builds move to EAS cloud builds (`eas build --platform ios` without `--local`); the workflow is the only Mac-specific part.

Mac setup (once, as the admin user, in a terminal on the Mac):

1. Turn off sleep and turn on restart after a power cut: `sudo pmset -a sleep 0 disksleep 0 autorestart 1`. Keep FileVault off: with it on, a restart waits at the unlock screen and the runner never starts.
2. Create the runner user (a standard user): `sudo sysadminctl -addUser gha-runner -fullName "GitHub runner" -password -`.
3. Install Homebrew, then `brew install xcodes aria2 ruby@3.4`.
4. Install Xcode with `xcodes install <version> --experimental-unxip` (asks for an Apple ID; a free one works), then `sudo xcode-select -s /Applications/Xcode-<version>.app`, `sudo xcodebuild -license accept`, `sudo xcodebuild -runFirstLaunch` and `xcodebuild -downloadPlatform iOS`. Expo SDK 58 needs Xcode 26.4 or newer.
5. Copy all of `mac/` to a folder the runner user can read (such as `/tmp/mac`): the scripts need the files beside them (`lib-node.sh`, the plist). There, install the build tools for `gha-runner`: `sudo -u gha-runner -H bash setup-toolchain.sh`. It puts pinned Node, eas-cli, fastlane and CocoaPods in `~gha-runner/tools/` and writes `tools/env.sh`, the environment builds use. The versions are at the top of the script.
6. Register the runner, from the same folder: `bash install-runner.sh`. It downloads the runner into `~gha-runner/actions-runner/`, asks for a registration token (repo Settings → Actions → Runners → New self-hosted runner, the string after `--token`) and for the runner group (press Enter for the default), registers it as `mac-mini` with the label `mac`, and starts it as the LaunchDaemon `com.github.actions-runner.izi-crawler`, so it runs at boot without anyone logged in. With the token in a file (`RUNNER_TOKEN_FILE`, see "The Mac") it refuses while a Screenshots job runs on the Mac. Check it with `sudo launchctl print system/com.github.actions-runner.izi-crawler | grep state`.

The Mac uses `/bin/bash` (version 3.2) for the workflow's steps, so the scripts in `mac/` avoid newer bash features.

Run a build: Actions, "Build iOS", "Run workflow", pick the ref and the profile; or `gh workflow run build-ios.yml --ref main -f profile=staging`. Only `main` and release tags can build. The version name follows the Android rules. Both profiles resolve the version with staging's rules: the rule that beta must already be on staging guards distribution, and a simulator build distributes nothing. `build-ios.sh` fails if the app's `CFBundleShortVersionString` differs from the version. Discord gets a message on success and on failure. Builds are serialized (`concurrency: build-ios`) and time out after 60 minutes.

To run it in the Simulator: download the artifact from the run, unpack it, then `xcrun simctl install booted Izi*.app` with a simulator running (`open -a Simulator`).

Removing everything from the Mac (before returning it): first remove the screenshots' runner and user (see "Screenshots", "The Mac"). Then, in the repo settings, remove the `mac-mini` runner and, as the admin user:

```
sudo launchctl bootout system/com.github.actions-runner.izi-crawler
sudo rm /Library/LaunchDaemons/com.github.actions-runner.izi-crawler.plist
sudo sysadminctl -deleteUser gha-runner
```

Then delete Xcode, Homebrew and the SSH key in `~/.ssh/authorized_keys`, or reset the Mac.

Tests: `mac/test/test-build-ios.sh` tests `build-ios.sh` with stub npm, eas and plutil, and `mac/test/test-install-runner.sh` tests `install-runner.sh` for both runners; CI runs them in the `deploy-scripts` job.

## Screenshots (`screenshots/`, `.github/workflows/screenshots.yml`)

"Screenshots" shoots every screen on the app's Dev list, for a branch or tag, at the device and window sizes in `screenshots/devices.json`, and publishes one page for that branch at `https://izi-crawler.dko.si/screenshots/<name>/`. `https://izi-crawler.dko.si/screenshots/` lists the branches. It has three lanes: the web export of the app shot in Chromium on the mini PC; Android, where Expo Go in emulators on the mini PC loads the branch's app from Metro; and iOS, where Expo Go in simulators on the Mac does the same (see "The Mac").

Run it: Actions, "Screenshots", "Run workflow", with "Use workflow from" set to `main` and six inputs. `ref` is the branch or tag to shoot (default `main`). `android`, `ios` and `web` (all on by default) switch a lane off; at least one must stay on, or the run stops at once. `skip_phone_landscape` (default on) leaves out the landscape passes of the phones. `only` is optional text: only screens whose title or route contains it (case does not matter) are shot, for a quick run (`crawls`). Such a run still replaces the branch's page: the page then shows only those screens until the next full run. From a terminal, on the pushed branch: `npm run screenshots`, or with `-f` options: `npm run screenshots -- -f only=crawls`, `-f android=false`, `-f ios=false` (worth using when the Mac is known to be off), `-f web=false`, `-f skip_phone_landscape=false`. It checks that the branch is pushed and equal to `origin`'s, starts the workflow with `--ref main -f ref=<branch>` and prints the run's link. It needs the GitHub CLI (`gh`).

It runs from `main` and never from the branch, because it is the one workflow that runs branch code on the hosts. Every job has `if: github.ref == 'refs/heads/main'`, so dispatching it from another branch does nothing. The workflow steps and every script a host runs come from `main`'s checkout. Only data comes from the branch: its Dev list and its code, which run in containers on the mini PC (below) and as a user of their own on the Mac ("The Mac"). So a new screen size or a change to the scripts reaches a run only after it is merged.

Seven jobs, two runners (the mini PC's, and the Mac's for the `ios` job), one run at a time (`concurrency: screenshots-<ref>`). Every real run is dispatched from `main`, so all runs share one group: a running run is never cancelled, but GitHub keeps only one waiting run per group, so starting a third run while one runs and one waits cancels the waiting one.

1. `prepare`: refuses a run with all three lanes off, resolves `ref` to a commit (`resolve-ref.sh`: a branch or tag of this repo, never a commit id), builds the image `izi-crawler-screenshots:local`, checks the fence, checks out the commit, reads its Dev list and writes `plan.json` (the screens and the passes of the lanes that are on; a pass is one size and one way round).
2. `web` (when `web` is on): checks the fence again, exports the branch's web app (`npm ci` and `expo export`), serves the export on a local port and shoots each screen at each size with Playwright, four at a time, 60 seconds per screen (of which at most 5 waiting for the network to go quiet: an app that keeps polling is shot anyway). The export may take 15 minutes, the shooting 20 and the upload 15; together they end before the job's own 60. `results-web.json` is rewritten after every size, and a shoot that runs out of time is stopped with a SIGTERM and writes what it has, so the screenshots taken so far are still uploaded and published, the rest marked missing.
3. `android` (when `android` is on): builds the Android image `izi-crawler-screenshots-android:local` (8 minutes at most; the first build on a host takes about 5), checks the fence, fetches Expo Go (12 minutes; the fetcher gives up by itself after 10, with at most two download tries of 5 minutes, and falls back to an older cached client of the SDK), installs the branch's packages with `npm ci` (6 minutes), shoots (30 minutes) and uploads (15 minutes). The shoot runs Metro and three emulators in one container with no network, and deals the passes from one queue: an emulator takes the next pass when it is free. Inside it a pass has 10 minutes, a screen 30 seconds and an emulator's boot 4 minutes. The five limits add up to 71 minutes and the small steps' to 18 more, inside the job's 95. `results-android.json` is rewritten after every pass, and a shoot that runs out of time is stopped with a SIGTERM and writes what it has, so what was shot is still uploaded and published, the rest marked missing.
4. `ios` (when `ios` is on), on the Mac, as `shots-runner`: removes an earlier run's `branch/` and work folder, checks out `main`, ends the processes and simulators a killed run left (`mac/clean-shots.sh`), installs the shooter's own packages from `main`'s lockfile, checks out the branch and gets the plan. It fetches Expo Go (12 minutes), copies the branch's source without `.git` and removes the checkout, installs the branch's packages with `npm ci` (8 minutes) and shoots (35 minutes; `shoot-ios.mjs`: Metro and up to three simulators at a time, 10 minutes per pass, 30 seconds per screen, 3 minutes for a boot, and up to three boots when the simulator does not answer after one). Then it ends what it started, checks that `out/` holds only plain files and folders, uploads (15 minutes) and cleans up, thinning the Expo Go cache. The steps' limits add up to 96 minutes, inside the job's 100. `results-ios.json` is rewritten after every pass, and a shoot that runs out of time is stopped with a SIGTERM and writes what it has, so what was shot is still published. No step of this job gets a secret, so it posts nothing to Discord.
5. `publish`: needs `prepare`, `web` and `android`, **not `ios`**: the Mac may be off. It runs even when a lane failed or was switched off (not after a cancel). When iOS is on, it first looks how the `ios` job stands (`ios-job-state.sh`, waiting up to 2 minutes for the Mac to take it). Then it builds the page from the artifacts there are, publishes it and posts the link to Discord. With no screenshot at all it publishes nothing and fails, unless the Mac is still shooting: then it leaves the page to `publish-ios`. A lane that is switched off is not on the page. A lane that left nothing is on the page marked "Not shot", with a reason (`lane-reasons.sh`): `the lane failed before it shot anything`, `the lane was stopped before it shot anything`, and for iOS also:

   | The `ios` job when `publish` looks | What the iOS cells say | The Discord message ends with |
   |---|---|---|
   | ended | its screenshots, or `the lane failed before it shot anything` | nothing, or `(no iOS: the lane failed)` |
   | still shooting | `still being shot: this page is replaced when it ends` | `(iOS still shooting)` |
   | not taken by the Mac | `the Mac did not take the job: it is off or busy` | `(no iOS: the Mac did not take the job)` |
   | unknown (GitHub gave no usable answer) | `not known: GitHub did not say how the iOS job stands` | `(no iOS yet: GitHub did not say how its job stands)` |

6. `publish-ios`: runs after the `ios` job has ended, when iOS is on and `publish` did not see it ended (not after a cancel). It builds the whole page again, replaces the branch's page and posts `📸 Screenshots of <ref>, with iOS: <link>` (or `(no iOS: the lane failed)`).
7. `end-without-ios`: runs after `publish`, however `publish` ended, when iOS is on. It gives the Mac 2 more minutes to take the `ios` job and, when it did not, **cancels the run** (`end-without-ios.sh`): the run would otherwise wait for the Mac and hold up the next one. Such a run shows as cancelled, and its page and Discord message are already out. It never cancels a run whose `ios` job the Mac has taken. It is the only job whose token may cancel. When it cannot settle this (GitHub does not answer or refuses the cancel, 8 tries, 12 minutes at most) it is red and posts to Discord: if the `ios` job is still queued, cancel the run by hand.

`web` and `android` run one after the other, in either order: there is one runner on the mini PC. `ios` runs beside them. The summary of `publish` (and of `publish-ios`) has the link and, inside a code block, every screen that is missing and why. The plan and the screenshots are also kept as run artifacts for 1 day (`plan`, `shots-web`, `shots-android`, `shots-ios`): they only carry files from job to job, and the page keeps the PNGs. Each lane uploads only its own files (its `results-<platform>.json` and its PNG folder), and the web and Android lanes only after their containers are gone. The iOS lane first ends the processes and simulators it left, but uploads even when that step fails.

### The device file

`screenshots/devices.json` is the list of sizes. Each web entry has `id`, `name`, `platform: "web"`, `kind: "window"`, `width` and `height` (200 to 8000), `scale` (the pixel ratio), `touch` and a `note`; copy an existing one. Each Android entry has `id`, `name`, `platform: "android"`, `kind` (`phone`, `foldable` or `tablet`), `width` and `height` (the pixels of the screen held upright), `density` (dpi), `orientations` (`portrait`, `landscape` or both) and a `note`. It is validated at the start of every run (`lib/devices.mjs`), and an invalid file stops the run before anything is shot. Each iOS entry has `id`, `name`, `platform: "ios"`, `kind`, a `note`, `deviceType` (the simulator's device type id; `xcrun simctl list devicetypes` on the Mac lists them), `scale` (1 to 4, the pixel ratio the page draws the shots at their real size with) and `orientations`; a folding device's entry also has `display` (which of its two displays to shoot) and `hinge` (`closed` or `open`). iOS entries have no pixel sizes: the simulator has them. No two entries may give a pass the same id (a web `id` equal to another entry's `<id>-portrait` or `<id>-landscape`). The list comes from `main`, not from the branch: adding a size is a PR to `main`.

The web has seven sizes, from 360 × 640 to 2560 × 1440. Android has eight devices: four phones (Galaxy Z Flip 7 cover, Galaxy S22, Galaxy Z Flip 7 open, Galaxy S26 Ultra), one foldable (Galaxy Z Fold 8 open) and three tablets (Galaxy Tab A11 8.7", Tab S11 11", Tab S10 Ultra 14.6"), each both ways round: 16 passes. With `skip_phone_landscape` on (the default) the landscape of the phones is dropped, which leaves 12 (on each of Android and iOS). A pass is `<device id>-portrait` or `<device id>-landscape`, and its `width` and `height` are always the upright numbers.

The pixel sizes are from the makers' specification pages; the densities are estimates. When a real device shows another density, change that one number. The emulator is one Android 15 image told to change its size and density, so the status and navigation bars are the emulator's, and camera cut-outs and hinges are not imitated.

iOS has eight entries too: iPhone 13 mini, iPhone 17, iPhone 18 Pro Max, iPhone Duo closed, iPhone Duo open (the foldable), iPad mini (A20 Pro), iPad (A16) and iPad Pro 13-inch (M5), each both ways round: 16 passes, 12 with `skip_phone_landscape`. The two Duo entries are one device type and share one simulator: its closed passes run first, then it is unfolded. So the eight sizes run on seven simulators.

### What the shots show

All three lanes bundle the app with two variables that the workflow's own files set, never the branch: `IZI_SCREENSHOTS=1` and `EXPO_PUBLIC_FIXTURES=1`. The web lane sets them on the export step in `.github/workflows/screenshots.yml`, the Android and iOS lanes in Metro's environment (`lib/metro.mjs`).

- `IZI_SCREENSHOTS=1` unlocks rotation, which the landscape passes need: the app locks to portrait except when `app.config.ts` reads this variable. A branch from before that change has its landscape passes marked `this branch does not unlock rotation` (a portrait pass is shot as normal). The iPhone Duo says `the simulator does not turn this display` instead, for each pass whose shape it cannot get.
- `EXPO_PUBLIC_FIXTURES=1` makes the screens show example data. A branch that does not read it yet is shot as it is.

Android and iOS are Expo Go, not a build of the branch: Metro serves the branch's JavaScript to Expo Go in each emulator or simulator. The emulators have no network and no API runs on the Mac, so Dev → API health shows its error state, as on the web.

On Android:

Expo Go shows its developer-menu sheet over the app when it starts. Before the first start the shooter stores Expo Go's "onboarding done" flag (as root, which it then drops), so the sheet comes only once; after every app start it takes a screenshot every 2 seconds and presses Back for each one that looks like the sheet (white over the bottom fifth of the screen, nothing white over the top fifth), and every shot of a screen gets the same check, with Back and a new shot up to twice. Back is never pressed when no sheet is seen, because on Welcome it would leave the app.

When Expo Go cannot load the app it shows its blue error screen ("Something went wrong"): an app start that ends on it, or that shows no sheet although Expo Go was preset, is started again up to 3 times before the emulator is left out with `Expo Go could not load the app`, and the first emulator opens the app alone before the others (`Metro: first bundle ready after N s`), because three first loads at once caused it. In a pass, a shot of the error screen starts the app again (at most twice per pass) and is never kept, its cell saying `Expo Go shows its error screen`, and a shot that still looks like Welcome after two tries starts the app again once per pass and is then kept as it is.

On iOS:

- The devices are Apple's simulators, so the status bars are the simulator's. An iPhone hides its own in landscape; an iPad draws a small resize handle in a corner.
- Nothing can tap in a simulator from the command line, so Expo Go's developer-menu sheet cannot be closed. It is preset away instead, on every simulator in every run: Expo Go's two "onboarding done" flags are written to its preferences **while the simulator is shut down** (a booted simulator writes its own copy back), and the simulator is booted again. If the sheet comes anyway, the simulator is preset once more; if it comes again, that simulator's remaining cells say `Expo Go's sheet would not go away`. A shot of the sheet is never kept.
- Expo Go's own screens (loading, and its error screen) are white, and the app is dark. They are never kept either. After an app start that stays on one, the app is started again, up to 3 starts, then the simulator's cells say `Expo Go could not load the app`. A simulator call that fails or times out during an app start counts as a failed start too, and the simulator is shut down and booted again before the next one; when the third start ends that way, the cells say `the simulator stopped answering: <reason>`. In a pass the app is started again at most twice; after that a cell says `Expo Go shows its own screen`.
- Only one simulator at a time goes through the preset, the boot after it and its first app start; the others wait for their turn.
- A boot counts only when the system inside the simulator answers a small call within 10 seconds; if it does not, the simulator is shut down and booted again, three boots at most. A shutdown gets 60 seconds, because a simulator that no longer answers takes about 34 to shut down (measured by freezing one in a run). When turning the simulator fails in a pass, it is booted again too, the app is opened and the turn is made once more.
- Landscape is the simulator turned, by a notification sent inside it. The iPhone Duo does not react to that one: the UI test that moves its hinge turns it too (see "The Mac").

Other reasons an iOS cell can carry:

| Reason | Meaning |
|---|---|
| `the simulator stopped answering` | in a pass: two timeouts in a row, or the simulator is no longer booted; the rest of its passes go with it |
| `the simulator stopped answering: <reason>` | at an app start: three starts failed, with the simulator booted again before the second and the third; or it did not answer after three boots in a row; all its remaining passes are lost |
| `the simulator does not turn this display` | iPhone Duo only: neither orientation gave a picture of the pass's shape; on a branch that does not unlock rotation, the branch is the cause |
| `cannot unfold: <reason>` | the hinge test did not build or did not move the hinge, or the display stayed black; only the passes of that hinge state are lost |
| `the display is black` | the display being shot shows nothing |
| `this branch does not unlock rotation` | as on Android; never said for the iPhone Duo |
| `the pass timed out after 600 s`, `timed out after 30 s` | the limit of a pass or of a screen |
| `Metro did not start` | every iOS cell; the step's log has the reason (for example `port 8081 is in use`) |
| `cannot create the simulator: <reason>`, `the simulator did not boot in 180 s` | all passes of that device type |
| `not reached: the lane stopped first` | the shoot was stopped before it got there |

### The page and where it lives

Under `$IZI_ROOT/www/screenshots/` (served by Caddy as `/screenshots/`):

- `<name>`: a link to the branch's newest page folder, swapped in one step, so a reader never sees half a page. `<name>` is the ref in lower case, with each run of characters outside `a-z 0-9 . _ -` turned into one `-`, leading and trailing `-` and `.` trimmed, then cut to 80 characters (`feature/add-chat` is `feature-add-chat`). If another ref already has that name, the name gets a hash of the ref added.
- `.runs/<name>-<timestamp>/`: the page folders, never linked to directly. Each holds `run.json`, the full PNGs in `shots/` and a preview of each in `previews/`.
- `index.json` and `index.html`: the list of branches and the page that shows it.

A branch's new run replaces its old page. Retention runs at every publish and in the weekly cleanup (below): an entry older than 30 days goes, then only the 20 newest stay, and a page folder no entry names is deleted. A publish that finds the list missing or not valid starts over with the new entry and cleans nothing that run; the cleanup then changes nothing.

The page shows each screen as a row of the window sizes. The previews are WebP, at most 640 px wide, with the full PNG behind each. Filters pick the devices and the screen groups, and a search box matches title or route. A Small, Medium or Large control sets the size of the previews. File names repeat from run to run, so Caddy sends `/screenshots/*` with `Cache-Control: no-cache`, and the page adds the run's start time to every image address (`?v=`) and fetches `run.json` uncached. The page and the list are public: no login, with `noindex`. They show the app's sample or example content and the ref name, the commit and the run's link. Dev → API health shows its error state in every run: the app never reaches an API. Expect that difference between any two runs.

### The fence

This and "Branch code and its containers" are about the mini PC; the Mac has no fence and no containers (see "The Mac").

The web export and the Android install run the branch's `npm ci` (with its install scripts) and so have to reach the internet, and the Expo Go fetch reaches Expo and GitHub. These three steps run on a Docker network, `izi-screenshots` (a bridge named `izi-shots0`, IPv6 off), that is fenced off from the host and the LAN. Every other container has no network at all, the emulators' too. `host/izi-screenshots-net` creates the network and the rules; its unit runs it at boot, on every install and whenever Docker restarts. All rules match packets coming in from `izi-shots0` and drop them:

- `DOCKER-USER`: the destinations `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` and `100.64.0.0/10` (the LAN, the NAS, Docker's other networks, other containers' published ports), then each entry of the extra file (below).
- `INPUT`: everything addressed to the host itself, on every address it has.
- `ip6tables` raw `PREROUTING`: all IPv6.

The rules sit at the top of their chains. If something puts a rule ahead of them (`ufw` does so when it reloads), running the script again moves them back, and the fence is never open during the move. They are not removed when the service stops, and they are not kept across a reboot (the unit puts them back). DNS keeps working: Docker's resolver answers inside the container and asks the host's resolvers from the host.

The extra file is `/etc/izi-crawler/screenshots-fence-extra`, optional and never committed. It lists more addresses to fence off, one IPv4 address or CIDR in network form per line (`#` comments and blank lines are fine). It is for the host's own public address: the router forwards ports 80 and 443 back to the mini PC, so from inside the network the public address leads straight to the host, and the five ranges do not cover it. Whoever installs the host creates it, as root:

```sh
sudo install -d -o root -g root -m 755 /etc/izi-crawler
echo '<PUBLIC_IP>' | sudo install -o root -g root -m 644 /dev/stdin /etc/izi-crawler/screenshots-fence-extra
sudo systemctl restart izi-screenshots-net
```

The file and its folder must be owned by root and not writable by group or others, and the file must be a regular file, not a link. It is the source of truth: take a line out and the next run of the script removes its rule. A bad file (wrong owner or mode, a line that is not an address) leaves the extra rules as they were, the fixed rules and the network still go in, and the script fails naming the problem. Until the file exists the fence has no rule for the public address.

`screenshots/check-fence.sh` proves the fence from a throwaway container on the network, by behaviour, and reads no rules (the runner cannot: reading them needs root). It exits 0 when all of these hold and otherwise prints one line per failed check, starting with its number:

1. The network exists as a bridge named `izi-shots0` with IPv6 off.
2. The internet works: `registry.npmjs.org` resolves and answers.
3. The host is closed: TCP 22, 80 and 443 on the network's gateway and on each of the host's IPv4 addresses get no answer in 3 seconds.
4. The LAN is closed: TCP 53, 80 and 443 on the host's default gateway, and TCP 22, 80 and 443 on each single address in the extra file, get no answer in 3 seconds. Wider ranges in that file are not probed. This traffic is forwarded, so it also proves that nothing in `FORWARD` accepts it ahead of `DOCKER-USER`.
5. ICMP is closed: pings to every address of checks 3 and 4 get no reply in 2 seconds. The probe's ping to its own address must get one, or the check fails as not checked.
6. UDP to the host is closed: datagrams to every address of check 3 never arrive. For this the check starts a listener on the host for a few seconds: a container of the same image on the host's network, with no capabilities, on a free port. The listener must get a datagram it sends itself over loopback, and the probe one it sends itself, or the check fails as not checked.
7. No IPv6: the probe has no global IPv6 address and no default IPv6 route, a connection to a global IPv6 address gets no answer, and no other node on the link answers a ping to all nodes (`ff02::1`). That last probe runs only when the probe has a link-local address, and its ping to that address must get a reply first, or the check fails as not checked.

The image has `ping` for check 5, without its file capability: it runs with no capabilities at all, on the ICMP sockets Docker allows every user in a container. The whole check takes about 4 seconds (measured on Docker Desktop, on a network with and without IPv6).

A refusal counts as an answer: it means the packet got through. The output names the checks and the probed addresses by label (`network-gateway`, `host-address-1`), never by address. The workflow runs it in `prepare` and again in `web` and in `android`, right before the export, or before the fetch and the install, and stops when it fails. The workflow runs it from its own checkout of `main`. Every staging deploy also copies `screenshots/` (without `test/` and `node_modules/`) to `/srv/izi-crawler/deploy/screenshots/`, so to run it by hand on the mini PC: `sudo -u gha-runner /srv/izi-crawler/deploy/screenshots/check-fence.sh` (the image must exist: any Screenshots run builds it). `host/install.sh` installs the script and the unit and starts it (see Host files).

### Branch code and its containers

`screenshots/run-in-container.sh <net|nonet|fetch|emulator> <name> <branch-dir|-> <work-dir|-> -- <command>` is the only place that starts a container with branch code, and on the mini PC the only thing that runs branch code (`check-fence.sh` starts its own probe containers, which get no branch code). A container gets the branch checkout at `/branch`, always read-only, and a work folder at `/work` (or, with `-`, only the container's own `/work`, gone with it); the mode adds what is listed below, and nothing else is mounted, so never `/srv/izi-crawler`, the Docker socket or a secret. The images are never pulled (`--pull never`): they are built on the host. A container runs as the unprivileged user `shooter`, with all capabilities dropped and `no-new-privileges`, and is removed when the step ends or is cancelled (stopped with a SIGTERM first, with 5 seconds to finish). Every step that runs a container goes through `screenshots/no-commands.sh`, which switches GitHub's workflow commands off for the container's output, so a line branch code prints (`::error::`, `::add-mask::`) stays a line in the log. What branch code writes is data: the page builder reads it in a container without a network.

The four modes:

| Mode | Image | Network | Adds | Limits |
|---|---|---|---|---|
| `net` | screenshots | `izi-screenshots` | the npm cache, writable | 8 GB, 6 CPUs, 4096 processes |
| `nonet` | screenshots | none | nothing | 8 GB, 6 CPUs, 4096 processes |
| `fetch` | screenshots | `izi-screenshots` | the Expo Go cache, writable; runs only `node /tools/fetch-expo-go.mjs`, main's fetcher, the only thing that may write that cache | 8 GB, 6 CPUs, 4096 processes |
| `emulator` | Android (`izi-crawler-screenshots-android:local`) | none | `/dev/kvm` (`--device` and `--group-add` with its group), the Expo Go cache read-only | 20 GB, up to 12 CPUs (fewer on a host with fewer cores), 8192 processes, 2 GB of shared memory |

`emulator` fails at once, before anything starts, with `/dev/kvm is missing` when the host has no KVM. The container gets KVM through `--device` and `--group-add`, so the Android lane needs no change on the host and `host/install.sh` does not need to run again for it. Only the export and the install get the npm cache; only `fetch` can write the Expo Go cache.

Branch code never writes the checkout. `branch/` holds the checkout's `.git`, and git runs on the host there (the checkout's post step, the next run's checkout): a hook or a config line such as `core.fsmonitor` written into it would run as the runner, which can reach the Docker socket. So the export copies the source without `.git` into its own work folder and runs `npm ci` and `expo export` there. The folders, per job (`<temp>` is the runner's temp folder):

| Step | Container | `/branch` (read-only) | `/work` (writable) |
|---|---|---|---|
| Read the Dev list | `nonet`, branch code | the checkout | none (the container's own); only its output is kept, as `<temp>/screenshots-prepare/plan/screens.json` |
| Build the plan | `nonet` | none | `<temp>/screenshots-prepare/plan` |
| Export | `net`, branch code | the checkout | `<temp>/screenshots-web/export` (`src/`, the copy without `.git`; `site/`, the export) |
| Shoot | `nonet`, the exported site in Chromium | `<temp>/screenshots-web/export` (the site is `/branch/site`) | `<temp>/screenshots-web/shoot` (the plan from the artifact, `out/`) |
| Fetch Expo Go | `fetch`, main's tool only | the checkout (only `apps/mobile/package.json` is read, as text) | `<temp>/screenshots-android/plan` (gets `expo-go.json` beside `plan.json`); the Expo Go cache, writable |
| Install the app | `net`, branch code | the checkout | `<temp>/screenshots-android/app` (`src/`, the copy without `.git`, then its `node_modules`) |
| Shoot Android | `emulator`, branch code, no network | `<temp>/screenshots-android/plan` (`plan.json`, `expo-go.json`) | `<temp>/screenshots-android/app` (Metro runs in `src/`; the shooter writes `out/`); the Expo Go cache, read-only |
| Build the page | `nonet` | none | `<temp>/screenshots-publish` (`plan/`, `in/` from the artifacts, `page/`) |

On the web, branch code never gets the shooter's folder, so the uploaded `out/` and the plan come only from `main`'s tools. Android differs: Metro (branch code) and the shooter share one container and one user, so branch code can write `out/`. That is accepted, because `out/` is data: the step refuses to upload anything in it but plain files and folders (`upload-artifact` follows links), moves only `results-android.json` and `android/` to the folder it uploads, and `build-page.mjs` reads it as untrusted. The host writes only into `plan/`, which branch code never gets writable. The plan and the screenshots are downloaded into separate folders, so an artifact cannot replace the plan, and the lanes' artifacts hold different file names, so one lane cannot replace another's files.

The Dev list is read by importing the branch's `src/dev/screen-list.ts` in Node with a small loader (`lib/ts-loader.mjs`) that resolves the app's `@/` imports. The image has no `node_modules` of the app, so the loader replaces `react` with an empty stand-in. Any other package the Dev list imports, directly or through the files it imports, stops the run with `cannot read the dev list`. Either keep the Dev list free of packages, or add the package's stand-in to `STUBS` in `lib/ts-loader.mjs` on `main`.

### The Expo Go cache

The Android and iOS lanes load the branch's app with Expo Go, and the client has to match the branch's Expo SDK. The Android lane's cache, on the mini PC: `screenshots/fetch-expo-go.mjs` (main's tool, run by `run-in-container.sh fetch`) reads the SDK from the branch's `apps/mobile/package.json` as text, asks Expo's versions list for that SDK's Android client, and downloads it into `$IZI_ROOT/screenshots/cache/expo-go` as `Expo-Go-<version>.apk` (about 220 MB). The download address is the one the list gives, accepted only on GitHub; the file is checked (size, zip header) and renamed into place only when whole. A client already in the cache is not downloaded again. It writes `expo-go.json` (the SDK, the version and the file name) beside `plan.json`, and the emulator container installs that file. When Expo cannot be reached, the newest cached client of that SDK is used, with a warning in the log; with none cached the step fails.

Only the fetch container writes the cache. The emulator container, which runs branch code, gets it read-only, and a container with branch code never gets it writable. It is safe to delete: the next Android run downloads again. The weekly clean-up keeps the two clients used last (below).

The iOS lane runs the same fetcher on the Mac, outside a container (`--platform ios`). Its cache is `~shots-runner/izi-shots/expo-go`, and a client is an unpacked app folder, `Exponent-<version>.app`, from Expo's iOS archive (checked for size and a gzip header, for the app's files and for links that leave the folder, and renamed into place only when whole). Branch code runs as the user that owns this cache, so nothing keeps it from changing a client: delete the folder if a branch is suspected of tampering. Each run's last step keeps only the newest client.

### What a run leaves on the host

- `$IZI_ROOT/screenshots/cache/npm`: the npm cache of the web export and the Android install, safe to delete (the next install is slower). Branch code writes it (`npm ci` runs with it), so the host never runs anything from it and only the containers that run `npm ci` mount it; delete it if a branch is suspected of tampering. Before each install the owner gets rwx back on it (as `clean-work.sh` does), so folders an install left as 000 cannot break the next one.
- `$IZI_ROOT/screenshots/cache/expo-go`: one APK per Expo Go client version (about 220 MB each), see "The Expo Go cache" above. Safe to delete (the next Android run downloads it again).
- The image `izi-crawler-screenshots:local`, rebuilt by every run (Docker's layer cache makes it quick; `docker image prune -f` runs after), and its base, `mcr.microsoft.com/playwright:<tag>`.
- The image `izi-crawler-screenshots-android:local`, built on the host from `main`'s `Dockerfile.android` by every Android run, never pushed or pulled. It is the screenshots image plus the Android SDK's emulator and platform tools and one system image (`system-images;android-35;google_apis;x86_64`), pinned in the Dockerfile; the first build on the mini PC took 4 min 13 s. Its SDK stage uses `ubuntu:24.04` as its base: the clean-up leaves that image alone, because the host's other workloads may use it.
- The pages under `www/screenshots/`, as above.

The emulators, their AVDs and Metro live inside the shoot container and go with it.

"Screenshots cleanup" (`.github/workflows/screenshots-cleanup.yml`) trims what a run leaves every Monday at 04:30 UTC, and on demand from Actions. It runs `screenshots/clean-host.sh` from `main` in the same concurrency group as Screenshots, so never beside a run (but like any run in that group, it can cancel a Screenshots run that was waiting, or be cancelled by one). It posts `Screenshots cleanup failed: <run url>` to Discord when a part fails, and the log has one `error:` line per failed part. The parts run one after the other, each even when one before failed:

1. The pages: the retention above (`publish-page.sh --prune`).
2. The npm cache: every link in it goes (the link, never what it points at: npm keeps none there), then files neither read nor changed for 30 days, then empty folders; if it is still over 2 GiB, all of it goes. It gets the owner's rwx back first, and is left alone when the path is a link. The age comes from access times, so on a `noatime` mount a file used every week still goes after 30 days and is downloaded again.
3. The Expo Go cache: of the files named `Expo-Go-<version>.apk` in its folder, the two used last stay (a fetch sets a client's modification time whenever it uses it) and the rest go; a `.part` file (a download) older than an hour goes; a link named like a client goes, never followed. Nothing below the folder's own entries is looked at, and anything else stays. It is left alone when the path is a link.
4. The images: every tag of `izi-crawler-screenshots` and of `izi-crawler-screenshots-android` but `local`, and every `mcr.microsoft.com/playwright` image but the base `screenshots/Dockerfile` names. Nothing else: the host runs other Docker workloads, so there is no `docker image prune -a` or `docker system prune`. An image a container uses, running or stopped, is kept and named in the log, and nothing is forced.

Each job on the mini PC that has a work folder removes it, the branch checkout and any container labelled `izi-screenshots`, also after a failure or a cancel, with `screenshots/clean-work.sh`: it first gives the owner back the permissions on every folder in the tree, so folders a container left as 000 or 555 cannot block it (links are removed, never followed). Each job also starts by removing a leftover `branch/` and its work folder (before any checkout, so with the same steps inline) and stops if it cannot. Before a lane uploads, `screenshots/remove-containers.sh` removes its containers and waits up to 30 seconds for one the daemon is still removing (after a timeout or a cancel); it fails the step only if one is still there then.

### The Mac

The iOS lane runs on the borrowed Mac (see "iOS builds") as a standard user of its own, `shots-runner`, with its own runner, `mac-shots` (label `mac-shots`, LaunchDaemon `com.github.actions-runner.izi-crawler-shots`). Nobody needs to be logged in as that user. "Build iOS" keeps its own user, `gha-runner`, and its own runner.

**There is no fence.** The Mac has no Docker: branch code (`npm ci` with its install scripts, Metro and the app's config that Metro reads, the app in the simulators) runs directly as `shots-runner`, with the internet and the LAN the Mac is on. What the user separation gives: a standard user that cannot open `gha-runner`'s home. What it does not give: the same user owns the job's workspace (`main`'s checkout included), the lane's caches, its npm cache, its simulators and its runner's folder, so none of that is safe from branch code, also in later runs. That is accepted because only a branch or tag of this repo can be shot, and because there is nothing there to take: no step of the `ios` job gets a secret, its token is read-only, and what it uploads is treated as data by the page builder, which runs on the mini PC without a network.

**Before signing credentials go onto the Mac:** they belong to `gha-runner`, never to `shots-runner`, and `shots-runner` must stay a standard user with no sudo rights.

**Set up** (once, after the "iOS builds" steps 1, 3 and 4: the Mac must not sleep, and Xcode with its iOS 27.3 simulator runtime must be installed):

1. Copy all of `mac/` to a folder both users can read (such as `/tmp/mac`).
2. There, as the admin user: `bash setup-shots-user.sh`. It creates `shots-runner` if it is missing (macOS asks for the new password), closes the homes of `gha-runner` and `shots-runner` to other users (`chmod 700`), and runs itself as `shots-runner`, which installs the pinned Node in `~shots-runner/tools/`, writes `tools/env.sh` and creates the lane's folders. Run it this way, not only through `sudo -u shots-runner`: only the admin's run does the `chmod`. Safe to run again. To change that user's password later: `sudo dscl . -passwd /Users/shots-runner` (`sysadminctl -resetPasswordFor` does not work for it).
3. `bash install-runner.sh shots-runner`. It asks for a registration token, as in "iOS builds" step 6. `config.sh` also asks for the runner group: press Enter for the default. Instead of typing the token you can put it in a file and name that in `RUNNER_TOKEN_FILE` (the script deletes the file); the runner group is still asked for. The token is then visible in the process list while the runner registers, so the script refuses the file while a job of `shots-runner` runs, and no Screenshots run may be started meanwhile. It also refuses when either runner user can open the other's home.
4. Check it: `sudo launchctl print system/com.github.actions-runner.izi-crawler-shots | grep state`.

**On the Mac, under `~shots-runner`:** `tools/` (Node), `actions-runner/` (the runner; a job's folders are under `_work/`), `izi-shots/expo-go/` (see "The Expo Go cache") and `izi-shots/hinge/` (the built hinge test, one folder per version of its sources and of Xcode). Its simulators are named `izi-shots-<device type>`, one per device type (seven). They are made on first use, shut down after each use and kept between runs; the lane creates no other simulator. Its clean-up shuts down every simulator of `shots-runner`, and no other user's. The weekly "Screenshots cleanup" does not touch the Mac.

**The hinge.** `simctl` cannot move the folding phone's hinge, and the notification that turns the other simulators does nothing on it. A UI test can do both. `mac/hinge/` is a small Xcode project that the lane builds once, keeps in `izi-shots/hinge/` and runs with the wanted angle, orientation or both. The lane sets the hinge at the start of every stage (the closed passes, then the open ones), because a simulator keeps it across a shutdown. A display that is not in use gives an all-black picture, which is how the lane tells whether the hinge moved. For the orientation it goes by the picture: a portrait pass needs one taller than wide, a landscape pass one wider than tall, and the lane tries the other orientation when the shape is wrong (on the open display the names are the other way round).

**Upgrades.** An Expo SDK upgrade needs nothing on the Mac: the next run fetches and installs the new client. After an Xcode upgrade: change the runtime in `screenshots/lib/simulator.mjs` (`RUNTIME`) and `mac/setup-shots-user.sh` (`IOS_RUNTIME`), delete the `izi-shots-*` simulators (the lane would reuse them on their old runtime; list them with `sudo -u shots-runner -H xcrun simctl list devices`, then `... simctl delete <udid>`), and check rotation, the hinge and the turning of the iPhone Duo in a run: rotation uses an undocumented notification, the hinge a new testing interface, and the Duo is turned by the same UI test. The hinge test is built again by itself, because its folder is named after its sources and what `xcodebuild -version` prints; the old build stays in `izi-shots/hinge/` until you delete it.

**Removing it from the Mac:** in the repo settings, remove the `mac-shots` runner. Then, as the admin user (the user's simulators and caches go with its home):

```
sudo launchctl bootout system/com.github.actions-runner.izi-crawler-shots
sudo rm /Library/LaunchDaemons/com.github.actions-runner.izi-crawler-shots.plist
sudo sysadminctl -deleteUser shots-runner
```

### When a run fails

A failed `prepare`, `web`, `android`, `publish`, `publish-ios` or `end-without-ios` job posts `Screenshots of <ref> failed: <run url>` to Discord (`end-without-ios` adds that the run may have to be cancelled). The `ios` job posts nothing: the page and the message of `publish` or `publish-ios` say what became of iOS.

- **The ref is not found:** `prepare` fails at "Resolve the ref" with `'<ref>' is not a branch or tag of this repo` (or `is not a valid branch or tag name`). Push the branch, check the spelling. A commit id is not accepted.
- **The fence check fails:** `prepare`, `web` or `android` fails at "Check the fence", with an annotation saying to run the installer and, in the log, one line per failed check (see the list above). Nothing from the branch has run yet. Run `sudo /srv/izi-crawler/deploy/host/install.sh` after a staging deploy that has the current `host/`. If it still fails, the line says what: a missing or wrong network (1), no internet (2), a path to the host (3) or the LAN (4) that is open, or one for pings (5), UDP to the host (6) or IPv6 (7). A line with `not checked` means the probe could not tell: look at its reason.
- **The Dev list cannot be read:** `prepare` fails at "Read the dev list" with `error: cannot read the dev list (<file>): <reason>`. Look at the reason: a missing file, a syntax error, or an import the loader cannot resolve (see above).
- **No screen matches `only`:** `prepare` fails at "Build the plan" with `error: no screen matches '<text>'`. Use text from a title or a route.
- **The export fails:** `web` fails at "Export the web app" (`npm ci` or `expo export` failed on the branch; the log shows why). The other lanes are still published, with the web on the page as "Not shot: the lane failed before it shot anything". When no other lane has a screenshot either, and the Mac is not still shooting, `publish` fails with `no screenshot exists at all`; nothing is published and the branch's earlier page stays as it was. Fix the branch, or run the same export locally.
- **The web lane shoots nothing:** the export worked but every screen failed. `publish` does the same as above, with each screen's own reason in the web cells. Open the `shots-web` artifact and the "Shoot the web" log.
- **The shoot runs out of time:** "Shoot the web" fails after 20 minutes (an app that is very slow, or many screens that hang for 60 seconds each). The sizes finished by then, and the screens of the current one, are uploaded and published; the page and the run's summary mark the rest missing ("not reached: the lane stopped first"). Shoot fewer screens with `only`, or fix what makes the screens slow.
- **The Mac is off or busy:** web and Android are published, the iOS cells say `the Mac did not take the job: it is off or busy`, and the run shows as cancelled. With only iOS on, nothing is published: `publish` fails and the Discord message says the Mac did not take the job. Start a new run when the Mac is up.
- **`end-without-ios` is red:** look at the `ios` job. If it is still queued, cancel the run by hand (Actions, the run, "Cancel workflow", or `gh run cancel <run id>`), or the next run has to wait.
- **The iOS lane fails:** the log is the `ios` job's, mostly "Shoot iOS" (`[HH:MM:SS +mm:ss] ios: ...` lines; Metro's last lines follow when Metro did not start or Expo Go could not load the app). The reasons in the cells are listed under "What the shots show". If the runner itself does not take jobs, its log is under `~shots-runner/actions-runner/_diag/`. "Install the app" failing means `npm ci` failed on the branch.
- **`Expo Go could not load the app`:** the app did not come up in 3 starts: Expo Go stayed on its own screen, or the display was black. Look at Metro's lines in the log: a bundle that does not build is the branch's fault.
- **`Expo Go's sheet would not go away`:** the preset did not hold, twice. After a new Expo Go client, its "onboarding done" flags may have changed (`lib/simulator.mjs`).
- **`cannot unfold: ...`:** the rest of the cell says which step failed. Delete `~shots-runner/izi-shots/hinge/` to have the test built again. After an Xcode upgrade, see "The Mac".
- **`the simulator stopped answering`**, with or without a reason after it: start another run. If it repeats on one device type, delete that `izi-shots-*` simulator.
- **"Shoot iOS" runs out of time:** it fails after 35 minutes (a full default run takes about 18); what was shot is published, the rest marked missing. Use `only`, or leave the phones' landscape out.
- **Something is left running on the Mac:** every `ios` job cleans up at its start and at its end. To do it by hand, only while no `ios` job runs, from the copy of `mac/`, as the admin user:

  ```
  sudo -u shots-runner -H env RUNNER_TEMP=/Users/shots-runner/actions-runner/_work/_temp \
    bash clean-shots.sh --expo-go /Users/shots-runner/izi-shots/expo-go \
    /Users/shots-runner/actions-runner/_work/_temp/screenshots-ios
  ```

  It ends that user's leftover processes, shuts its simulators down, removes the work folder and keeps the newest Expo Go.
- **Some screens are missing:** the run is green and the page is published. The empty cells say why (`timed out after 60 s` on the web, `timed out after 30 s` on Android, for example) and the run summary lists them.
- **No KVM:** "Shoot Android" fails at once with `/dev/kvm is missing`. The host lost KVM (a BIOS setting, the kernel module).
- **Expo has no client for the branch's SDK, or cannot be reached and nothing is cached:** "Fetch Expo Go" fails with the message (`Expo has no Android client for SDK <n>`, or `cannot reach Expo for the versions list and no Expo Go for SDK <n> is cached`). The web lane is still published; Android is on the page as "Not shot: the lane failed before it shot anything".
- **`npm ci` fails on the branch:** "Install the app" fails, and Android is marked the same way. The log shows why; fix the branch, or run the same install locally.
- **Metro does not start, or no emulator boots:** "Shoot Android" fails, and every Android cell says `Metro did not start` or `no emulator started`. The step's log has the last lines of Metro's or the emulator's log. When an emulator is left out with `Expo Go could not load the app`, the log has the last lines of both.
- **One emulator dies:** the run is green or partly missing. The pass it held says `the emulator stopped answering`, and the other emulators finish the queue.
- **Landscape cells say `this branch does not unlock rotation`:** the branch is older than the `app.config.ts` change that reads `IZI_SCREENSHOTS`. Merge `main` into it. On such a branch the iPhone Duo's cells say `the simulator does not turn this display`.
- **A log line says `still looks like a sheet; kept`:** a shot still looked like Expo Go's sheet after two Back presses, and it was kept as it was. Look at that cell: it shows the sheet, or a screen of the app with a white bottom and a dark top, which the check takes for a sheet. A line `the sheet is still up after 5 Back presses` after an app start means the same for the start.
- **"Shoot Android" runs out of time:** it fails after 30 minutes. What was shot is uploaded and published, the rest marked missing, as on the web. Use `only`, or leave out the phones' landscape (`skip_phone_landscape`, on by default).

### Tests

`npm ci` in `screenshots/` (it is not a workspace: it has its own `package.json` and lockfile, and the image installs from them), then `npm run test:screenshots` at the repo root runs the Node tests (the ones that need Chromium or the app's folder skip with a message when they cannot run). They are in two sets: `test:screenshots:quick` (`screenshots/test/*.test.mjs`) and `test:screenshots:slow` (`screenshots/test/*.slowtest.mjs`: the two shooters' tests, about ten minutes on a CI runner, because every case starts hundreds of processes). `screenshots/test/test-resolve-ref.sh`, `test-run-in-container.sh`, `test-publish-page.sh`, `test-clean-work.sh`, `test-remove-containers.sh`, `test-clean-host.sh` and `test-check-fence.sh` (its bash side: the listener's lines, the not-checked paths, the merging) are plain bash, with a stub in place of Docker (`test-publish-page.sh`, `test-clean-work.sh` and `test-clean-host.sh` need Linux for their link and file-mode cases), and `host/test/test-izi-screenshots-net.sh` tests the network script with stubs for `docker` and `iptables`; CI runs them all in the `deploy-scripts` job, and the Node tests in `check`: the quick set on every pull request, the slow set only when the screenshot tooling changed (`scripts/ci-changes.sh`). `host/test/rehearse-fence.sh` runs the real thing on CI's Ubuntu runner (real Docker, iptables and ufw, a stand-in LAN machine, the extra file) and checks that `check-fence.sh` passes and then fails naming the right checks once a rule is gone (TCP, ICMP, UDP and IPv6), when an `ACCEPT` is put ahead of `DOCKER-USER` in `FORWARD`, and on a network with IPv6. CI sets `IZI_REHEARSAL_REQUIRED=1`, which makes a runner that cannot rehearse fail the step instead of skipping. Never run the rehearsal on the mini PC: it deletes fence rules, restarts Docker and resets `ufw`. A script that is run by path needs the executable bit in git: on Windows use `git update-index --chmod=+x <file>` when you add one.

The Android lane adds Node tests (`proc.test.mjs`, `emulator.test.mjs`, `expo-go.test.mjs`, `lane.test.mjs`, `routes.test.mjs`, `png.test.mjs`, `shoot-android.slowtest.mjs`) and the bash test `test-no-commands.sh`; `test-run-in-container.sh` and `test-clean-host.sh` cover the new modes and the new clean-up part. Those that start processes (`proc.test.mjs`, `shoot-android.slowtest.mjs`) skip on Windows, which has no process groups or shebang files; run them on Linux or macOS. `shoot-android.mjs` is tested against fake executables in `test/fixtures/fake-android/` (`adb`, `emulator`, `avdmanager`, `npx`), so no emulator is needed. A real emulator runs only in CI: the `android` job of "Screenshots image" (`.github/workflows/screenshots-image.yml`) builds the Android image on GitHub's runner, checks its tools, runs `emulator -accel-check` through `run-in-container.sh emulator` (a real KVM check), and then `test/smoke-emulator.mjs` boots a real emulator in that container and checks that one screenshot has the size it set.

The iOS lane adds Node tests (`simulator.test.mjs`, `hinge.test.mjs`, `shoot-ios.slowtest.mjs`, `metro.test.mjs`, `options.test.mjs`, and more cases in `expo-go.test.mjs`, `png.test.mjs` and `devices.test.mjs`). Those that start processes (`simulator`, `hinge`, `shoot-ios`) skip on Windows. They run against fakes in `test/fixtures/fake-ios/` (`xcrun`, `xcodebuild`, `plutil`, `npx`), so no Mac is needed, and the checks for the sheet and Expo Go's screens run on real simulator shots in `test/fixtures/ios-shots/`. No CI job runs a simulator. The bash tests `test-ios-job-state.sh`, `test-end-without-ios.sh` and `test-lane-reasons.sh`, and in `mac/test/` `test-install-runner.sh` and `test-clean-shots.sh`, run in the `deploy-scripts` job.

All three shooters log their progress to the step's log as `[HH:MM:SS +mm:ss] android: <text>` (or `web:` or `ios:`; the clock in UTC, then the time since the shooter started): the plan, Metro, each emulator (booted, Expo Go installed and preset, sheets closed), each pass as it starts and ends (`s22-portrait on emulator-5554: done, 42 of 42 in 2:10 (5 of 12 passes, 210 of 504 shots)`), and each missing screen with its reason as it happens.

Android timings on the mini PC, from the first real run (21 Dec 2026, 42 screens, 12 passes, three emulators): the whole run took 20 minutes. Building the Android image the first time took 4 min 13 s, fetching Expo Go 16 s, the install 11 s, the Android shoot 9 min 42 s, the web lane 4 minutes and the publish 30 s. With three emulators running, 13 GB of the host's 30 GB of memory were still available.

iOS timings on the Mac, from a full default run of the shooter started by hand (22 Dec 2026, 42 screens, 12 passes, three simulators that were already made): 18 min 24 s, 504 of 504 screenshots. As a job on GitHub the lane took 19 to 20 minutes from start to end, and about 22 with an iOS build running on the Mac at the same time; a full run of all three platforms took 20 to 22 minutes. A pass takes about 2.5 minutes on a phone and a little over 3 on an iPad.

## Host files (`host/`)

Installed and updated by `host/install.sh`. After a staging deploy (whose host step copies `deploy/host/`, `deploy/scripts/`, `deploy/builder/` and `deploy/screenshots/`, without their `test/` directories, to `/srv/izi-crawler/deploy/`), run:

```sh
sudo /srv/izi-crawler/deploy/host/install.sh
```

It refuses unless root, validates the sudoers file with `visudo -cf` before copying anything, and checks that the `gha-runner` user exists. It then installs, root-owned: the entry points (`izi-caddy-apply`, `izi-backup`, `izi-backup-predeploy`, `izi-restore-test`, `izi-restore`, `izi-screenshots-net`; 755) to `/usr/local/sbin/`; `backup-lib.sh` and `lib.sh` (644), `notify-discord.sh` and `healthcheck.sh` (755, both are run by path) to `/usr/local/lib/izi-crawler/`; the sudoers rule to `/etc/sudoers.d/izi-crawler` (440); the seven units in `host/systemd/` (644) to `/etc/systemd/system/`; and creates `/srv/izi-crawler/ops/state` (`gha-runner`, 750). Then it runs `systemctl daemon-reload` and `systemctl enable --now` for the three timers, then `systemctl enable` and `systemctl restart` for `izi-screenshots-net.service`, so a changed network script or fence rule applies at once (restarting it never restarts Docker; see "Screenshots"). The extra fence file `/etc/izi-crawler/screenshots-fence-extra` is not installed: it holds a host-specific address and is created by hand. Running it again is safe. `DESTDIR` prefixes every target path and skips `systemctl`; it exists for the tests only.

Health check and the web: `healthcheck.sh` checks each environment's API at `/health` (ports 3100, 3200) and each web at `/version.json` (ports 8100, 8200), and alerts Discord after 5 failed checks in a row, as `<env> web is down` and `<env> web is back up` for the web. An environment's web is checked only when its `deployed.env` has a `WEB_IMAGE_TAG=` line, so an environment without a web is skipped without an alert. `healthcheck.sh` runs from `/usr/local/lib/izi-crawler/`, so the web alerts start only after `sudo /srv/izi-crawler/deploy/host/install.sh` has been run once after the first staging deploy from the version that has the web; until then the web runs unmonitored and nothing errors. Beta gets its web with the next release tag deployed to it: until then its `deployed.env` has no web line, the status page shows no web line for it and the health check skips it.

Timers: `izi-backup.timer` (daily 03:00 Europe/Ljubljana), `izi-restore-test.timer` (day 1 of each month, 04:30 Europe/Ljubljana), `izi-healthcheck.timer` (every minute, as `gha-runner`, sandboxed with `ProtectSystem=strict`, writes only `ops/state`). The backup and restore-test services run as root with a 2 hour limit at low CPU and IO priority.

```sh
systemctl list-timers 'izi-*'
journalctl -u izi-backup          # also izi-restore-test, izi-healthcheck
```

`host/test/test-healthcheck.sh` tests the health check (CI runs it in the `deploy-scripts` job), including the web alerts. `host/test/test-install.sh` runs the installer with `DESTDIR` in an `ubuntu:24.04` container (modes and owners, a broken sudoers file installs nothing, a second run is identical, non-root is refused) and runs `systemd-analyze verify` on the seven units. CI runs it in the `deploy-scripts` job.

- `izi-caddy-apply` (no arguments, root only, must be started through sudo by an unprivileged user): reads `/srv/izi-crawler/deploy/caddy/izi-crawler.caddy` with the caller's privileges (`setpriv`, so a symlink to a root-only file fails) into a root-owned temp file, backs up `/etc/caddy/izi-crawler.caddy` to `.bak`, installs the temp file (mode 644), validates `/etc/caddy/Caddyfile` and reloads Caddy. If the install, validation or reload fails it restores the old file (or removes the new one on a first run) and exits 1. It installs whatever Caddy config the runner user provides: that is trusted config, not a sandbox. It has no test hooks; `host/test/test-izi-caddy-apply.sh` runs a `sed`-substituted copy in an `ubuntu:24.04` container with a stub `systemctl` and the real `caddy` binary (CI runs it in the `deploy-scripts` job). It uses `PATH=/usr/sbin:/usr/bin:/sbin:/bin`; check that `command -v caddy` resolves there on the host.
- `sudoers-izi-crawler`: lets the runner user run `izi-caddy-apply` and `izi-backup-predeploy` as root, nothing else (mode 0440). Add a rule only for a root-owned script that takes no configuration from its caller.
- The host's main Caddyfile must contain `import /etc/caddy/izi-crawler.caddy`.

## Beta backups (`host/izi-backup*`, `host/izi-restore*`, `host/backup-lib.sh`)

Beta only; staging is never backed up. Everything runs as root from root-owned files: the entry points `izi-backup`, `izi-backup-predeploy`, `izi-restore-test` and `izi-restore` in `/usr/local/sbin/`, and `backup-lib.sh` (with `lib.sh` and `notify-discord.sh`) in `/usr/local/lib/izi-crawler/`. The entry points take no configuration: paths are constants (share `/mnt/izi-backups`, env file `/srv/izi-crawler/beta/.env`, Compose project `izi-beta`). They share one lock (`/run/izi-backup.lock`, waiting up to 30 minutes), so a backup, a pre-deploy dump, a restore test and a restore never overlap.

If `/mnt/izi-backups` is not a mount point (the NAS share is down), every job fails before writing anything. After a NAS outage remount it with `sudo mount /mnt/izi-backups`.

Discord: the scripts read `DISCORD_WEBHOOK_URL` by `grep` from `/srv/izi-crawler/ops/.env` and pass it only to `notify-discord.sh`. A failure posts `beta <job> FAILED: <step>` (jobs: `backup`, `predeploy backup`, `restore test`, `restore`).

### Share layout and retention

```
/mnt/izi-backups/beta/          mode 700 like the share root: only root can read anything below it
  daily/<YYYY-MM-DD>.dump       nightly pg_dump -Fc, Europe/Ljubljana date; last 14 kept
  weekly/<YYYY-MM-DD>.dump      copy of Sunday's daily dump; last 8 kept
  predeploy/<YYYYmmddTHHMMSSZ>-<from>-to-<to>.dump
                                before every beta deploy that replaces a version (UTC); last 10 kept
  prerestore/<YYYYmmddTHHMMSSZ>.dump
                                taken by izi-restore before it restores; last 5 kept
  bucket/current/               mirror of the beta bucket (photos), rclone sync
  bucket/deleted/<YYYY-MM-DD>/  objects deleted or replaced in the bucket that day; kept 30 days
  secrets/beta.env              copy of /srv/izi-crawler/beta/.env
  secrets/ops.env               copy of /srv/izi-crawler/ops/.env
  secrets/android-keystore/     copy of /srv/izi-crawler/android/keystore/ (once it exists)
```

Dumps and secrets are mode 600; the bucket mirror keeps rclone's modes (files 644), so the 700 directories above it are what keep it private. Dumps are written to `<name>.partial`, checked (non-empty, and `pg_restore` reads the whole file, so a dump cut short fails) and only then renamed. Only files named exactly as in the layout count as backups: a `.partial` or any other file (say `manual.dump`) is never counted, pruned, picked by the restore test or accepted by `izi-restore`. Pruning keeps the newest backups by name. Secrets and the keystore are stored unencrypted (a decision in the infrastructure design); the share is readable by root only.

### The jobs

- `izi-backup` (nightly, `izi-backup.timer` at 03:00 Europe/Ljubljana): skips with a log line while `/srv/izi-crawler/beta/deployed.env` is missing (beta never deployed). Otherwise dumps the database, copies Sunday's dump to `weekly/`, syncs the bucket, copies the secrets, prunes, writes `www/status/backup.json` for the status page and posts `beta backup OK: database <size>, photos <size>; <n> daily / <m> weekly kept`. If that message is missing in the morning, something is wrong. A failure also writes a failed `backup.json`, so the status page shows "failed".
- `izi-backup-predeploy <from> <to>` (both `vX.Y.Z`): `deploy.sh` runs it through `sudo` before a beta deploy that replaces a running version. Dumps to `predeploy/`, syncs the bucket, prunes. A failure stops the deploy before anything changes. Nothing is posted on success; the deploy reports.
- `izi-restore-test` (monthly, `izi-restore-test.timer`): restores the newest `daily/` dump into a throwaway `izi-restore-test` container (no network, random password, always removed), checks that `public` has tables besides PostGIS's `spatial_ref_sys` and that `migrations` has rows, and posts `beta restore test OK: <dump>, <n> tables`. It never touches the running beta database.

Run a job by hand (the timers and units are installed by the host installer):

```sh
sudo systemctl start izi-backup.service
sudo systemctl start izi-restore-test.service
journalctl -u izi-backup -n 50
journalctl -u izi-restore-test -n 50
```

List the backups: `sudo ls -la /mnt/izi-backups/beta/daily/` (the share is root only).

### Restoring beta

The way back after a bad beta deploy, or after data loss, is a dump: usually the newest `predeploy/` dump taken before the bad deploy, otherwise a `daily/` or `weekly/` one. Migrations are not reverted, so the database and the API version must match.

1. Pick the dump and note the version it belongs to. A pre-deploy dump's name says it: `<timestamp>-<from>-to-<to>.dump` holds the database of `<from>`. For a daily or weekly dump, use the version that was live that night (`www/status/beta-history.json`).
2. Restore it (interactive, asks you to type `restore`):

   ```sh
   sudo izi-restore beta /mnt/izi-backups/beta/predeploy/<timestamp>-<from>-to-<to>.dump
   ```

   It accepts only a backup file directly in `daily/`, `weekly/`, `predeploy/` or `prerestore/`, named as in the layout above (symlinks and `..` are resolved first). Then it stops the beta API, takes a pre-restore dump of the current database to `prerestore/` (so the restore itself can be undone the same way), drops and recreates the database, and restores the dump in one transaction. The API stays stopped, and the health check alerts that beta is down until the next step.
3. Deploy the version that matches the dump: Actions, "Deploy to beta", with that tag (for a pre-deploy dump, `<from>`). The deploy takes a pre-deploy dump of the restored database first, runs the (already applied) migrations and starts the API.

If the restore fails half-way the database is empty (the restore runs in one transaction) and Discord gets `beta restore FAILED: <step>`; restore the `prerestore/` dump the same way.

Photos are not restored by `izi-restore`: the bucket keeps its objects across a database restore. To put objects back from the mirror (after losing Garage data, for example), copy `bucket/current` into the beta bucket; `rclone copy` uploads missing and changed objects and deletes nothing:

```sh
sudo bash -c '. /usr/local/lib/izi-crawler/backup-lib.sh && backup_restore_bucket /srv/izi-crawler/beta/.env izi-beta /mnt/izi-backups/beta/bucket/current'
```

That runs `rclone/rclone` on the `izi-beta_default` network with `copy /backup/current src:<S3_BUCKET>`, the mirror mounted read-only and the credentials from the beta `.env` in a mode-600 temp env file. A single deleted object can be copied back from `bucket/deleted/<date>/` the same way (pass that directory instead).

### Tests

`host/test/rehearse-backup.sh` starts a beta-like stack (PostgreSQL and Garage, project `izi-rehearsal-beta`, ports 3200/9200) in a temp directory and tests the functions of `backup-lib.sh` against it: dumps, failed and truncated dumps, the bucket mirror and deleted objects, pruning and backup names, which paths `izi-restore` accepts, the restore it runs, the restore test on a good and a truncated dump, and `backup.json` parsed by `www/status-model.js`. The entry points are not run (they need root and the host paths); keep them thin. CI runs the rehearsal in the `deploy-scripts` job. Never run it on the mini PC.
