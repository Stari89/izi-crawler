# Izi Crawler: Roadmap

The order of the work and where it stands. `docs/spec.md` says what the app does and `docs/screens.md` what the screens hold; this file says what is built and what comes next.

## How the work is tracked

- **This file** has the order of the features and their status. It changes in the same PR as the work.
- **Each feature is one GitHub issue** with a checklist of its slices. A PR names its feature, and the slice is ticked when the PR merges.
- **Loose ends are GitHub issues** with one of three labels: [`decision`](https://github.com/Stari89/izi-crawler/issues?q=is%3Aopen+label%3Adecision) for something to decide, [`gap`](https://github.com/Stari89/izi-crawler/issues?q=is%3Aopen+label%3Agap) for a known gap accepted for now, and [`bug`](https://github.com/Stari89/izi-crawler/issues?q=is%3Aopen+label%3Abug).

## Features

Agreed on 21 Dec 2026. Status is one of: Not started, Next, In progress, Done.

| # | Feature | Issue | Status | PRs |
|---|---|---|---|---|
| 1 | Identity, profile and starting a crawl | [#38](https://github.com/Stari89/izi-crawler/issues/38) | Next | |
| 2 | Joining, inviting, leaving and ending | [#39](https://github.com/Stari89/izi-crawler/issues/39) | Not started | |
| 3 | Check-in and stops | [#40](https://github.com/Stari89/izi-crawler/issues/40) | Not started | |
| 4 | Chat | [#41](https://github.com/Stari89/izi-crawler/issues/41) | Not started | |
| 5 | Heading home | [#42](https://github.com/Stari89/izi-crawler/issues/42) | Not started | |
| 6 | Map, live location and the Crew distances | [#43](https://github.com/Stari89/izi-crawler/issues/43) | Not started | |
| 7 | SOS | [#44](https://github.com/Stari89/izi-crawler/issues/44) | Not started | |
| 8 | Routes and planning a crawl | [#45](https://github.com/Stari89/izi-crawler/issues/45) | Not started | |
| 9 | Observers | [#46](https://github.com/Stari89/izi-crawler/issues/46) | Not started | |
| 10 | Past crawl and montage | [#47](https://github.com/Stari89/izi-crawler/issues/47) | Not started | |
| 11 | Sign-in and accounts | [#48](https://github.com/Stari89/izi-crawler/issues/48) | Not started | |
| 12 | Venue search and public routes | [#49](https://github.com/Stari89/izi-crawler/issues/49) | Not started | |

Why this order:

- Feature 1 is the smallest one that needs the device database, the outbox and the change feed, so the storage and sync foundation is built with it.
- Sign-in is late on purpose: the app must be complete without it. It may move earlier once people other than Damjan use beta, because until then a tester's crawls live on one phone only.
- Routes do not need the map provider, so feature 8 may move before feature 6 if that decision ([#56](https://github.com/Stari89/izi-crawler/issues/56)) is not made in time.
- Venue search and public routes wait for the venue data source ([#55](https://github.com/Stari89/izi-crawler/issues/55)).

Before feature 1 is built: the throwaway browser test of SQLite, the first slice in [#38](https://github.com/Stari89/izi-crawler/issues/38).

## Done before the features

The steps that came first, in order:

1. ~~Bring the repo into this folder~~ (done: this folder is the repo clone).
2. ~~Move the legacy code to `legacy/`~~ (done on `chore/move-legacy`).
3. ~~**Check the mini PC (read-only):** the OS, CPU and RAM, disk, whether Docker and Docker Compose are installed, which containers and ports are in use.~~ (done)
4. ~~**Scaffold the monorepo:** workspaces `apps/mobile` (Expo), `apps/api` (NestJS) and `packages/shared` (shared TypeScript types). Use the current stable versions, and check them at that point rather than reusing the legacy versions.~~ (done)
5. ~~**Docker Compose:** a dev compose file for local development, and a deploy compose file for staging and beta on the mini PC~~ (done; the worker gets added with the features that need it).
6. ~~**Staging and beta on the mini PC and the Android builder**~~ (done: plans 3, 4 and 5). The detailed design and plans live locally in git-ignored `docs/superpowers/` on Damjan's PC. A session without them should ask him.
7. ~~**Navigation skeleton:** every screen in `docs/screens.md` as a real Expo Router route with real navigation (both bottom bars, the sheets, the links from outside the app) and fixed sample content. No API calls, no UI library, unstyled.~~ (done; links from outside the app are still to do)
8. ~~**Visual design session:** the UI library, colours and fonts.~~ (done: tokens, `src/components/ui` and `/dev/components`)
9. ~~**Restyle the screens** with the base components (including swapping `TabBarWithMiddleButton` for `TabBar`).~~ (done: the pilot and flows 1 to 6, every screen)
10. **Build the features:** the table above.

What each step left behind, as it was written at the time:

- The spec is done (`docs/spec.md`). The mini PC host foundation (Docker, NAS backup mount, Caddy serving izi-crawler.dko.si) is in place, and `deploy/` holds the Caddy site and placeholder page.
- The monorepo scaffold is done: `apps/api` (NestJS 12, TypeORM, `/health`), `apps/mobile` (Expo, health screen, variants) and `packages/shared`, with local Postgres+PostGIS and Garage in `docker-compose.dev.yml`. `README.md` has the setup steps.
- CI, the staging deploy and the status page are done (plan 3). CI builds the API image to GHCR. "Deploy to staging" is a manual workflow that runs on a self-hosted runner on the mini PC and deploys `main`, a `sha-` tag or a `vX.Y.Z` tag. Staging is live at `api.staging.izi-crawler.dko.si`, the status page is at izi-crawler.dko.si, and failed deploys alert Discord. `README.md` has the deploy section.
- Beta, backups and alerts are done (plan 4). Beta runs released versions (`vX.Y.Z`, first release `v0.1.0`) at `api.beta.izi-crawler.dko.si`; a deploy runs the version picked in "Use workflow from" (main or a release tag). Beta is backed up nightly to the NAS with a monthly restore test, a health check alerts Discord, and host files are installed with `sudo /srv/izi-crawler/deploy/host/install.sh` after a staging deploy. `deploy/README.md` has the details.
- The Android builder (plan 5) is done: a manual "Build Android" workflow builds staging/beta APKs on the mini PC and lists them on the status page as `izi-crawler-<profile>-<version>-b<build>.apk`, where the build number is the version code. Staging builds are verified on a phone, including an in-place upgrade. The beta build is untested until the next release tag. `deploy/README.md` has the setup and the keystore restore.
- **The infrastructure is done.** The next step is the features.
- iOS builder (18 Dec 2026): a borrowed Mac Mini (host details in `CLAUDE.local.md`, same shared-tmux rule as the mini PC) is a second self-hosted runner (label `mac`). "Build iOS" makes unsigned simulator builds; there is no Apple Developer account yet, and signing plus TestFlight come when Damjan buys one. The Mac is on loan, so nothing may depend on it. `deploy/README.md` ("iOS builds") has the setup and removal.
- The screens are designed (11 Dec 2026): `docs/screens.md` and the clickable prototype. The spec is at v0.16, with routes, chat, the Crew tab and heading home added.
- The navigation skeleton is done (11 Dec 2026): every screen in `docs/screens.md` is an Expo Router route in `apps/mobile/src/app/` with fixed sample content from `src/sample/`, no API calls and no styling. The app opens at Welcome. `/dev` lists every route (`src/dev/screen-list.ts`, linked from Welcome and Profile); the health screen is at Dev → API health (`/dev/health`). One variant per screen. Links from outside the app are not built. The web app runs locally and has a deploy (since 20 Dec 2026, see below).
- Visual design is done (18 Dec 2026): Uniwind on the React Native Reusables setup (components hand-written), dark only. Tokens are in `apps/mobile/global.css` and `src/theme/tokens.ts`; the base components (Text, Button, Card, GradientCard, ListRow, Pill, Badge, SosPill, LiveDot, Skeleton, Avatar, TabBar, SheetRow, Sunset, TextField, LinkLine, Divider, GradientText, GradientIcon, Switch) are in `src/components/ui/`; `/dev/components` shows them all. Fonts are Unbounded, Inter and JetBrains Mono. The spec is at v0.17, and `docs/screens.md` has the loading rules.
- The restyle is done (19 Dec 2026). The pilot is done: the dark frame, Home, the plus sheet (draws its own grab handle and fits its content), the bottom bars, and the crawl's title row, crew strip and Map tab. Flow 1 (entry and joining: Welcome, Sign in, Join, "Who are you?", Location, Invite) is done too; Welcome has "Continue without an account", and `TextField`, `LinkLine` and `Divider` joined the base components. Flow 2 (the crawl's tabs) is done as well: the Stops timeline, Chat, Crew and Heading home; the message box sits above the round button, `Avatar` joined the base components, and "Crawl settings" on the Crew tab is a gear button. Flow 3 (checking in) is done too: Check in, Pick a place, Stop and Crawl settings; `CardRows` and `MapPinMarker` are shared pieces outside `ui/`, and `TextField` takes a leading icon. Flow 4 (routes and planning) is done as well: Routes with its three sub-tabs, Route, Share a route, Plan a crawl, Choose a route, and the Planned crawl with its settings; `OptionRow`, `SettingsRows`, `ObserverPermissions`, `SegmentedTabs` and `RouteRow` are shared pieces outside `ui/`, and `AppHeader` takes `headerRight`. Flow 5 (SOS) is done too: the three SOS screens (the round hold-to-send button with its ring, "SOS sent" and the receiver's red card), the red banner under the three headers (`AppHeader`, `CrawlTitleRow` for members only, and `HomeHeader`), the red gradient for all SOS red, the sample SOS switch on Dev, and the sender lock that leaves "SOS sent" as the only screen until the SOS ends; `SosBanner`, `SosHoldButton` and `SosLock` are shared pieces outside `ui/`, and `SosFill` is in `ui/`. Flow 6 (the rest) is done too: the Montage on the dark background with the Welcome glow, the Past crawl, Profile, Not found, the Dev list and API health; `NumberedStops` (the numbered timeline of the Planned crawl and the Past crawl) is a shared piece outside `ui/`. Every screen is restyled. Bold text uses `fontFamily` (`fonts.bodySemibold`, `fonts.bodyBold`), never `fontWeight`: iOS ignores it for the custom fonts.
- The app runs in a browser locally (20 Dec 2026): `npm run dev:web`, the same screens as Android and iOS from one codebase, checked by a Playwright smoke test.
- The web has a Docker image, a CI job and a deploy (20 Dec 2026): `apps/mobile/Dockerfile` (the export served by Caddy), the `web-image` CI job (builds, smoke-tests with `scripts/web-image-smoke.sh`, pushes `ghcr.io/stari89/izi-crawler-web` at the API's tags) and a `web` service in `deploy/compose.yml`. Staging and beta are set up to serve the web: staging.izi-crawler.dko.si and beta.izi-crawler.dko.si, with `noindex`, a web line on the status page and health alerts. One deploy runs the API and the web at one tag, and stops before the migration, with nothing changed, if the two images are not the same build. The first staging deploy of this version installs the web there, followed once by `sudo /srv/izi-crawler/deploy/host/install.sh` (the web's health alerts start only then); beta gets its web with the next release tag. `deploy/README.md` has the details. The API allows the web's origins (`CORS_ORIGINS`), and Dev → API health calls the API on the web. Still to do for the web: the member-only rules, links from outside, the observer view and link previews; the plus sheet needs dialog semantics and a focus trap before strangers use the site; the header's back fallback is always Crawls (Sign in and Join loaded directly would want Welcome), to settle with the member-only rules.
- Optional sign-in and offline are decided (21 Dec 2026), in the docs only: the spec is at v0.18 and `docs/screens.md` at v0.2. Nobody needs an account (it adds sync between devices and a backup), a member's own actions work with no connection and are sent later, and the web is the same app as the phones (the observer-only rule is added later). The storage and sync design is local: `docs/superpowers/specs/2026-12-21-device-storage-and-sync-design.md`. **The app lags behind these docs:** it still opens at Welcome with "Continue without an account", has a guest Profile and no photo on "Who are you?", and shows none of the no-connection states. Those screens change with the first feature, not on their own.
- Screenshots, web lane (21 Dec 2026): `npm run screenshots` starts a "Screenshots" run that shoots every Dev-list screen of the pushed branch at seven browser window sizes and publishes a page per branch at izi-crawler.dko.si/screenshots/; branch code runs only in fenced containers on the mini PC. Android and iOS lanes are the next two plans. `deploy/README.md` ("Screenshots") has the details.
- Joining by approval and the admins are decided (21 Dec 2026), in the docs only: the spec is at v0.19 and `docs/screens.md` at v0.3. Nobody joins straight from an invite: joining sends a request that an admin answers, or any member when the crawl's "Who lets people in" says so. A crawl can have several equal admins, and a member can become one when every admin has been silent for 30 minutes and none answers in 10. An admin can remove a member; someone who left keeps the crawl and gets the montage, someone who was removed gets neither. The author and the admins can remove a chat message. This settled [#51](https://github.com/Stari89/izi-crawler/issues/51). It is built with feature 2 ([#39](https://github.com/Stari89/izi-crawler/issues/39)), and removing a message with feature 4 ([#41](https://github.com/Stari89/izi-crawler/issues/41)).
- The same place checked in twice is decided (21 Dec 2026), in the docs only: the spec is at v0.20 and `docs/screens.md` at v0.4. Two members who check in at one place without knowing about each other make two stops; the app never merges by itself. The later stop gets the hint "Same place as <name>?", and the member who checked in or an admin can merge the two, undo the merge, or say it is a different place. This settled [#54](https://github.com/Stari89/izi-crawler/issues/54) and is built with feature 3 ([#40](https://github.com/Stari89/izi-crawler/issues/40)).
