# CLAUDE.md (legacy)

> Legacy code, kept for reference. The rewrite is described in the root `CLAUDE.md` and `docs/spec.md`. Paths below (`src/...`) are relative to `legacy/`.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

Izi Crawler is a pub crawl app. All code lives under `src/`, in independent npm projects (there is no root `package.json` or workspace):

- `src/server-api-v1/` — NestJS 10 REST API, TypeORM + MySQL, JWT auth, Swagger.
- `src/client-mobile-v1/` — Expo 53 / React Native 0.79 / React 19 app (Android, iOS, web) using expo-router and react-native-paper.
- `src/docker-compose.yml` — `izi-crawler-db` (MySQL 8 on port 3306) and `izi-crawler-builder` (an image for local EAS Android builds, see `src/docker/Dockerfile`).
- `src/index-v1/` — static landing page and `artifacts.php`, which lists build artifacts (deployed to izi-crawler.dko.si).

Node is pinned to **22.15.0**. `npm run start` in the client enforces this with `check-node-version`.

## Commands

API (`src/server-api-v1`):
```
docker-compose up -d izi-crawler-db   # run from src/
npm run start:dev                     # watch mode, default port 3000 (APP_PORT)
npm run build
npm run lint                          # eslint --fix
npm run format                        # prettier
npm test                              # jest unit tests (*.spec.ts under src/)
npx jest src/app.controller.spec.ts   # single test file
npx jest -t "test name"               # single test by name
npm run test:e2e                      # test/jest-e2e.json
npm run openapi-generate              # regenerate client SDK (API must be running)
```
Swagger UI is served at `http://localhost:3000/api` (the spec is at `/api-yaml`).

Client (`src/client-mobile-v1`):
```
npm run start        # expo start --clear (press w / a for web / Android)
npm run export-web   # web export. Copy .env.preview values into .env first, then revert .env
```
The client has no lint or test scripts.

Android preview APK (from `src/`, needs `EXPO_TOKEN` and `GOOGLE_API_KEY`; the app crashes if the Google key is empty):
```
docker-compose run izi-crawler-builder eas build -p android --profile preview --local --non-interactive --no-wait
```

## Environment / config

- API env files load in this order: `.env.preview`, `.env.development`, `.env`. The first file that defines a key wins. Keys: `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_SCHEMA`, `JWT_SECRET`, `TOKEN_EXP_GLOBAL`, `APP_PORT`, plus mailing settings. The secret files (`.env.development`, `.env.preview`) are not committed.
- The client reads env through `app.config.js`, which exposes `extra.apiBasePath` (`API_BASE_PATH`) and `extra.googleMapsApiKey` (`GOOGLE_API_KEY`) via `expo-constants`.
- **Database schema is managed by TypeORM `synchronize: true`.** There are no migrations. Changing an entity changes the DB schema at startup. New entities must be added to both `TypeOrmModule.forRoot({ entities })` and `forFeature` in `app.module.ts`.

## Architecture

### API ↔ client contract (generated SDK)
`src/client-mobile-v1/api-client/` is **generated code**. Don't edit it by hand. It is produced by `npm run openapi-generate` in the server project (openapi-generator 7.3.0, `typescript-fetch`), which deletes the folder and regenerates it from the running API's Swagger spec. So an API change works like this: add or update the DTOs and `@Api*` Swagger decorators on the controllers, run the API, regenerate, then use the new methods in the client. Swagger decorators therefore define the client types. Controllers are grouped by `@ApiTags`, and each tag becomes an `*Api` class (`AuthApi`, `UsersApi`, `DefaultApi`).

### Server
- One flat `AppModule`, no feature modules. Code is organised by kind: `controllers/`, `services/`, `entities/`, `dtos/`, `guards/`, `decorators/`, `helpers/`. Each folder has an `index.ts` barrel. Imports use `src/...` absolute paths.
- The global `ValidationPipe` (in `main.ts`) runs with `whitelist` + `forbidNonWhitelisted` + `transform`. Validation errors come back as `BadRequestDto` (`{ errors: { [property]: string[] } }`). The client maps this shape onto react-hook-form fields.
- Auth: `AuthGuard` checks a Bearer JWT and puts the payload on `req.user` (`{ username }`). `ResetPasswordGuard` protects the password-reset flow. Signup is email → confirmation code → set password.

### Client
- Routing uses expo-router (file-based) in `app/`. Route files are thin re-exports of components in `screens/` (e.g. `app/(app)/(root)/(tabs)/crawl.tsx` → `screens/CrawlScreen`). Put screen logic in `screens/`, not `app/`.
- Route groups: `app/(app)/` holds the public auth screens (welcome, login, signup, confirmation-code, …). `app/(app)/(root)/` is the authenticated area: its `_layout.tsx` redirects to `/welcome` when `!isAuthenticated`. `(tabs)` holds the main tab navigation.
- `app/_layout.tsx` → `components/layout/MainLayout.tsx` sets up the provider stack in this order: `OrientationProvider` → `PaperProvider` (theme from `constants/theme.ts`, light/dark by system) → `SnackProvider` → `ApiProvider` → `AuthProvider` → `FeedProvider` → `CrawlRouteProvider`. A provider can only use the contexts above it.
- State lives in React Context (`store/*Context.tsx`). Each context has a matching hook in `hooks/` that throws if the provider is missing. `ApiProvider` builds the generated API classes with a shared `Configuration` (base path and error middleware that shows a snackbar). **When you add a new generated API class, register it in `ApiContextValue` in `store/ApiContext.tsx`.**
- `AuthContext` stores the access token in AsyncStorage and uses `NAVIGATION_ROUTES` (`constants/navigation-routes.ts`) for redirects.
- Feed, crawl routes, venues and the profile still use `data/dummy-data.ts` (`FeedContext`, `CrawlRouteContext`, profile screens). Only auth and user calls hit the real API so far.
- Maps use platform-specific files: `util/maps.ts` (react-native-maps) and `util/maps.web.ts` (`@teovilla/react-native-web-maps`). Import map components from `util/maps`, never directly from `react-native-maps`, or the web build breaks.

## Code style

- Prettier for both projects: 4-space indent, single quotes, trailing commas, print width 120.
