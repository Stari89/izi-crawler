# Build context: the repo root.
#   docker build -f apps/mobile/Dockerfile --build-arg APP_VERSION=1.2.3 -t izi-web .
# The web app: the Expo web export, served by Caddy on port 8080. Nothing about an environment is
# built in (EXPO_PUBLIC_API_URL is never set; the page finds its API from its own hostname), so
# the same image runs in every environment.
ARG NODE_IMAGE=node:26.14-trixie-slim
ARG CADDY_IMAGE=caddy:2.11.9-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
# npm validates the lockfile against every workspace, so the API manifest must be present, but
# its dependency tree is not installed (-w limits the install).
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
COPY packages/shared/tsconfig.json packages/shared/
COPY packages/shared/src packages/shared/src
# Builds packages/shared through its prepare script.
RUN npm ci -w @izi-crawler/mobile -w @izi-crawler/shared --include-workspace-root
COPY apps/mobile apps/mobile
WORKDIR /app/apps/mobile
RUN npx expo export --platform web
# After the export, so a new version reuses the exported layer.
ARG APP_VERSION=dev
RUN node -e 'require("node:fs").writeFileSync("dist/version.json", JSON.stringify({ version: process.argv[1] }))' "$APP_VERSION"

FROM ${CADDY_IMAGE} AS runtime
LABEL org.opencontainers.image.source="https://github.com/Stari89/izi-crawler"
COPY apps/mobile/docker/Caddyfile /etc/caddy/Caddyfile
RUN caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
COPY --from=build /app/apps/mobile/dist /srv
# Caddy keeps its state in /config and /data (XDG_CONFIG_HOME and XDG_DATA_HOME in the base image).
RUN addgroup -S web && adduser -S -G web -H -s /sbin/nologin web \
    && mkdir -p /config /data && chown -R web:web /config /data
USER web
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/version.json || exit 1
# The base image's command runs /etc/caddy/Caddyfile.
