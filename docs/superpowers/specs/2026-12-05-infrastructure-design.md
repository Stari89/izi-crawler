# Izi Crawler infrastructure design

Date: 5 Dec 2026. Status: draft for Damjan's approval.

This covers where Izi Crawler runs, how code gets there, how data is kept safe, and how Android builds reach testers. It doesn't cover the product; that's `docs/spec.md`. Items marked *(builder's call)* were filled in by Claude, not decided by Damjan, and can change.

## Intent

Izi Crawler is a hobby project. Damjan wants a setup where:

- he develops on his own PC with fast feedback and throwaway data;
- friends and interested developers can test a **staging** build on real phones;
- the first real pub crawl runs on **beta**, which is treated like production for data. Migrations must not lose data, and backups must exist and work. Downtime is fine.

Everything runs on the mini PC, next to services already there, without disturbing them. Host-specific details (name, IPs, the other services) are in the git-ignored `CLAUDE.local.md`.

### Goals

- Two server environments on the mini PC, staging and beta, fully separated: their own database, bucket, secrets and URLs.
- Deploys happen only when Damjan clicks a button in GitHub. Beta only gets versions that have already run on staging.
- Nightly beta backups to the NAS, with an automatic restore test.
- Android APKs built on the mini PC and downloadable from one public page.
- Damjan finds out about failures from Discord, not from a tester.

### Non-goals

- High availability, zero-downtime deploys, scaling.
- A monitoring stack (Prometheus, Grafana, Loki).
- Production hosting. That gets chosen later (spec, Investigations 2). Nothing here may make moving harder.
- iOS builds. Only placeholders for now, so setting them up later is quick once the $99 Apple account exists.
- Off-site backups. The NAS is enough for a hobby project.

### Anti-goals (what would make this a failure even if it works)

- Anything that breaks or slows down the other services on the mini PC, including the existing Caddy sites.
- A beta deploy that leaves the database half-migrated, or loses data.
- Silent failures: a backup that stopped running weeks ago with nobody noticing.
- Code that only works on the mini PC. Configuration comes from environment variables; the images are the same everywhere.
- Secrets in git.

## Constraints

- **Host:** the mini PC, Ubuntu 24.04, plenty of CPU, RAM and disk for this. Reached from Damjan's PC over VPN and SSH.
- **Already running there:** other services (listed in `CLAUDE.local.md`), Caddy 2.11 (installed from apt and run as the `caddy` systemd service; it already serves some sites on port 80; nothing listens on 443 yet), ufw (deny incoming by default), NFS mounts from the NAS.
- **Network:** the public IP is static. The router forwards 80 and 443 to the mini PC, and ufw allows both. DNS for `dko.si` stays at hitrost; `izi-crawler.dko.si` and `*.izi-crawler.dko.si` are A records to that IP. All of this is already done.
- **Docker ports bypass ufw.** Every published container port must bind to `127.0.0.1`.
- **Repo:** github.com/Stari89/izi-crawler, private. Images in GHCR.
- **Working rule:** every command on the mini PC goes through the shared tmux session (see `CLAUDE.md`). Anything hard to undo needs Damjan's OK first.

## Approaches

Three ways were considered:

- **A. Plain Docker Compose + the host's Caddy + scripts in the repo. Chosen.** One Compose project per environment, Caddy for TLS and routing, a self-hosted GitHub runner running deploy, build and backup scripts, and systemd timers for nightly jobs and health checks. Damjan picked it: it has the fewest moving parts, nothing new to learn or patch, and it fits next to the existing services. The cost is a few hundred lines of shell and YAML that we own.
- **B. A self-hosted deploy platform (Coolify or Dokploy).** Rejected. Its own proxy (Traefik) would compete with Caddy for 80/443, and the local Android builds, the dump before beta deploys and the status page would still need custom scripts. It's also one more root-level service to keep updated.
- **C. k3s.** Rejected. Too much for two environments on one machine.

## Environments

| | Local dev | Staging | Beta |
|---|---|---|---|
| Runs on | each developer's PC (Docker Desktop) | the mini PC | the mini PC |
| Who uses it | developers | developers, interested friends | the first real crawls |
| Data | thrown away often | wiped occasionally, discouraged | never wiped; backed up nightly |
| Gets new code | on every save | "Deploy to staging" button | "Deploy to beta" button, only versions already on staging |
| API URL | `http://localhost:3000` | `https://api.staging.izi-crawler.dko.si` | `https://api.beta.izi-crawler.dko.si` |
| Object storage URL | `http://localhost:9000` | `https://s3.staging.izi-crawler.dko.si` | `https://s3.beta.izi-crawler.dko.si` |
| Web (Expo web: observer link, montage) | Expo dev server | `https://staging.izi-crawler.dko.si` | `https://beta.izi-crawler.dko.si` |
| Android app | dev client | "Izi Crawler Staging" | "Izi Crawler Beta" |
| Backups | none | none | NAS |

The web hostnames are *(builder's call)*: the spec needs Expo web for the observer link and the montage, and this wasn't discussed separately.

### Local dev

- `docker-compose.dev.yml` in the repo runs only PostgreSQL+PostGIS and MinIO, with ports on localhost. The API and worker run on the host in watch mode (`npm run start:dev`), and the app runs through Expo.
- Phones on the same Wi-Fi reach the API by the PC's LAN IP. To test on a real mobile network, a developer can run a `cloudflared` quick tunnel on their own PC (`cloudflared tunnel --url http://localhost:3000`): no account, a throwaway URL. This is optional and is never installed on the mini PC.
- The database is rebuilt whenever needed: `docker compose down -v`, then migrations and seed data.

## Mini PC layout

### Docker

- Docker Engine and the Compose plugin from Docker's official apt repository. Installing them needs Damjan's OK.
- Log rotation in `/etc/docker/daemon.json` (`json-file`, `max-size 10m`, `max-file 3`) *(builder's call)*.
- Containers get memory limits so the other services keep headroom *(builder's call; roughly: Postgres 1 GB, MinIO 512 MB, API 512 MB, worker 512 MB per environment, builder 8 GB and 6 CPUs)*.

### Directories

```
/srv/izi-crawler/
  staging/
    compose.yml        # copied from the repo by the deploy job
    .env               # secrets, mode 600, never in git
    data/postgres  data/minio
  beta/
    (same as staging)
  android/
    keystore/          # upload/signing keystore + credentials.json, mode 600
    cache/             # Gradle and npm caches for the builder
  www/                 # status page, served by Caddy
    index.html
    status/            # JSON files written by the scripts
    apk/staging/  apk/beta/
  ops/
    .env               # Discord webhook URL etc., mode 600
/mnt/izi-backups/      # NFS share on the NAS
```

Using bind-mounted data directories instead of named volumes is *(builder's call)*: they're easier to see, back up and move.

### Compose per environment

Each environment is its own Compose project (`izi-staging`, `izi-beta`), started from the same `deploy/compose.yml` in the repo with a different `.env`:

- `postgres`: `postgis/postgis` (pinned major version), data in `data/postgres`, no published port.
- `minio`: pinned version, data in `data/minio`, API port published on `127.0.0.1`.
- `api`: the GHCR image, port published on `127.0.0.1`. It serves REST, Socket.IO and `/health`.
- `worker`: the same image as the API, started with a different command. It sends SOS repeats and builds montages.
- `migrate`: the same image again, a one-shot service (`profiles: [migrate]`) that runs TypeORM migrations and exits.
- `web`: none. The Expo web export is static files that Caddy serves directly (see Deploy).

Host ports *(builder's call)*: staging API 127.0.0.1:3100, MinIO 127.0.0.1:9100; beta API 127.0.0.1:3200, MinIO 127.0.0.1:9200. Postgres isn't published at all; to reach it, use `docker compose exec` or an SSH tunnel to a temporarily published port.

The MinIO console isn't exposed publicly. Reach it with an SSH tunnel when needed.

### Caddy

- The existing `/etc/caddy/Caddyfile` stays as it is, plus one line: `import /etc/caddy/izi-crawler.caddy`.
- `izi-crawler.caddy` lives in the repo (`deploy/caddy/izi-crawler.caddy`) and the deploy job copies it in and runs `caddy reload` (after `caddy validate`).
- Sites:
  - `izi-crawler.dko.si`: status page, file server from `/srv/izi-crawler/www`. `/health/staging` and `/health/beta` proxy to each API's `/health`, so the page checks liveness from the same origin without CORS *(builder's call)*.
  - `api.staging...` / `api.beta...`: `reverse_proxy` to the API. WebSockets work through it with no extra config.
  - `s3.staging...` / `s3.beta...`: `reverse_proxy` to MinIO, keeping the `Host` header so presigned URLs stay valid. Upload body size isn't limited by default.
  - `staging...` / `beta...`: file server for the Expo web export of that environment, with SPA fallback to `index.html`.
- TLS: Let's Encrypt over HTTP-01, one certificate per hostname, automatic in Caddy. No wildcard certificate (that would need DNS-01 at hitrost).

### GitHub self-hosted runner

- Registered to the repo only, with labels `self-hosted, mini-pc`. It runs as its own user `gha-runner`, installed as a systemd service.
- `gha-runner` is in the `docker` group, which makes it root-equivalent on the host. That's acceptable because Damjan is, for now, the only person with write access to the private repo (his decision). Workflows from forks must never run on it.
- **When another developer gets write access:** they could push a workflow that runs on the runner, or trigger "Deploy to beta". Before granting access: protect beta with a GitHub environment that requires Damjan's approval (needs GitHub Pro or Team on a private repo, or an approval step outside GitHub), and replace docker-group membership with a narrow sudo wrapper for the deploy scripts. Fork PR workflows are disabled for private repos by default, and the runner jobs only trigger on `workflow_dispatch` and `schedule`.
- `gha-runner` owns `/srv/izi-crawler` and gets passwordless sudo only for `caddy validate`/`systemctl reload caddy` and copying the Caddy file *(builder's call)*.

## Images and versions

- The CI workflow (GitHub-hosted runner) runs on every push to `main`: lint, test, then build the API image and push it to `ghcr.io/stari89/izi-crawler-api` tagged `sha-<short>` and `main`.
- Releases: pushing a git tag `vX.Y.Z` builds the same image with the tag `vX.Y.Z`. Damjan tags a release when he wants something to be eligible for beta.
- The Expo web export is built in the same workflows and stored as a workflow artifact (or a GitHub release asset for tags) *(builder's call)*, so a deploy downloads it instead of building on the host.
- Version shown in the app and the API's `/health` response: the tag or `sha-<short>`.
- GHCR storage for private repos counts against the account's plan limits, so a scheduled cleanup keeps the last 20 `sha-` images and every `vX.Y.Z` tag *(builder's call)*.

## Deploys

Two `workflow_dispatch` workflows run on the self-hosted runner. Each one: logs in to GHCR with `GITHUB_TOKEN`, copies `deploy/compose.yml` and the Caddy file from the repo, pulls the image, runs migrations, starts the new containers, waits for `/health`, publishes the web export, writes `www/status/<env>.json`, and posts to Discord on failure.

### Deploy to staging

- Input: an image tag that CI has built (`main`, `sha-<short>` from `main`, or `vX.Y.Z`), defaulting to the latest `main`. Feature branches aren't deployed to staging; they're tested locally and merged first *(builder's call)*.
- Steps: pull, `docker compose run --rm migrate`, `docker compose up -d`, health check (60 s timeout), update the web export, write the status file.
- If migration fails on staging, the job fails and the old containers keep running. Staging data can be wiped if needed.

### Deploy to beta

- Input: a version tag `vX.Y.Z`. The job refuses a version that has never been deployed to staging (the staging deploy keeps a list of deployed versions in `www/status/staging-history.json`).
- Steps:
  1. **Dump first:** `pg_dump -Fc` of the beta database to `/mnt/izi-backups/beta/predeploy/<timestamp>-<old>-to-<new>.dump`, plus a MinIO mirror. If the dump fails, stop.
  2. Pull the new image.
  3. Run migrations with the new image while the old API is still running. TypeORM is configured with `migrationsTransactionMode: 'all'`, so a failure rolls back every migration of that run and the database stays as it was. If migrations fail, **stop**: the old version keeps running, and Discord gets the error.
  4. `docker compose up -d`, health check. If the health check fails, Discord gets an alert; the database is already migrated, so the fix is a new version or a manual restore from the pre-deploy dump.
- Down migrations aren't relied on. The way back after a bad beta deploy is the pre-deploy dump. The restore procedure is a script (`deploy/scripts/restore.sh <env> <dump>`), documented in `deploy/README.md`.
- Migration code rules (in the API's `CLAUDE.md` or contributing notes): migrations are written by hand or reviewed after generation, never edited after they've run on beta, and `synchronize` is always off.

## Backups

- **Target:** a new NFS share on the NAS, mounted at `/mnt/izi-backups`. Damjan creates the share on the NAS; the mini PC mounts it through `/etc/fstab`.
- **What:** beta only.
  - Nightly at 03:00 (systemd timer): `pg_dump -Fc` of the beta database, a `mc mirror` of the beta bucket to the NAS, and copies of `/srv/izi-crawler/beta/.env`, `/srv/izi-crawler/android/keystore/` and `/srv/izi-crawler/ops/.env`.
  - Before every beta deploy: a database dump (see above).
- **Retention:** 14 daily and 8 weekly database dumps (Sunday's dump counts as the weekly). Pre-deploy dumps: the last 10. Photos: the mirror is a current copy, and deleted objects are kept for 30 days in a `deleted/` area *(builder's call)*.
- **Restore test:** monthly (systemd timer), restore the latest dump into a throwaway PostGIS container, run a few sanity queries (row counts of main tables, latest crawl date), remove the container, and report the result to Discord.
- **Staging:** no backups.
- If the NAS share isn't mounted, the backup fails loudly rather than writing to the local disk.
- Secrets and the keystore are stored on the NAS **unencrypted**. Damjan's decision: family members have very limited NAS access. The share should still be readable only by the backup user.

## Monitoring and alerts

- A Discord webhook to a channel Damjan picks. The URL is in `/srv/izi-crawler/ops/.env` and as a GitHub secret.
- A small script (`deploy/scripts/healthcheck.sh`) runs every minute via a systemd timer:
  - `/health` of staging and beta. It alerts after 5 consecutive failures, and posts once more when the API recovers. No repeated alerts while it stays down.
  - Disk usage of `/` and `/mnt/izi-backups`. It alerts once when usage passes 80%.
- Backup, restore-test, deploy and build jobs post on failure.
- A daily note after the nightly backup: "beta backup OK, 412 MB, 14 daily / 3 weekly kept". If that message is missing, something is wrong.
- GitHub also emails Damjan about failed workflow runs, by default.

## Status page: `https://izi-crawler.dko.si`

Public. Plain static HTML, CSS and a little JavaScript, from `deploy/www/` in the repo, copied to `/srv/izi-crawler/www` on each deploy.

```
Izi Crawler
──────────────────────────────────────────
Staging   ● up    v0.4.2   deployed 3 Dec 14:10
Beta      ● up    v0.4.0   deployed 28 Nov 20:02
Last backup        ✓ 5 Dec 03:00  (412 MB)

Android builds
  Izi Crawler Beta     v0.4.0  28 Nov   [download]
  Izi Crawler Staging  v0.4.2   3 Dec   [download]
  Staging              v0.4.1   1 Dec   [download]
  ...
```

- Data comes from JSON files in `www/status/`, written by the scripts: `staging.json`, `beta.json` (version, deploy time), `backup.json` (time, size, result) and `builds.json` (the APK list).
- The up/down dot is checked live from the browser through `/health/staging` and `/health/beta`.
- APKs are kept on the page: the last 10 per environment *(builder's call)*; older ones are deleted.
- It replaces the legacy `index-v1` and `artifacts.php`. No PHP.

## Android builds

- **Where:** on the mini PC, in a builder image defined in the repo (`deploy/builder/Dockerfile`), inspired by `legacy/src/docker/Dockerfile` but rebuilt: a pinned Node LTS, a JDK version matching the Expo SDK, Android SDK command-line tools and the platform and build tools that the Expo SDK needs, and the current `eas-cli`. Versions are checked when the image is written, not copied from legacy.
- **How:** a `workflow_dispatch` workflow "Build Android" on the self-hosted runner. Input: profile `staging` or `beta`, and a git ref (for beta: a version tag that has been on staging). It runs `eas build --local --platform android --profile <profile> --output <apk>` inside the builder container, with `EXPO_TOKEN` from GitHub secrets.
- **Output:** the APK goes to `/srv/izi-crawler/www/apk/<profile>/izi-crawler-<profile>-<version>.apk`, and `builds.json` is updated.
- **Apps:** two separate apps that can both be installed on one phone:
  - "Izi Crawler Staging", `com.stari89.izicrawler.staging`, pointing at the staging URLs;
  - "Izi Crawler Beta", `com.stari89.izicrawler.beta`, pointing at the beta URLs.
  - Built from `app.config.ts` using an `APP_VARIANT` environment variable that each `eas.json` profile sets. The package IDs follow the legacy `com.stari89.izicrawler` *(builder's call)*.
- **Expo account:** Damjan's existing `stari89` account. One EAS project for both apps *(builder's call)*: a new project for the rewrite, since the legacy one carries the legacy app's settings. Push (FCM) needs both package names registered in one Firebase project.
- **Signing:** a local keystore, generated once, kept in `/srv/izi-crawler/android/keystore/` with `credentials.json` (`credentialsSource: local` in `eas.json`), and backed up to the NAS nightly. Losing it means testers have to uninstall and reinstall, so the backup matters.
- **Profiles in `eas.json`:** `development` (dev client), `staging`, `beta` (Android: `buildType: apk`, `distribution: internal`). iOS sections are placeholders (bundle identifiers set, no credentials), so after paying for the Apple account the remaining steps are credentials and an iOS build path.
- **iOS later:** `eas build --local` for iOS needs macOS, which the mini PC isn't. When iOS starts, it will use EAS cloud builds or a Mac. That decision waits.
- **Not now:** EAS Update (over-the-air JS updates). It could come later.

## Secrets

| Secret | Where |
|---|---|
| DB passwords, MinIO keys, JWT secrets, Expo push credentials, per environment | `/srv/izi-crawler/<env>/.env` on the mini PC, mode 600 |
| `EXPO_TOKEN`, Discord webhook URL | GitHub Actions secrets (+ `ops/.env` for the webhook) |
| Android keystore + passwords | `/srv/izi-crawler/android/keystore/`, mode 600 |
| Local dev | `.env` in each developer's working copy (git-ignored); `.env.example` committed |

The repo has a committed `.env.example` listing every variable with dummy values. Beta secrets are backed up to the NAS with the nightly backup.

## Changes to existing documents

When this design is approved:

- `docs/spec.md`, "Hosting and deployment" and "Technology": replace Cloudflare Tunnel with the `izi-crawler.dko.si` subdomains through Caddy and port forwarding; environments become local dev + staging + beta (beta on the mini PC); add the status page and local Android builds. The "production not decided" rule stays.
- `CLAUDE.md`: update "Environments" and "Next steps" (step 6 no longer mentions Cloudflare Tunnel; step 3 is done).

## Order of work

1. Install Docker Engine + Compose plugin on the mini PC, with log rotation (with Damjan's OK).
2. NAS share for backups and its mount (Damjan creates the share).
3. Scaffold the monorepo (spec next step 4), including `docker-compose.dev.yml`, `.env.example`, the `/health` endpoint and TypeORM migrations config.
4. CI: lint, test and image build to GHCR.
5. `deploy/`: compose file, Caddy file, scripts, status page. Self-hosted runner. Deploy staging.
6. Beta environment, backups, restore test, health check and Discord alerts.
7. Builder image and "Build Android".
8. Then features, per the spec.

## Left to the builder

- Exact pinned versions of every image and tool, checked at the time.
- Script language details (bash is expected), file names inside `deploy/`, workflow names.
- The exact memory limits, after watching real usage.
- The look of the status page, within the sketch above.
