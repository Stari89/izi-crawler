# Izi Crawler

A pub crawl app. This repo is a monorepo:

- `apps/api`: NestJS API (PostgreSQL + PostGIS, S3-compatible storage)
- `apps/mobile`: Expo (React Native) app
- `packages/shared`: TypeScript types shared by both
- `legacy/`: the old code, kept for reference only

The product and technology decisions are in `docs/spec.md`.

The code is public to read. No licence is granted: all rights reserved. To report a security problem, see `SECURITY.md`.

## Prerequisites

- Node 26 and npm
- Docker Desktop (running)
- A phone with Expo Go, on the same network as your PC

## Getting started

1. Install dependencies (this also builds `packages/shared`):

   ```
   npm install
   ```

2. Create `.env` with freshly generated dev secrets (don't copy `.env.example` by hand):

   ```
   npm run dev:setup
   ```

   The mobile app needs no config in development: it calls port 3000 on the PC that runs the Expo dev server. To point it at another API, set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env` (see `apps/mobile/.env.example`).

   If `.env` already exists, `npm run dev:setup` leaves it alone except for adding the keys it lacks (never changing a line); run it again after a pull that adds a key to `.env.example`. The API now needs `AUTH_TOKEN_SECRET` (it signs the access tokens) and refuses to start without it, so run it after pulling the API slice of feature 1.

3. Start PostgreSQL and Garage in Docker, then create the database schema:

   ```
   npm run dev:infra
   npm run db:migrate
   ```

4. Start the API (watch mode), in one terminal:

   ```
   npm run dev:api
   ```

   Check it at `http://localhost:3000/health`. It should report `database` and `storage` as `up`.

5. Start the mobile app, in a second terminal:

   ```
   npm run dev:mobile
   ```

   Scan the QR code with Expo Go. The app opens on Crawls. The health screen is under Dev → API health (the "Dev" link at the bottom of Profile, which is the icon in the top right corner), and should show `ok`. Dev → Database opens the device database and checks secure storage and signing on that device.

## Running in a browser

```
npm run dev:web
```

Open the address it prints (`http://localhost:8081`). It runs the same screens as the phones. On the web the app calls the API at port 3000 of the page's own host when that host is `localhost` or an IP address, so Dev → API health calls the local API; start it first (steps 3 and 4 above). The API must allow the page's origin: `CORS_ORIGINS` in `.env` lists the web dev server (port 8081) and the smoke test's export server (port 8098). A `.env` from before this setting needs the `CORS_ORIGINS` line from `.env.example` (`npm run dev:setup` adds it), and the API needs a restart after it changes.

The browser smoke test (Playwright) opens every route on the Dev list, checks that Dev → API health shows the API's answer, and fails on any page error or console error or warning. It needs the local API running (`npm run dev:infra`, `npm run db:migrate`, `npm run dev:api`) and stops at the start with a message when the API is not answering or does not allow the page's origin. Install its browser once with `npx playwright install chromium`, then:

```
npm run test:web -w @izi-crawler/mobile
npm run test:web:dev -w @izi-crawler/mobile
```

- `test:web` exports the site and tests the export on its own local server. CI runs the same tests against the built web image instead (`web-image` job). It misses warnings that only appear in development.
- `test:web:dev` tests the running dev server on port 8081, so start `npm run dev:web` first. Use it to catch those development-only warnings.

The web ships as a Docker image (`apps/mobile/Dockerfile`: the export served by Caddy on port 8080). `scripts/web-image-smoke.sh <image> [expected-version]` tests a built one: it runs the image on `127.0.0.1:8098`, checks health, the user, `/version.json`, the caching headers, the two isolation headers SQLite needs in the browser, the single-page fallback and that neither an environment nor a fixture is baked into the files, runs the browser smoke test against it and checks that `docker stop` takes at most 10 s. It needs Docker and the local API running, as above. Build the image from the repo root:

```
docker build -f apps/mobile/Dockerfile --build-arg APP_VERSION=smoke -t izi-web .
scripts/web-image-smoke.sh izi-web smoke
```

The image is the same in every environment: the page finds its API from its own host (`api.<host>`; `EXPO_PUBLIC_API_URL` is never set in it).

## Notes

- **Expo Go or a dev client.** Expo Go only works if its SDK version matches the SDK this app uses. Check the Expo Go version in the app store against `expo` in `apps/mobile/package.json`. If they differ, you need a dev client build. That comes in a later plan.
- **Windows firewall.** The first time the API runs, Windows Defender Firewall asks about Node. Allow it on private networks, or your phone can't reach port 3000.
- **Stop the infrastructure:** `npm run dev:infra:down`.
- **Reset everything** (deletes the dev database and storage): `npm run dev:infra:reset`. To also get new secrets, run `npm run dev:setup -- --force` after it.

## Tests and lint

```
npm test
npm test -w @izi-crawler/api
npm test -w @izi-crawler/shared
npm run test:e2e -w @izi-crawler/api
npm run test:api -w @izi-crawler/mobile
npm run lint
npm run typecheck -w @izi-crawler/mobile
```

`npm test -w @izi-crawler/api` needs no services. The e2e tests need the dev infrastructure running and the schema migrated (`npm run dev:infra`, `npm run db:migrate`); every test that writes data runs on `DB_NAME_TEST`, not on your dev database (the health and CORS tests boot the app on `DB_NAME` and only read). `test:api` runs the device's sync against a running API (`npm run dev:infra`, `npm run db:migrate`, `npm run dev:api`); it writes to that API's database and deletes the person it made at the end.

### What CI runs

The minutes on GitHub's runners are paid for, so CI (`.github/workflows/ci.yml`) runs only what a change needs:

- **A pull request** runs the jobs its changed paths call for; `scripts/ci-changes.sh` decides, and its test lists the cases. Docs alone (`docs/**`, any `*.md`) run nothing. Anything else runs `check` and both image jobs. `deploy-scripts` (the rehearsals) runs when `deploy/**`, `scripts/**`, a Dockerfile, the lockfile, or the API's start, settings, health or migrations changed. The slow tests of the screenshot shooters run when `deploy/screenshots/**` changed.
- **A push to `main` or a version tag** only builds, smoke-tests and pushes the two images. The pull request ran the rest, on top of the `main` it merged into: GitHub's ruleset on `main` lets a pull request merge only when it is up to date with `main` and its jobs passed (a job that the changed paths did not call for counts as passed).

When a new part of the repo comes to matter to the rehearsals or the shooters, add its path to `scripts/ci-changes.sh`.

## Screenshots of a branch

The "Screenshots" workflow (Actions tab) shoots every screen on the Dev list on the web, Android and iOS, at several device and window sizes, and publishes a page per branch at `https://izi-crawler.dko.si/screenshots/`. Push the branch, then run it from the branch:

```
npm run screenshots
npm run screenshots -- -f only=crawls
```

The second shoots only the screens whose title or route contains the text. It needs the GitHub CLI (`gh`) and prints the run's link. The workflow itself always runs from `main`, with the branch as its `ref` input. `deploy/README.md` ("Screenshots") has the rest.

## Adding a database migration

1. Add new entity classes to `apps/api/src/database/entities.ts` (the CLI only sees entities listed there), then run:

   ```
   npm run migration:generate -w @izi-crawler/api --name=Xyz
   ```

2. Add the new migration class to `apps/api/src/database/migrations/index.ts`.
3. Apply it with `npm run db:migrate`.

## Releases

Staging deploys from `main`, beta only runs released versions.

1. Tag `main`: `git tag vX.Y.Z && git push origin vX.Y.Z`. CI builds `ghcr.io/stari89/izi-crawler-api:vX.Y.Z` and `ghcr.io/stari89/izi-crawler-web:vX.Y.Z`.
2. Run the "Deploy to staging" workflow (Actions tab) and pick that tag in "Use workflow from". Check staging.
3. Run the "Deploy to beta" workflow and pick the same tag in "Use workflow from".

"Deploy to beta" dumps the database first and refuses versions that never ran on staging. A deploy runs the API and the web at the one tag. If the two images are not the same build it stops before the migration, with nothing changed; retry once both of CI's image jobs are green. Each deploy posts its result to Discord.

What you pick in "Use workflow from" is what gets deployed, together with the deploy process as it was at that point. To roll back, restore the database (see `deploy/README.md`) and deploy the previous version's tag.
