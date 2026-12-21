#!/usr/bin/env bash
# shellcheck disable=SC2016 # the single-quoted $names are jq variables, not shell ones
# Tests deploy/caddy/izi-crawler.caddy: adapts it with the real Caddy (in Docker) and checks the JSON
# routes with jq. Needs Docker and jq. Never touches the host's Caddy.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CADDY_DIR="$(cd "$HERE/.." && pwd)"
# Git Bash on Windows: a Windows-style path for the bind mount, and no path rewriting of the
# arguments (it would turn the /web/... and /c/... arguments into Windows paths).
if pwd -W >/dev/null 2>&1; then CADDY_DIR="$(cd "$CADDY_DIR" && pwd -W)"; fi
export MSYS_NO_PATHCONV=1

json="$(docker run --rm -v "$CADDY_DIR:/c:ro" caddy:2.11 \
  caddy adapt --config /c/izi-crawler.caddy --adapter caddyfile)" || {
  echo "FAIL - caddy adapt failed" >&2
  exit 1
}

fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1" >&2; fails=$((fails + 1)); }
check() { # check <description> <jq filter that must output true> [jq args...]
  local d="$1" f="$2"
  shift 2
  if [ "$(printf '%s' "$json" | jq "$@" "$f")" = "true" ]; then pass "$d"; else fail "$d"; fi
}

# The top-level route of one site (matched by exact host), across every server.
site='def site($h): [.apps.http.servers[].routes[] | select(any(.match[]?.host[]?; . == $h))];'
# Every upstream a route (or subtree) dials.
dials='def dials: [.. | objects | select(.handler? == "reverse_proxy") | .upstreams[]?.dial];'
# The subroute entry matching one exact path inside a site.
pathroute='def pathroute($p): [.. | objects | select(.match? and any(.match[]?.path[]?; . == $p))];'
noindex='def noindex: any(.. | objects | select(.handler? == "headers") | .response.set["X-Robots-Tag"]?; . == ["noindex"]);'

for pair in staging:8100 beta:8200; do
  env="${pair%%:*}"
  port="${pair##*:}"
  host="$env.izi-crawler.dko.si"
  check "$host: exactly one site" "$site"' site($h) | length == 1' --arg h "$host"
  check "$host: proxies to 127.0.0.1:$port only" "$site$dials"' site($h)[0] | dials == [$d]' \
    --arg h "$host" --arg d "127.0.0.1:$port"
  check "$host: sends X-Robots-Tag noindex" "$site$noindex"' site($h)[0] | noindex' --arg h "$host"

  check "izi-crawler.dko.si /web/$env: one route" "$site$pathroute"' site("izi-crawler.dko.si")[0] | pathroute($p) | length == 1' \
    --arg p "/web/$env"
  check "izi-crawler.dko.si /web/$env: rewrites to /version.json" \
    "$site$pathroute"' site("izi-crawler.dko.si")[0] | pathroute($p)[0] | [.. | objects | select(.handler? == "rewrite") | .uri] == ["/version.json"]' \
    --arg p "/web/$env"
  check "izi-crawler.dko.si /web/$env: proxies to 127.0.0.1:$port" \
    "$site$pathroute$dials"' site("izi-crawler.dko.si")[0] | pathroute($p)[0] | dials == [$d]' \
    --arg p "/web/$env" --arg d "127.0.0.1:$port"
done

for pair in api.staging:3100 api.beta:3200 s3.staging:9100 s3.beta:9200; do
  host="${pair%%:*}.izi-crawler.dko.si"
  port="${pair##*:}"
  check "$host: still proxies to 127.0.0.1:$port" "$site$dials"' site($h) | length == 1 and (.[0] | dials == [$d])' \
    --arg h "$host" --arg d "127.0.0.1:$port"
done

for pair in staging:3100 beta:3200; do
  env="${pair%%:*}"
  port="${pair##*:}"
  check "izi-crawler.dko.si /health/$env: still proxies to 127.0.0.1:$port" \
    "$site$pathroute$dials"' site("izi-crawler.dko.si")[0] | pathroute($p) | length == 1 and (.[0] | dials == [$d])' \
    --arg p "/health/$env" --arg d "127.0.0.1:$port"
done

# Files whose names stay the same from build to build are revalidated, so a new one shows at once.
for p in '/apk/*' '/screenshots/*'; do
  check "izi-crawler.dko.si $p: Cache-Control no-cache" \
    "$site$pathroute"' site("izi-crawler.dko.si")[0] | [pathroute($p)[] | .handle[]? | select(.handler == "headers") | .response.set["Cache-Control"]?] | any(. == ["no-cache"])' \
    --arg p "$p"
done

check "izi-crawler.dko.si: does not send noindex" "$site$noindex"' site("izi-crawler.dko.si")[0] | noindex | not'

echo
if [ "$fails" -ne 0 ]; then
  echo "$fails check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
