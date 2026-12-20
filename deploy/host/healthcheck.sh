#!/bin/bash
# Minute-by-minute health check and disk alerts, run by a systemd timer as the unprivileged gha-runner
# user (installed at /usr/local/lib/izi-crawler/healthcheck.sh next to lib.sh and notify-discord.sh).
# It runs unprivileged, so unlike the root scripts it reads the IZI_* overrides below (tests set them).
# It never exits non-zero for an unhealthy service or a full disk, only for its own bugs, so systemd
# does not flag the unit. Messages go out only on a change: the 5th consecutive failed check, the
# recovery, a disk crossing 80 %, and the backup share going missing.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Installed, lib.sh and notify-discord.sh sit next to this file; in the repo they are in ../scripts.
LIB_DIR="$SCRIPT_DIR"
[ -f "$LIB_DIR/lib.sh" ] || LIB_DIR="$SCRIPT_DIR/../scripts"
# shellcheck source-path=SCRIPTDIR/../scripts source=../scripts/lib.sh
. "$LIB_DIR/lib.sh"

IZI_ROOT="${IZI_ROOT:-/srv/izi-crawler}"
STATE_DIR="${IZI_STATE_DIR:-$IZI_ROOT/ops/state}"
DISK_MOUNTS="${IZI_DISK_MOUNTS:-/ /mnt/izi-backups}"
HEALTH_PORTS="${IZI_HEALTH_PORTS:-staging=3100 beta=3200}"
WEB_PORTS="${IZI_WEB_PORTS:-staging=8100 beta=8200}"
BACKUP_SHARE="${IZI_BACKUP_SHARE:-/mnt/izi-backups}"
DISK_LIMIT=80
FAIL_LIMIT=5

FS_TIMEOUT="${IZI_FS_TIMEOUT:-10}"

mkdir -p "$STATE_DIR"
# fd 9 is closed (9>&-) for every external command below: a child stuck on a dead NFS mount that timeout
# cannot kill would otherwise keep the lock held after this script exits and silence every later run.
# One run at a time: a manual run during the timer's run exits quietly instead of racing on the counters.
# (flock is part of util-linux on the host; it may be missing on a dev PC.)
if command -v flock >/dev/null 2>&1; then
  exec 9>"$STATE_DIR/healthcheck.lock"
  flock -n 9 || exit 0
fi

# notify <message>: IZI_NOTIFY (a command taking the message) or notify-discord.sh with the webhook
# read from the ops .env by grep. A failed notification is logged, never fatal.
notify() {
  if [ -n "${IZI_NOTIFY:-}" ]; then
    "$IZI_NOTIFY" "$1" 9>&- || log "warning: IZI_NOTIFY failed"
    return 0
  fi
  local url=""
  if [ -f "$IZI_ROOT/ops/.env" ]; then
    url="$(grep -m1 '^DISCORD_WEBHOOK_URL=' "$IZI_ROOT/ops/.env" | cut -d= -f2- || true)"
    url="${url%\"}"
    url="${url#\"}"
  fi
  DISCORD_WEBHOOK_URL="$url" "$LIB_DIR/notify-discord.sh" "$1" 9>&- || log "warning: notify-discord.sh failed"
}

# write_state <file> <content>: atomic.
write_state() {
  local tmp
  tmp="$(mktemp "$1.XXXXXX")"
  printf '%s\n' "$2" >"$tmp"
  mv -f "$tmp" "$1"
}

# flag_get <file>: prints 1 if the flag file exists and says 1, else 0.
flag_get() {
  if [ -f "$1" ] && [ "$(cat "$1" 2>/dev/null || true)" = "1" ]; then echo 1; else echo 0; fi
}

# check_service <env> <port> <kind>: kind api checks /health (needs deployed.env), kind web checks
# /version.json (needs a WEB_IMAGE_TAG= line in deployed.env: an environment without a web is not checked).
check_service() {
  local env="$1" port="$2" kind="$3" path label state failures=0 alerted=0 f a code
  if [ "$kind" = web ]; then
    path="/version.json"
    label="$env web"
    state="$STATE_DIR/$env-web.health"
    grep -q '^WEB_IMAGE_TAG=' "$IZI_ROOT/$env/deployed.env" 2>/dev/null || return 0
  else
    path="/health"
    label="$env"
    state="$STATE_DIR/$env.health"
    [ -f "$IZI_ROOT/$env/deployed.env" ] || return 0
  fi

  if [ -f "$state" ]; then
    f="$(grep -a -m1 -E '^failures=[0-9]+$' "$state" || true)"
    a="$(grep -a -m1 -E '^alerted=[01]$' "$state" || true)"
    [ -n "$f" ] && failures="${f#failures=}"
    [ -n "$a" ] && alerted="${a#alerted=}"
    # Guard against absurd numbers (arithmetic needs a sane integer).
    [ "${#failures}" -le 6 ] || failures=0
    failures=$((10#$failures))
  fi

  code="$(curl -s --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port$path" 2>/dev/null 9>&- || true)"
  if [ "$code" = "200" ]; then
    if [ "$alerted" = 1 ]; then
      notify "🟢 $label is back up"
    fi
    failures=0
    alerted=0
  else
    failures=$((failures + 1))
    if [ "$failures" -ge "$FAIL_LIMIT" ] && [ "$alerted" = 0 ]; then
      notify "🔴 $label is down ($FAIL_LIMIT failed checks)"
      alerted=1
    fi
    # Keep the counter from growing without bound while an environment stays down.
    [ "$failures" -le 1000 ] || failures=1000
  fi
  write_state "$state" "failures=$failures
alerted=$alerted"
}

check_disk() {
  local mount="$1" flag pct
  flag="$STATE_DIR/disk-$(printf '%s' "$mount" | tr -c 'A-Za-z0-9' '_').alerted"
  # The backup share is a hard NFS mount: without a timeout a dead NAS would hang df and stall every later run.
  pct="$(timeout -k 2 "$FS_TIMEOUT" df --output=pcent "$mount" 2>/dev/null 9>&- | tail -n 1 | tr -dc '0-9' || true)"
  if [ -z "$pct" ]; then
    log "warning: could not read disk usage of $mount"
    return 0
  fi
  if [ "$pct" -gt "$DISK_LIMIT" ]; then
    if [ "$(flag_get "$flag")" = 0 ]; then
      notify "⚠️ disk $mount at $pct%"
      write_state "$flag" 1
    fi
  else
    write_state "$flag" 0
  fi
}

for pair in $HEALTH_PORTS; do
  check_service "${pair%%=*}" "${pair#*=}" api
done
for pair in $WEB_PORTS; do
  check_service "${pair%%=*}" "${pair#*=}" web
done

share_flag="$STATE_DIR/share.alerted"
share_mounted=1
if ! timeout -k 2 "$FS_TIMEOUT" mountpoint -q -- "$BACKUP_SHARE" 2>/dev/null 9>&-; then
  share_mounted=0
  if [ "$(flag_get "$share_flag")" = 0 ]; then
    notify "⚠️ $BACKUP_SHARE is not mounted"
    write_state "$share_flag" 1
  fi
else
  write_state "$share_flag" 0
fi

for m in $DISK_MOUNTS; do
  if [ "$m" = "$BACKUP_SHARE" ] && [ "$share_mounted" = 0 ]; then
    continue
  fi
  check_disk "$m"
done
exit 0
