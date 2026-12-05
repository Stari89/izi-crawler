# Build context: the repo root.
#   docker build -f apps/api/Dockerfile --build-arg APP_VERSION=1.2.3 -t izi-api .
ARG NODE_IMAGE=node:26.14-trixie-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
# npm validates the lockfile against every workspace, so the mobile manifest must be
# present, but its dependency tree is not installed (-w limits the install).
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
COPY packages/shared/tsconfig.json packages/shared/
COPY packages/shared/src packages/shared/src
# Builds packages/shared through its prepare script.
RUN npm ci -w @izi-crawler/api -w @izi-crawler/shared --include-workspace-root
COPY apps/api apps/api
RUN npm run build -w @izi-crawler/api

FROM ${NODE_IMAGE} AS runtime
LABEL org.opencontainers.image.source="https://github.com/Stari89/izi-crawler"
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION}
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
COPY packages/shared/package.json packages/shared/
RUN npm ci -w @izi-crawler/api -w @izi-crawler/shared --include-workspace-root --omit=dev --ignore-scripts \
    && rm -rf apps/mobile \
    && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
