# deploy

Files that run on the host, outside the Docker images.

- `caddy/izi-crawler.caddy`: Caddy sites: izi-crawler.dko.si (status page, `/health/staging` proxied to the staging API), api.staging and s3.staging. No beta sites yet.
- `www/`: the status page (`index.html`, `style.css`, `status.js`, `status-model.js`). `status-model.test.mjs` is tested with `npm run test:www`. The page reads `status/<env>.json`, written by `deploy.sh`.
- `host/`: files installed on the host by hand (see below).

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

Deploy: Actions, "Deploy to staging" or "Deploy to beta", "Run workflow" from `main`, with `tag`. Staging takes `main` (default), `sha-<short>` or `vX.Y.Z`; beta takes only `vX.Y.Z` (required, no default). From a terminal: `gh workflow run deploy-staging.yml -f tag=<tag>` or `gh workflow run deploy-beta.yml -f tag=vX.Y.Z`.

What it does: validates the environment and tag, checks out `main`, creates `/srv/izi-crawler/<environment>/.env` only if it is missing (secrets generated on the host, never printed), logs in to GHCR with a per-job Docker config that is removed at the end, then runs `deploy.sh`. Runs are serialized per environment (`concurrency: deploy-<environment>`, nothing is cancelled).

Branch guard: the job in `deploy-env.yml` has `if: github.ref == 'refs/heads/main'` (in a reusable workflow `github.ref` is the caller's ref) and the checkout is pinned to `main`. The workflow file itself comes from the ref chosen in the dispatch UI, so without the guard a feature-branch workflow could run on the host; with it, dispatching from another branch does nothing. Scripts always come from `main`. The tag reaches the scripts only through an environment variable.

Discord: on success a message `✅ <env> deployed <version>: <run url>` is posted (the version comes from `www/status/<env>.json`, falling back to the tag). On failure the run is red and `<Env> deploy of <tag> failed: <run url>` is posted (if the secret is set). If the migrations failed, the old API keeps serving and nothing is recorded. If the new API did not become healthy it is left as is: fix forward, or roll back by deploying an older tag (see above). Read the log of the failed run first.

One-time setup (Task 8 of the CI plan): install and register the runner with the `mini-pc` label under the `gha-runner` user (in the `docker` group), install the files in `host/` (sudoers entry for `izi-caddy-apply`), and add the `DISCORD_WEBHOOK_URL` repository secret.

## Host files (`host/`)

Installed once on the mini PC, root-owned (the self-hosted runner setup does this):

```sh
sudo install -o root -g root -m 755 deploy/host/izi-caddy-apply /usr/local/sbin/izi-caddy-apply
sudo install -o root -g root -m 440 deploy/host/sudoers-izi-crawler /etc/sudoers.d/izi-crawler
sudo visudo -cf /etc/sudoers.d/izi-crawler
```

- `izi-caddy-apply` (no arguments, root only, must be started through sudo by an unprivileged user): reads `/srv/izi-crawler/deploy/caddy/izi-crawler.caddy` with the caller's privileges (`setpriv`, so a symlink to a root-only file fails) into a root-owned temp file, backs up `/etc/caddy/izi-crawler.caddy` to `.bak`, installs the temp file (mode 644), validates `/etc/caddy/Caddyfile` and reloads Caddy. If the install, validation or reload fails it restores the old file (or removes the new one on a first run) and exits 1. It installs whatever Caddy config the runner user provides: that is trusted config, not a sandbox. It has no test hooks; `host/test/test-izi-caddy-apply.sh` runs a `sed`-substituted copy in an `ubuntu:24.04` container with a stub `systemctl` and the real `caddy` binary (CI runs it in the `deploy-scripts` job). It uses `PATH=/usr/sbin:/usr/bin:/sbin:/bin`; check that `command -v caddy` resolves there on the host.
- `sudoers-izi-crawler`: lets the runner user run that one script as root, nothing else (mode 0440, do not extend).
- The host's main Caddyfile must contain `import /etc/caddy/izi-crawler.caddy`.
