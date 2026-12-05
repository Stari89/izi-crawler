#!/usr/bin/env bash
# Usage: notify-discord.sh <message>
# Posts {"content": <message>} to $DISCORD_WEBHOOK_URL. Never prints the URL: it reaches curl through a
# config on stdin (not argv), and curl's own output is discarded. A missing URL or a Discord outage
# only logs a warning and exits 0, so a notification never masks the failure it reports.
set -euo pipefail
# Tracing would expand the webhook URL into the trace; keep it off for this whole script.
{ set +x; } 2>/dev/null

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"

message="${1:-}"
if [ -z "$message" ]; then
  echo "usage: notify-discord.sh <message>" >&2
  exit 2
fi

if [ -z "${DISCORD_WEBHOOK_URL:-}" ]; then
  log "warning: DISCORD_WEBHOOK_URL is not set; skipping the notification"
  exit 0
fi

body="$(mktemp)"
trap 'rm -f "$body"' EXIT
jq -n --arg content "$message" '{content: $content, allowed_mentions: {parse: []}}' >"$body"

code="$(
  printf 'url = "%s"\n' "$DISCORD_WEBHOOK_URL" |
    curl -sS --config - --max-time 15 -X POST -H 'Content-Type: application/json' \
      --data-binary "@$body" -o /dev/null -w '%{http_code}' 2>/dev/null
)" || code="000"

case "$code" in
  2??) ;;
  *) log "warning: the Discord notification failed (HTTP $code)" ;;
esac
exit 0
