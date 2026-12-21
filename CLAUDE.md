# Izi Crawler

A pub crawl app. This is a fresh rewrite in the existing repo, github.com/Stari89/izi-crawler.

**Read `docs/spec.md` before anything else.** It holds every product and technology decision made so far. Follow it, and don't reopen settled decisions unless Damjan raises them. `docs/screens.md` describes every screen, and `docs/prototype/screens.html` is a clickable wireframe of them (open it in a browser). Keep all three in step when the design changes.

## Working with Damjan

- Be direct and terse. No hedging, no long recaps.
- Ask only when a decision is his to make; otherwise make the reasonable call and say what you chose.
- **Mini PC commands always go through the shared tmux session**, so Damjan sees them live in PuTTY: `ssh <MINI_PC> 'tmux send-keys -t shared "<cmd>" Enter'`, then read the output with `tmux capture-pane -p -t shared`. Never run commands over a separate SSH session, not even read-only ones. If the `shared` session doesn't exist, ask him to start it (`tmux new -s shared`). He types sudo passwords in PuTTY.
- Get his OK before anything on the mini PC that is hard to undo: installing system packages, changing firewall or network settings, deleting data, or touching services that already run there.

## Current state

`docs/roadmap.md` holds the order of the features, what is done, and the history of the steps before the features. Read it after the spec.

- **The infrastructure is done:** the monorepo (`apps/api`, `apps/mobile`, `packages/shared`), CI, staging and beta on the mini PC with backups and alerts, the Android builder, the iOS simulator builder on a borrowed Mac, and the web image with its deploy. `README.md` and `deploy/README.md` have the details.
- **The app is a styled skeleton:** every screen in `docs/screens.md` is an Expo Router route in `apps/mobile/src/app/` with fixed sample content from `src/sample/`, built from the base components in `src/components/ui/` (`/dev/components` shows them), on Android, iOS and the web. It makes no API calls except Dev → API health. `/dev` lists every route.
- **The docs are ahead of the app** (21 Dec 2026, spec v0.18, `docs/screens.md` v0.2): nobody needs an account, a member's own actions work with no connection, and the web is the same app as the phones. The app still opens at Welcome with "Continue without an account", has a guest Profile and no photo on "Who are you?", and shows none of the no-connection states. Those screens change with feature 1, not on their own. The storage and sync design is local: `docs/superpowers/specs/2026-12-21-device-storage-and-sync-design.md`.
- **Next: feature 1 on the roadmap.** It brings the device database and the sync with it. Before building that, run the throwaway browser test the storage design lists as its first step.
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

## Tracking

- **`docs/roadmap.md`** has the order of the features and their status. Update it in the same PR as the work.
- **Each feature is one GitHub issue** (label `feature`) with a checklist of its slices. A PR says which feature it belongs to ("Part of #38"); tick the slice when the PR merges, and close the issue when the list is done. The slices are settled in the feature's design round.
- **Loose ends are GitHub issues,** labelled `decision` (something to decide), `gap` (a known gap, accepted for now) or `bug`. Do not add open lists to the docs or to this file: open an issue and link it.
- The detailed designs and plans stay local in git-ignored `docs/superpowers/` on Damjan's PC. A session without them should ask him.

## Conventions

- `apps/api` is ESM (NestJS 12): relative imports end in `.js`, and tests run on Vitest (`vi.fn()`, not `jest.fn()`).
- Every backend service runs in Docker. The same images run in staging, beta and production (local development runs the API from source).
- Keep the design provider-agnostic where the spec says so: venue data, sign-in providers and object storage.
- Observer permissions are a list of data kinds, filtered on the server. A hidden kind must never reach an observer's client.
- `apps/mobile`: `npm run typecheck -w @izi-crawler/mobile` runs `expo customize tsconfig.json && tsc --noEmit`; the first half regenerates the git-ignored typed-route files. CI runs it after lint.
- `apps/mobile`: tests never live under `src/app/` (Expo Router would treat them as routes); they sit next to the code they test (components and sample data) or in `src/test/` (the flows through the routes). `src/test/screen-list.test.ts` fails when a route file has no dev-list entry. Presses in tests are async: `await fireEvent.press(...)`.
- The root `package.json` has `"overrides": { "react": "19.3.0" }` to keep one React copy in the workspace (Expo pins React exactly). Bump it by hand when Expo's React version changes. `react-dom` is installed and pinned to the same version as React; bump both together.
- `apps/mobile`: colours and fonts come from the tokens (`global.css` classes, or `src/theme/tokens.ts` where a raw value is needed); never hard-code them. SOS red is a gradient (`SosFill`, `sosGradient`); the flat `colors.sos` is for map pins, thin outlines and dots; both are for SOS only.
- `apps/mobile`: `src/test/dark-frame.test.ts` fails, per file (not per style), on a `react-native` `Text` import, a `react-native` `Switch` import, a `react-native` `Button` import, a border width with no border colour anywhere in the file, a hex colour or `fontWeight`, in the `.tsx` files under `src/app` and `src/components` outside `src/components/ui/`. It checks hex colours only, not other colour formats.
- `apps/mobile` web: `app.config.ts` has a `web` block (Metro, single-page output) and `public/index.html` is the page. Every screen and component is one file for Android, iOS and the web. A `.web.tsx` file is allowed only for a small component that cannot be built in a browser the native way, and Damjan approves each one. The only one: `src/components/ui/gradient-text.web.tsx` (native uses a masked view, the web CSS `background-clip: text`).
- `apps/mobile` web: other web-only fixes are made in place behind `isWeb` from `src/theme/platform.ts` and must not change what the phones run. That file also has `hiddenFromScreenReaders`, `webAriaState` (toggle state for the browser, next to every `accessibilityState`) and `webKeyActivation` (Space on switches, radios and tabs, Enter on links): a new pressable with those roles uses them.
- `apps/mobile`: screens go back with `goBack(fallback)` from `src/navigation/go-back.ts`, never `router.back()`: on the web a directly loaded page has nothing to go back to and goes to the fallback.
- `apps/mobile` web: on the web the plus sheet is a transparent modal that `src/app/new.tsx` draws itself (backdrop and sheet). It and "Choose a route" use `unstable_requiredScreensBelow` in `src/app/_layout.tsx`, so a directly loaded page has a screen beneath. It is an unstable API: check it on Expo upgrades. "SOS sent" blocks the browser's back with a marked history entry; it stops the browser's own Back button once only (a second press leaves; browsers skip entries a page adds without a click), and after a reload of that screen one back press does nothing (known gaps, noted in the file). Unknown URLs show Not found (`src/app/+not-found.tsx`), on the phones too.
- `apps/mobile`: the browser smoke test is Playwright, in `e2e/`, and is not part of `npm test` (Jest stays native-only; `@testing-library/react-native` cannot run under the web preset). It opens every dev-list route and fails on any page error or console error or warning; nothing may be stubbed, filtered or allow-listed there. It needs the local API running (`npm run dev:infra`, `npm run db:migrate`, `npm run dev:api`): `e2e/global-setup.ts` stops it with what to do when the API does not answer or does not allow the page's origin. `npm run test:web` exports the site and tests it (it misses development-only warnings; CI runs the same tests against the built image, in `web-image`); `npm run test:web:dev` tests the running dev server, so start `npm run dev:web` first. `scripts/web-image-smoke.sh <image> [version]` tests a built web image and also needs the API.
- `apps/mobile`: accents on icons and text links use `GradientIcon` and `GradientText` (or `LinkLine`), never plain orange; a focused text field and a selected option (`OptionRow`) both get the sunset gradient border, and orange stays for `LiveDot`, the scanner, the skeleton shimmer and the Welcome glow. Destructive actions are plain text with a muted icon: no pink or red text. Toggles use our `Switch` from `src/components/ui/`, never the `react-native` one. Pushed screens get `AppHeader` from the root layout.
- `apps/mobile` web: the API address comes from `resolveApiUrl` in `src/api/api-url.ts`: `EXPO_PUBLIC_API_URL` if set, else for the page's host `localhost` or an IP address port 3000 on that host, else `api.<host>`. The web image never sets `EXPO_PUBLIC_API_URL` and is built once as the neutral `web` variant (`APP_VARIANT=web`, named "Izi Crawler", never an environment); `npm run dev:web` keeps the development name. Nothing about an environment may be baked into the image (the image smoke test greps for it).
- `CORS_ORIGINS` is the one list of browser origins the API allows (comma separated origins, validated at start; empty leaves CORS off). Local `.env` lists the web dev server and the smoke test's port (`.env.example`; `npm run dev:setup` adds a missing key to an existing `.env`); staging and beta get their web's origin from `deploy/scripts/lib.sh` (`env_default`). The later WebSocket gateway must use the same list.
- Screenshots: "Screenshots" is the one workflow that runs branch code on the hosts. It runs from `main` only (every job is guarded), the branch is its `ref` input (`npm run screenshots` from the pushed branch; `-- -f only=<text>` for a few screens), and branch code runs only in containers on the fenced `izi-screenshots` network or with no network at all. `deploy/screenshots/run-in-container.sh` is the only place that starts them: never start a container with branch code any other way, and never mount `/srv/izi-crawler`, the Docker socket or a secret into one. The branch checkout is always mounted read-only (git runs on the host in its `.git`); a step that must write copies the source without `.git` into its work folder. Only the web lane exists so far; Android and iOS lanes come in the next two plans.
- Screenshots: the window sizes are in `deploy/screenshots/devices.json` (from `main`, not from the branch: a new size is a PR to `main`). `deploy/screenshots` has its own `package.json` and lockfile and is not a workspace: run `npm ci` there, then `npm run test:screenshots` from the root (the bash tests are listed in the `deploy-scripts` job). The dev-list loader replaces `react` with a stand-in and fails on any other package the dev list imports: keep `src/dev/screen-list.ts` free of packages, or add a stand-in on `main` (`deploy/screenshots/lib/ts-loader.mjs`). `deploy/README.md` ("Screenshots") has the fence, the host file and what to do when a run fails.
- A new script that is run by path (a `.sh`, a host entry point) must be committed with the executable bit; on Windows set it with `git update-index --chmod=+x <file>` (Git for Windows records files as 644 otherwise).
- Branch names are `<type>/<short-kebab-description>`, branched from `main`. The only types are `feature/` (product features from the spec), `bug/` (fixes) and `chore/` (everything else: infrastructure, CI, tooling, dependencies, refactors, docs). A finished branch gets a PR; never push to `main`.
