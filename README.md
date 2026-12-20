# Izi Crawler

A pub crawl app. This repo is a monorepo:

- `apps/api`: NestJS API (PostgreSQL + PostGIS, S3-compatible storage)
- `apps/mobile`: Expo (React Native) app
- `packages/shared`: TypeScript types shared by both
- `legacy/`: the old code, kept for reference only

The product and technology decisions are in `docs/spec.md`.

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

   Scan the QR code with Expo Go. The app opens on the Welcome screen. The health screen is under Dev → API health (the "Dev" link on Welcome or Profile), and should show `ok`.

## Running in a browser

```
npm run dev:web
```

Open the address it prints (`http://localhost:8081`). It runs the same screens as the phones. The API URL is not configured there yet, so Dev → API health reports that.

The browser smoke test (Playwright) opens every route on the Dev list and fails on any page error or console error or warning. Install its browser once with `npx playwright install chromium`, then:

```
npm run test:web -w @izi-crawler/mobile
npm run test:web:dev -w @izi-crawler/mobile
```

- `test:web` exports the site and tests the export on its own local server. This is what CI will run. It misses warnings that only appear in development.
- `test:web:dev` tests the running dev server on port 8081, so start `npm run dev:web` first. Use it to catch those development-only warnings.

## Notes

- **Expo Go or a dev client.** Expo Go only works if its SDK version matches the SDK this app uses. Check the Expo Go version in the app store against `expo` in `apps/mobile/package.json`. If they differ, you need a dev client build. That comes in a later plan.
- **Windows firewall.** The first time the API runs, Windows Defender Firewall asks about Node. Allow it on private networks, or your phone can't reach port 3000.
- **Stop the infrastructure:** `npm run dev:infra:down`.
- **Reset everything** (deletes the dev database and storage): `npm run dev:infra:reset`. To also get new secrets, run `npm run dev:setup -- --force` after it.

## Tests and lint

```
npm test
npm run test:e2e -w @izi-crawler/api
npm run lint
npm run typecheck -w @izi-crawler/mobile
```

The e2e tests need the dev infrastructure running (`npm run dev:infra`).

## Adding a database migration

1. Add new entity classes to `apps/api/src/database/entities.ts` (the CLI only sees entities listed there), then run:

   ```
   npm run migration:generate -w @izi-crawler/api --name=Xyz
   ```

2. Add the new migration class to `apps/api/src/database/migrations/index.ts`.
3. Apply it with `npm run db:migrate`.

## Releases

Staging deploys from `main`, beta only runs released versions.

1. Tag `main`: `git tag vX.Y.Z && git push origin vX.Y.Z`. CI builds `ghcr.io/stari89/izi-crawler-api:vX.Y.Z`.
2. Run the "Deploy to staging" workflow (Actions tab) and pick that tag in "Use workflow from". Check staging.
3. Run the "Deploy to beta" workflow and pick the same tag in "Use workflow from".

"Deploy to beta" dumps the database first and refuses versions that never ran on staging. Each deploy posts its result to Discord.

What you pick in "Use workflow from" is what gets deployed, together with the deploy process as it was at that point. To roll back, restore the database (see `deploy/README.md`) and deploy the previous version's tag.
