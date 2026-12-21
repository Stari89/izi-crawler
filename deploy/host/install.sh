#!/bin/bash
# Installs the izi-crawler host files: the root backup scripts, the library files, the sudoers rule,
# the systemd units and the state directory, then enables the timers and (re)starts the screenshots
# network service (izi-screenshots-net: the network and its firewall fence). Run as root from the copy that
# deploy.sh puts on the host: sudo /srv/izi-crawler/deploy/host/install.sh. Safe to run again.
# DESTDIR (default empty) prefixes every target path and skips systemctl; for tests only.
set -euo pipefail
PATH=/usr/sbin:/usr/bin:/sbin:/bin

# DESTDIR is for tests only. Through sudo, env_reset strips it; never run this installer with
# `sudo -E` or under a sudoers SETENV rule, or the caller could redirect every target path.
DESTDIR="${DESTDIR:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$SCRIPT_DIR"
SCRIPTS_DIR="$SCRIPT_DIR/../scripts"

SBIN="$DESTDIR/usr/local/sbin"
LIBDIR="$DESTDIR/usr/local/lib/izi-crawler"
SUDOERS="$DESTDIR/etc/sudoers.d/izi-crawler"
SUDOERS_NEW="$DESTDIR/etc/sudoers.d/.izi-crawler.new" # sudoers.d ignores names containing a dot
UNITDIR="$DESTDIR/etc/systemd/system"
OPS_DIR="$DESTDIR/srv/izi-crawler/ops"
STATE_DIR="$OPS_DIR/state"
RUNNER=gha-runner

ENTRY_POINTS=(izi-caddy-apply izi-backup izi-backup-predeploy izi-restore-test izi-restore izi-screenshots-net)
UNITS=(izi-backup.service izi-backup.timer izi-restore-test.service izi-restore-test.timer izi-healthcheck.service izi-healthcheck.timer izi-screenshots-net.service)
TIMERS=(izi-backup.timer izi-restore-test.timer izi-healthcheck.timer)
# Oneshot services that run at boot. They are restarted on every install so a changed script applies;
# restarting one never restarts Docker or any other unit.
SERVICES=(izi-screenshots-net.service)

if [ "$#" -ne 0 ]; then
  echo "install.sh: takes no arguments" >&2
  exit 2
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "install.sh: must run as root" >&2
  exit 1
fi

# Everything is checked before anything is copied.
for f in "${ENTRY_POINTS[@]}" backup-lib.sh healthcheck.sh sudoers-izi-crawler; do
  [ -f "$HOST_DIR/$f" ] || { echo "install.sh: missing $HOST_DIR/$f" >&2; exit 1; }
done
for f in lib.sh notify-discord.sh; do
  [ -f "$SCRIPTS_DIR/$f" ] || { echo "install.sh: missing $SCRIPTS_DIR/$f" >&2; exit 1; }
done
for f in "${UNITS[@]}"; do
  [ -f "$HOST_DIR/systemd/$f" ] || { echo "install.sh: missing $HOST_DIR/systemd/$f" >&2; exit 1; }
done
if ! visudo -cf "$HOST_DIR/sudoers-izi-crawler" >/dev/null; then
  echo "install.sh: sudoers file is invalid, nothing installed" >&2
  exit 1
fi
if ! id "$RUNNER" >/dev/null 2>&1; then
  echo "install.sh: user $RUNNER does not exist, nothing installed" >&2
  exit 1
fi

install -d -o root -g root -m 755 "$SBIN" "$LIBDIR" "$UNITDIR" "$DESTDIR/etc/sudoers.d"

for f in "${ENTRY_POINTS[@]}"; do
  install -o root -g root -m 755 "$HOST_DIR/$f" "$SBIN/$f"
done
install -o root -g root -m 644 "$HOST_DIR/backup-lib.sh" "$LIBDIR/backup-lib.sh"
install -o root -g root -m 644 "$SCRIPTS_DIR/lib.sh" "$LIBDIR/lib.sh"
# notify-discord.sh and healthcheck.sh are executed by path (the health check runs as $RUNNER).
install -o root -g root -m 755 "$SCRIPTS_DIR/notify-discord.sh" "$LIBDIR/notify-discord.sh"
install -o root -g root -m 755 "$HOST_DIR/healthcheck.sh" "$LIBDIR/healthcheck.sh"

# Validate the installed copy under an ignored name, then move it into place atomically; a failure
# removes only the temp file and leaves a previously good rule alone.
install -o root -g root -m 440 "$HOST_DIR/sudoers-izi-crawler" "$SUDOERS_NEW"
if ! visudo -cf "$SUDOERS_NEW" >/dev/null; then
  rm -f "$SUDOERS_NEW"
  echo "install.sh: sudoers file failed validation, previous rule left in place" >&2
  exit 1
fi
mv -f "$SUDOERS_NEW" "$SUDOERS"

for f in "${UNITS[@]}"; do
  install -o root -g root -m 644 "$HOST_DIR/systemd/$f" "$UNITDIR/$f"
done

# ops/ is plan 3's directory (gha-runner, 750); create it only if missing, never change an existing one.
[ -d "$OPS_DIR" ] || install -d -o "$RUNNER" -g "$RUNNER" -m 750 "$OPS_DIR"
install -d -o "$RUNNER" -g "$RUNNER" -m 750 "$STATE_DIR"

if [ -z "$DESTDIR" ]; then
  systemctl daemon-reload
  systemctl enable --now "${TIMERS[@]}"
  systemctl enable "${SERVICES[@]}"
  systemctl restart "${SERVICES[@]}"
fi

echo "install.sh: installed"
for f in "${ENTRY_POINTS[@]}"; do echo "  $SBIN/$f"; done
for f in backup-lib.sh lib.sh notify-discord.sh healthcheck.sh; do echo "  $LIBDIR/$f"; done
echo "  $SUDOERS"
for f in "${UNITS[@]}"; do echo "  $UNITDIR/$f"; done
echo "  $STATE_DIR"
if [ -z "$DESTDIR" ]; then
  echo "install.sh: timers enabled: ${TIMERS[*]}"
  echo "install.sh: services enabled and started: ${SERVICES[*]}"
else
  echo "install.sh: DESTDIR set, systemctl skipped"
fi
