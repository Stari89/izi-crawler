# deploy

Files that run on the host, outside the Docker images.

- `caddy/izi-crawler.caddy`: Caddy sites: izi-crawler.dko.si (status page, `/health/staging` proxied to the staging API), api.staging and s3.staging. No beta sites yet.
- `www/`: the status page (`index.html`, `style.css`, `status.js`, `status-model.js`). `status-model.test.mjs` is tested with `npm run test:www`. The page reads `status/<env>.json`, written by `deploy.sh`.
- `host/`: files installed on the host by hand (see below).
- `mac/`: the Mac runner's setup scripts and the iOS build script (see "iOS builds").

Until the self-hosted runner exists, the host copies are installed by hand. They must stay identical to the files here.

## Per-environment Compose projects (staging, beta)

- `compose.yml`: the Compose project for one environment (PostgreSQL+PostGIS, Garage, API, and a one-off `migrate` service).
- `garage/garage.toml`: Garage config shared by staging and beta.
- `env.template`: the `.env` template; secrets are empty and filled by `init-env.sh`.
- `scripts/`: `lib.sh` (helpers), `init-env.sh`, `compose.sh`, `deploy.sh`, `notify-discord.sh`; `scripts/test/rehearse-stack.sh` rehearses the whole stack in a temp directory (never run it on the mini PC).

Host layout, under `IZI_ROOT` (default `/srv/izi-crawler`):

```
<IZI_ROOT>/<env>/
  compose.yml      copy of deploy/compose.yml
  garage.toml      copy of deploy/garage/garage.toml
  .env             secrets and host ports, mode 600, never committed
  deployed.env     IMAGE_TAG=<tag>, written by the deploy after it succeeds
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

Host ports are bound to 127.0.0.1: staging API 3100 and Garage S3 9100, beta 3200 and 9200.

## Deploying (`scripts/deploy.sh`)

```sh
deploy/scripts/deploy.sh staging sha-1a2b3c4   # tag: main, sha-<7 hex> or vX.Y.Z
```

Run from a checkout of the repo; needs `jq`. A deploy:

1. Validates the environment name, the tag and the env's `.env` (exists, mode 600). Any failure exits 2 before anything changes.
2. Copies `compose.yml` and `garage.toml` into the env directory and creates `data/`.
3. Pulls the new image, starts PostgreSQL and Garage, and runs the migrations with the new image while the old API keeps running. If the migration fails the script exits 1 and the running API is untouched.
4. Swaps the API (`up -d --wait`), then polls `/health` for up to 60 s. For `sha-...` and `vX.Y.Z` tags the reported version must equal the tag; for `main` any `sha-...` version is accepted. Otherwise it exits 1 (the new API is left as it is; roll back by deploying the previous tag).
5. Only after a healthy API: writes `deployed.env`, `www/status/<env>.json` (`env`, `version`, `deployedAt`) and appends to `www/status/<env>-history.json` (last 50 entries). Every file is written to a temp file and moved into place.
6. Copies `deploy/www/` (except `status/` and `apk/`) and the Caddy site file to `IZI_ROOT` and runs `sudo /usr/local/sbin/izi-caddy-apply`.

`IZI_SKIP_PULL=1` and `IZI_SKIP_HOST=1` skip the pull and the host step (rehearsals only).

Caveats:

- `compose.yml` and `garage.toml` are copied before the migrations run, so a changed PostgreSQL or Garage definition recreates those containers even if the migration then fails. The API container itself is untouched.
- After a failed `main` deploy the host's local `:main` tag points at the image that failed, so `compose.sh staging up -d` would start it. Redeploy a known-good `sha-` tag to recover.
- An `IMAGE_TAG` exported in your shell overrides `deployed.env` for `compose.sh`. Do not keep one set.

### Rolling back staging

Deploy an older tag: `deploy/scripts/deploy.sh staging sha-<previous>`. The history in `www/status/staging-history.json` lists the versions that were live. Migrations are not reverted, so an old image must work with the current schema.

### Discord notifications

`scripts/notify-discord.sh "<message>"` posts to `$DISCORD_WEBHOOK_URL`. Without the variable, or when Discord is down, it logs a warning and exits 0. The URL is never printed.

`scripts/test/rehearse-deploy.sh` rehearses all of this (good deploy, repeat deploy, failing migration, invalid input) in a temp directory; CI runs it with `rehearse-stack.sh` in the `deploy-scripts` job.

## Deploy to staging and beta (GitHub Actions)

`.github/workflows/deploy-staging.yml` ("Deploy to staging") and `.github/workflows/deploy-beta.yml` ("Deploy to beta") only call the reusable `.github/workflows/deploy-env.yml`, which runs `deploy.sh <environment> <tag>` on the self-hosted runner on the mini PC. The shared job holds everything below.

Deploy: Actions, "Deploy to staging" or "Deploy to beta", "Run workflow", and pick what to deploy in "Use workflow from". Staging takes `main` or a release tag `vX.Y.Z`; its optional `sha` field deploys a `sha-<short>` build instead (rollbacks). Beta takes only a release tag. From a terminal: `gh workflow run deploy-staging.yml --ref main` (or `--ref vX.Y.Z`, or `--ref main -f sha=sha-<short>`) and `gh workflow run deploy-beta.yml --ref vX.Y.Z`.

What it does: checks out the picked ref, validates the environment and tag, creates `/srv/izi-crawler/<environment>/.env` only if it is missing (secrets generated on the host, never printed), logs in to GHCR with a per-job Docker config that is removed at the end, then runs `deploy.sh`. Runs are serialized per environment (`concurrency: deploy-<environment>`, nothing is cancelled).

Ref guard: the job in `deploy-env.yml` has `if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/v')` (in a reusable workflow `github.ref` is the caller's ref). The workflow file and the scripts come from the ref chosen in the dispatch UI, so without the guard a feature-branch workflow could run on the host; with it, dispatching from any other branch does nothing. A release tag deploys with the deploy process as it was when it was tagged. The tag reaches the scripts only through an environment variable.

Discord: on success a message `✅ <env> deployed <version>: <run url>` is posted (the version comes from `www/status/<env>.json`, falling back to the tag). On failure the run is red and `<Env> deploy of <tag> failed: <run url>` is posted (if the secret is set). If the migrations failed, the old API keeps serving and nothing is recorded. If the new API did not become healthy it is left as is: fix forward, or roll back by deploying an older tag (see above). Read the log of the failed run first.

One-time setup (Task 8 of the CI plan): install and register the runner with the `mini-pc` label under the `gha-runner` user (in the `docker` group), then run the first staging deploy (its host step copies `host/`, `scripts/` and `builder/` to `/srv/izi-crawler/deploy/` but fails until the Caddy wrapper exists on a brand-new host) followed by `sudo /srv/izi-crawler/deploy/host/install.sh` (see Host files below), and add the `DISCORD_WEBHOOK_URL` repository secret.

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
5. Install the build tools for `gha-runner` from a folder it can read (such as `/tmp`): `sudo -u gha-runner -H bash setup-toolchain.sh`. It puts pinned Node, eas-cli, fastlane and CocoaPods in `~gha-runner/tools/` and writes `tools/env.sh`, the environment builds use. The versions are at the top of the script.
6. Register the runner: `bash install-runner.sh`. It downloads the runner into `~gha-runner/actions-runner/`, asks for a registration token (repo Settings → Actions → Runners → New self-hosted runner, the string after `--token`), registers it as `mac-mini` with the label `mac`, and starts it as the LaunchDaemon `com.github.actions-runner.izi-crawler`, so it runs at boot without anyone logged in. Check it with `sudo launchctl print system/com.github.actions-runner.izi-crawler | grep state`.

The Mac uses `/bin/bash` (version 3.2) for the workflow's steps, so the scripts in `mac/` avoid newer bash features.

Run a build: Actions, "Build iOS", "Run workflow", pick the ref and the profile; or `gh workflow run build-ios.yml --ref main -f profile=staging`. Only `main` and release tags can build. The version name follows the Android rules. Both profiles resolve the version with staging's rules: the rule that beta must already be on staging guards distribution, and a simulator build distributes nothing. `build-ios.sh` fails if the app's `CFBundleShortVersionString` differs from the version. Discord gets a message on success and on failure. Builds are serialized (`concurrency: build-ios`) and time out after 60 minutes.

To run it in the Simulator: download the artifact from the run, unpack it, then `xcrun simctl install booted Izi*.app` with a simulator running (`open -a Simulator`).

Removing everything from the Mac (before returning it): in the repo settings, remove the `mac-mini` runner. Then, as the admin user:

```
sudo launchctl bootout system/com.github.actions-runner.izi-crawler
sudo rm /Library/LaunchDaemons/com.github.actions-runner.izi-crawler.plist
sudo sysadminctl -deleteUser gha-runner
```

Then delete Xcode, Homebrew and the SSH key in `~/.ssh/authorized_keys`, or reset the Mac.

Tests: `mac/test/test-build-ios.sh` tests `build-ios.sh` with stub npm, eas and plutil; CI runs it in the `deploy-scripts` job.

## Host files (`host/`)

Installed and updated by `host/install.sh`. After a staging deploy (whose host step copies `deploy/host/`, `deploy/scripts/` and `deploy/builder/`, without their `test/` directories, to `/srv/izi-crawler/deploy/`), run:

```sh
sudo /srv/izi-crawler/deploy/host/install.sh
```

It refuses unless root, validates the sudoers file with `visudo -cf` before copying anything, and checks that the `gha-runner` user exists. It then installs, root-owned: the entry points (`izi-caddy-apply`, `izi-backup`, `izi-backup-predeploy`, `izi-restore-test`, `izi-restore`; 755) to `/usr/local/sbin/`; `backup-lib.sh` and `lib.sh` (644), `notify-discord.sh` and `healthcheck.sh` (755, both are run by path) to `/usr/local/lib/izi-crawler/`; the sudoers rule to `/etc/sudoers.d/izi-crawler` (440); the six units in `host/systemd/` (644) to `/etc/systemd/system/`; and creates `/srv/izi-crawler/ops/state` (`gha-runner`, 750). Then it runs `systemctl daemon-reload` and `systemctl enable --now` for the three timers. Running it again is safe. `DESTDIR` prefixes every target path and skips `systemctl`; it exists for the tests only.

Timers: `izi-backup.timer` (daily 03:00 Europe/Ljubljana), `izi-restore-test.timer` (day 1 of each month, 04:30 Europe/Ljubljana), `izi-healthcheck.timer` (every minute, as `gha-runner`, sandboxed with `ProtectSystem=strict`, writes only `ops/state`). The backup and restore-test services run as root with a 2 hour limit at low CPU and IO priority.

```sh
systemctl list-timers 'izi-*'
journalctl -u izi-backup          # also izi-restore-test, izi-healthcheck
```

`host/test/test-install.sh` runs the installer with `DESTDIR` in an `ubuntu:24.04` container (modes and owners, a broken sudoers file installs nothing, a second run is identical, non-root is refused) and runs `systemd-analyze verify` on the six units. CI runs it in the `deploy-scripts` job.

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
