# Screenshots image: Playwright with Chromium, plus the tools in deploy/screenshots.
# Build from the repo root:
#   docker build -f deploy/screenshots/Dockerfile --build-arg UID=$(id -u) --build-arg GID=$(id -g) \
#     -t izi-crawler-screenshots:local .
# Versions looked up 2026-12-21:
#   The official Playwright image for exactly the version in deploy/screenshots/package.json (1.66.1, the
#   same major.minor as @playwright/test in apps/mobile). It ships Node 26.15.1 (the repo pins 26) and
#   Chromium with its system packages, so no apt or `playwright install` step is needed.
# Keep the tag in step with the playwright version in deploy/screenshots/package.json.
ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble
FROM ${PLAYWRIGHT_IMAGE}

ARG UID=1000
ARG GID=1000

# ping, for check-fence.sh's ICMP probe. It runs without capabilities: Docker opens ICMP echo sockets to
# every user in a container (net.ipv4.ping_group_range). Its file capability goes: a container with all
# capabilities dropped could not even start a binary that carries one. setcap -r fails when there is none
# to remove; the build fails if one is left.
RUN apt-get update \
    && apt-get install -y --no-install-recommends iputils-ping \
    && rm -rf /var/lib/apt/lists/* \
    && (setcap -r /usr/bin/ping 2>/dev/null || true) \
    && test -z "$(getcap /usr/bin/ping)"

# The image's own users hold 1000 or nearby; drop them so any UID/GID (including 1000) works.
RUN (userdel -r ubuntu 2>/dev/null || true) \
    && (userdel -r pwuser 2>/dev/null || true) \
    && (groupdel ubuntu 2>/dev/null || true) \
    && (groupdel pwuser 2>/dev/null || true) \
    && groupadd -o -g "${GID}" shooter \
    && useradd -o -m -u "${UID}" -g "${GID}" -s /bin/bash -d /home/shooter shooter \
    && mkdir -p /tools /work /cache \
    && chown shooter:shooter /tools /work /cache

USER shooter
ENV HOME=/home/shooter
WORKDIR /tools

COPY --chown=shooter:shooter deploy/screenshots/package.json deploy/screenshots/package-lock.json ./
# The browsers are already in the image (PLAYWRIGHT_BROWSERS_PATH); skip any download.
RUN PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --omit=dev

COPY --chown=shooter:shooter deploy/screenshots/ ./
COPY --chown=shooter:shooter apps/mobile/e2e/serve.mjs ./serve.mjs

WORKDIR /work
