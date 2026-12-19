# Izi Crawler

A pub crawl app. This is a fresh rewrite in the existing repo, github.com/Stari89/izi-crawler.

**Read `docs/spec.md` before anything else.** It holds every product and technology decision made so far. Follow it, and don't reopen settled decisions unless Damjan raises them. `docs/screens.md` describes every screen, and `docs/prototype/screens.html` is a clickable wireframe of them (open it in a browser). Keep all three in step when the design changes.

## Working with Damjan

- Be direct and terse. No hedging, no long recaps.
- Ask only when a decision is his to make; otherwise make the reasonable call and say what you chose.
- **Mini PC commands always go through the shared tmux session**, so Damjan sees them live in PuTTY: `ssh <MINI_PC> 'tmux send-keys -t shared "<cmd>" Enter'`, then read the output with `tmux capture-pane -p -t shared`. Never run commands over a separate SSH session, not even read-only ones. If the `shared` session doesn't exist, ask him to start it (`tmux new -s shared`). He types sudo passwords in PuTTY.
- Get his OK before anything on the mini PC that is hard to undo: installing system packages, changing firewall or network settings, deleting data, or touching services that already run there.

## Current state (6 Dec 2026, infrastructure done)

- The spec is done (`docs/spec.md`). The mini PC host foundation (Docker, NAS backup mount, Caddy serving izi-crawler.dko.si) is in place, and `deploy/` holds the Caddy site and placeholder page.
- The monorepo scaffold is done: `apps/api` (NestJS 12, TypeORM, `/health`), `apps/mobile` (Expo, health screen, variants) and `packages/shared`, with local Postgres+PostGIS and Garage in `docker-compose.dev.yml`. `README.md` has the setup steps.
- CI, the staging deploy and the status page are done (plan 3). CI builds the API image to GHCR. "Deploy to staging" is a manual workflow that runs on a self-hosted runner on the mini PC and deploys `main`, a `sha-` tag or a `vX.Y.Z` tag. Staging is live at `api.staging.izi-crawler.dko.si`, the status page is at izi-crawler.dko.si, and failed deploys alert Discord. `README.md` has the deploy section.
- Beta, backups and alerts are done (plan 4). Beta runs released versions (`vX.Y.Z`, first release `v0.1.0`) at `api.beta.izi-crawler.dko.si`; a deploy runs the version picked in "Use workflow from" (main or a release tag). Beta is backed up nightly to the NAS with a monthly restore test, a health check alerts Discord, and host files are installed with `sudo /srv/izi-crawler/deploy/host/install.sh` after a staging deploy. `deploy/README.md` has the details.
- The Android builder (plan 5) is done: a manual "Build Android" workflow builds staging/beta APKs on the mini PC and lists them on the status page as `izi-crawler-<profile>-<version>-b<build>.apk`, where the build number is the version code. Staging builds are verified on a phone, including an in-place upgrade. The beta build is untested until the next release tag. `deploy/README.md` has the setup and the keystore restore.
- **The infrastructure is done.** The next step is the features.
- iOS builder (18 Dec 2026): a borrowed Mac Mini (host details in `CLAUDE.local.md`, same shared-tmux rule as the mini PC) is a second self-hosted runner (label `mac`). "Build iOS" makes unsigned simulator builds; there is no Apple Developer account yet, and signing plus TestFlight come when Damjan buys one. The Mac is on loan, so nothing may depend on it. `deploy/README.md` ("iOS builds") has the setup and removal.
- The screens are designed (11 Dec 2026): `docs/screens.md` and the clickable prototype. The spec is at v0.16, with routes, chat, the Crew tab and heading home added.
- The navigation skeleton is done (11 Dec 2026): every screen in `docs/screens.md` is an Expo Router route in `apps/mobile/src/app/` with fixed sample content from `src/sample/`, no API calls and no styling. The app opens at Welcome. `/dev` lists every route (`src/dev/screen-list.ts`, linked from Welcome and Profile); the health screen is at Dev → API health (`/dev/health`). One variant per screen. Links from outside the app are not built. The web app is not built.
- Visual design is done (18 Dec 2026): Uniwind on the React Native Reusables setup (components hand-written), dark only. Tokens are in `apps/mobile/global.css` and `src/theme/tokens.ts`; the base components (Text, Button, Card, GradientCard, ListRow, Pill, Badge, SosPill, LiveDot, Skeleton, Avatar, TabBar, SheetRow, Sunset, TextField, LinkLine, Divider, GradientText, GradientIcon, Switch) are in `src/components/ui/`; `/dev/components` shows them all. Fonts are Unbounded, Inter and JetBrains Mono. The spec is at v0.17, and `docs/screens.md` has the loading rules.
- The restyle is under way (19 Dec 2026). The pilot is done: the dark frame, Home, the plus sheet (draws its own grab handle and fits its content), the bottom bars, and the crawl's title row, crew strip and Map tab. Flow 1 (entry and joining: Welcome, Sign in, Join, "Who are you?", Location, Invite) is done too; Welcome has "Continue without an account", and `TextField`, `LinkLine` and `Divider` joined the base components. Flow 2 (the crawl's tabs) is done as well: the Stops timeline, Chat, Crew and Heading home; the message box sits above the round button, `Avatar` joined the base components, and "Crawl settings" on the Crew tab is a gear button. Flow 3 (checking in) is done too: Check in, Pick a place, Stop and Crawl settings; `CardRows` and `MapPinMarker` are shared pieces outside `ui/`, and `TextField` takes a leading icon. Flow 4 (routes and planning) is done as well: Routes with its three sub-tabs, Route, Share a route, Plan a crawl, Choose a route, and the Planned crawl with its settings; `OptionRow`, `SettingsRows`, `ObserverPermissions`, `SegmentedTabs` and `RouteRow` are shared pieces outside `ui/`, and `AppHeader` takes `headerRight`. Flow 5 (SOS) is done too: the three SOS screens (the round hold-to-send button with its ring, "SOS sent" and the receiver's red card), the red banner under the three headers (`AppHeader`, `CrawlTitleRow` for members only, and `HomeHeader`), the red gradient for all SOS red, the sample SOS switch on Dev, and the sender lock that leaves "SOS sent" as the only screen until the SOS ends; `SosBanner`, `SosHoldButton` and `SosLock` are shared pieces outside `ui/`, and `SosFill` is in `ui/`. Every screen outside those has the dark frame and token colours but keeps its plain layout; the flows follow one PR each, in the order of the design. Bold text uses `fontFamily` (`fonts.bodySemibold`, `fonts.bodyBold`), never `fontWeight`: iOS ignores it for the custom fonts.
- The legacy code is under `legacy/` (moved with `git mv` on branch `chore/move-legacy`), last changed May 2025. `legacy/CLAUDE.md` describes it.
  - `legacy/src/client-mobile-v1`: Expo 53 / React Native 0.79, expo-router, react-native-paper, react-native-maps.
  - `legacy/src/server-api-v1`: NestJS 10, TypeORM, MySQL, JWT, Swagger, nodemailer.
  - `legacy/src/index-v1`: a small landing page and build-artifacts page (PHP).
  - `legacy/src/docker-compose.yml` and `legacy/src/docker/`.
- The legacy API needs a `.env.development` file with secrets, which was never committed. Never commit secrets.

## Environments

- **Development PC:** Damjan's Windows PC, where this folder is.
- **Mini PC:** Ubuntu Server off-site (host details in the git-ignored `CLAUDE.local.md`), reached from the development PC over VPN and SSH. Runs staging and beta (see the infrastructure design). Production hosting gets chosen later, so nothing may depend on the mini PC.
- **Shared hosting at hitrost.net (dko.si):** not used for this project. It can't run Docker or PostgreSQL.

## Next steps, in order

1. ~~Bring the repo into this folder~~ (done: this folder is the repo clone).
2. ~~Move the legacy code to `legacy/`~~ (done on `chore/move-legacy`).
3. ~~**Check the mini PC (read-only):** the OS, CPU and RAM, disk, whether Docker and Docker Compose are installed, which containers and ports are in use.~~ (done)
4. ~~**Scaffold the monorepo:** workspaces `apps/mobile` (Expo), `apps/api` (NestJS) and `packages/shared` (shared TypeScript types). Use the current stable versions, and check them at that point rather than reusing the legacy versions.~~ (done)
5. ~~**Docker Compose:** a dev compose file for local development, and a deploy compose file for staging and beta on the mini PC~~ (done; the worker gets added with the features that need it).
6. ~~**Staging and beta on the mini PC and the Android builder**~~ (done: plans 3, 4 and 5). The detailed design and plans live locally in git-ignored `docs/superpowers/` on Damjan's PC. A session without them should ask him.
7. ~~**Navigation skeleton:** every screen in `docs/screens.md` as a real Expo Router route with real navigation (both bottom bars, the sheets, the links from outside the app) and fixed sample content. No API calls, no UI library, unstyled.~~ (done; links from outside the app are still to do)
8. ~~**Visual design session:** the UI library, colours and fonts.~~ (done: tokens, `src/components/ui` and `/dev/components`)
9. **Restyle the screens** with the base components (including swapping `TabBarWithMiddleButton` for `TabBar`). The pilot and flows 1 to 5 are done (the dark frame, Home, the plus sheet, the bottom bars, the crawl's title row and crew strip; entry and joining; the crawl's tabs; checking in; routes and planning; SOS); the other flows follow one PR each, in the order of the design.
10. **Build the features.** The spec's feature order predates routes, chat and the Crew tab, so agree the order with Damjan first.

## Conventions

- `apps/api` is ESM (NestJS 12): relative imports end in `.js`, and tests run on Vitest (`vi.fn()`, not `jest.fn()`).
- Every backend service runs in Docker. The same images run in staging, beta and production (local development runs the API from source).
- Keep the design provider-agnostic where the spec says so: venue data, sign-in providers and object storage.
- Observer permissions are a list of data kinds, filtered on the server. A hidden kind must never reach an observer's client.
- `apps/mobile`: `npm run typecheck -w @izi-crawler/mobile` runs `expo customize tsconfig.json && tsc --noEmit`; the first half regenerates the git-ignored typed-route files. CI runs it after lint.
- `apps/mobile`: tests never live under `src/app/` (Expo Router would treat them as routes); they sit next to the code they test (components and sample data) or in `src/test/` (the flows through the routes). `src/test/screen-list.test.ts` fails when a route file has no dev-list entry. Presses in tests are async: `await fireEvent.press(...)`.
- The root `package.json` has `"overrides": { "react": "19.3.0" }` to keep one React copy in the workspace (Expo pins React exactly). Bump it by hand when Expo's React version changes. `react-dom` is not installed; add it when the web app is built.
- `apps/mobile`: colours and fonts come from the tokens (`global.css` classes, or `src/theme/tokens.ts` where a raw value is needed); never hard-code them. SOS red is a gradient (`SosFill`, `sosGradient`); the flat `colors.sos` is for map pins, thin outlines and dots; both are for SOS only.
- `apps/mobile`: `src/test/dark-frame.test.ts` fails, per file (not per style), on a `react-native` `Text` import, a `react-native` `Switch` import, a border width with no border colour anywhere in the file, a hex colour or `fontWeight`, in the `.tsx` files under `src/app` and `src/components` outside `src/components/ui/`. It checks hex colours only, not other colour formats.
- `apps/mobile`: accents on icons and text links use `GradientIcon` and `GradientText` (or `LinkLine`), never plain orange; a focused text field and a selected option (`OptionRow`) both get the sunset gradient border, and orange stays for `LiveDot`, the scanner, the skeleton shimmer and the Welcome glow. Destructive actions are plain text with a muted icon: no pink or red text. Toggles use our `Switch` from `src/components/ui/`, never the `react-native` one. Pushed screens get `AppHeader` from the root layout.
- Branch names are `<type>/<short-kebab-description>`, branched from `main`. The only types are `feature/` (product features from the spec), `bug/` (fixes) and `chore/` (everything else: infrastructure, CI, tooling, dependencies, refactors, docs). A finished branch gets a PR; never push to `main`.
