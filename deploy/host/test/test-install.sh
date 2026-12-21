#!/usr/bin/env bash
# Tests deploy/host/install.sh in an ubuntu:24.04 container (with sudo for visudo and systemd for
# systemd-analyze), using DESTDIR so nothing outside a temp root is touched and systemctl is skipped.
# Also runs systemd-analyze verify on the seven units, installed into that root. Needs Docker; never
# touches the host's files.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMG=izi-install-test

docker build -q -t "$IMG" -f - "$HERE/../.." >/dev/null <<'DOCKERFILE'
FROM ubuntu:24.04
RUN apt-get update -qq \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends sudo systemd tzdata >/dev/null \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m gha-runner
COPY host /opt/src/deploy/host
COPY scripts /opt/src/deploy/scripts
DOCKERFILE

MSYS_NO_PATHCONV=1 docker run --rm -i "$IMG" bash -s <<'INNER'
set -uo pipefail
T=/tmp/t
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1" >&2; fails=$((fails + 1)); }
check() { # check <description> <command...>
  local d="$1"
  shift
  if "$@"; then pass "$d"; else fail "$d"; fi
}

SRC=/opt/src/deploy
fresh() { # fresh install tree, as deploy.sh's host_step lays it out (no test/ dirs)
  rm -rf "$T"
  mkdir -p "$T/srv/deploy" "$T/root"
  cp -a "$SRC/host" "$SRC/scripts" "$T/srv/deploy/"
  rm -rf "$T/srv/deploy/host/test" "$T/srv/deploy/scripts/test"
}
install_run() { DESTDIR="$T/root" "$T/srv/deploy/host/install.sh" >"$T/out" 2>"$T/err"; }
R=$T/root
# manifest <path> <owner:group> <mode>
expected() {
  for f in izi-caddy-apply izi-backup izi-backup-predeploy izi-restore-test izi-restore izi-screenshots-net; do
    echo "$R/usr/local/sbin/$f root:root 755"
  done
  echo "$R/usr/local/lib/izi-crawler/backup-lib.sh root:root 644"
  echo "$R/usr/local/lib/izi-crawler/lib.sh root:root 644"
  echo "$R/usr/local/lib/izi-crawler/notify-discord.sh root:root 755"
  echo "$R/usr/local/lib/izi-crawler/healthcheck.sh root:root 755"
  echo "$R/etc/sudoers.d/izi-crawler root:root 440"
  for u in izi-backup.service izi-backup.timer izi-restore-test.service izi-restore-test.timer izi-healthcheck.service izi-healthcheck.timer izi-screenshots-net.service; do
    echo "$R/etc/systemd/system/$u root:root 644"
  done
  echo "$R/srv/izi-crawler/ops gha-runner:gha-runner 750"
  echo "$R/srv/izi-crawler/ops/state gha-runner:gha-runner 750"
}
actual() { expected | while read -r p _ _; do echo "$p $(stat -c '%U:%G %a' "$p" 2>/dev/null || echo missing)"; done; }
wanted() { expected | while read -r p o m; do echo "$p $o $m"; done; }
tree_hash() { (cd "$R" && find . -type f -print0 | sort -z | xargs -0 sha256sum); }

# 1. fresh install: owners, modes, contents
fresh
install_run
check "install: exit 0" test $? -eq 0
check "install: owners and modes" diff <(wanted) <(actual)
check "install: sudoers content" cmp -s "$T/srv/deploy/host/sudoers-izi-crawler" "$R/etc/sudoers.d/izi-crawler"
check "install: healthcheck content" cmp -s "$T/srv/deploy/host/healthcheck.sh" "$R/usr/local/lib/izi-crawler/healthcheck.sh"
check "install: lib.sh content" cmp -s "$T/srv/deploy/scripts/lib.sh" "$R/usr/local/lib/izi-crawler/lib.sh"
check "install: prints what it installed" grep -q 'izi-backup.timer' "$T/out"
check "install: no temp sudoers file left" test -z "$(find "$R/etc/sudoers.d" -name '.*' -type f)"
check "install: installed sudoers validates" visudo -cf "$R/etc/sudoers.d/izi-crawler"
check "install: sudoers allows the predeploy script" grep -q 'NOPASSWD: /usr/local/sbin/izi-backup-predeploy' "$R/etc/sudoers.d/izi-crawler"

# 2. second run: success, identical results
h1=$(tree_hash)
install_run
check "rerun: exit 0" test $? -eq 0
check "rerun: owners and modes" diff <(wanted) <(actual)
check "rerun: identical contents" test "$h1" = "$(tree_hash)"

# 3. broken sudoers: non-zero, nothing installed
fresh
echo 'this is not valid sudoers' >>"$T/srv/deploy/host/sudoers-izi-crawler"
install_run
check "broken sudoers: exit non-zero" test $? -ne 0
check "broken sudoers: says so" grep -q 'sudoers' "$T/err"
check "broken sudoers: no temp file left" test -z "$(find "$R/etc/sudoers.d" -name '.*' -type f 2>/dev/null)"
check "broken sudoers: nothing installed" test -z "$(find "$R" -mindepth 1 2>/dev/null)"

# 4. missing runner user: non-zero, nothing installed
fresh
sed -i 's/^RUNNER=.*/RUNNER=no-such-user/' "$T/srv/deploy/host/install.sh"
install_run
check "missing user: exit non-zero" test $? -ne 0
check "missing user: nothing installed" test -z "$(find "$R" -mindepth 1 2>/dev/null)"

# 5. non-root refused
fresh
chmod -R a+rX "$T"
chmod 777 "$T/root"
DESTDIR="$R" setpriv --reuid=1000 --regid=1000 --clear-groups "$T/srv/deploy/host/install.sh" >"$T/out" 2>"$T/err"
check "non-root: exit non-zero" test $? -ne 0
check "non-root: says must run as root" grep -q 'must run as root' "$T/err"
check "non-root: nothing installed" test -z "$(find "$R" -mindepth 1 2>/dev/null)"

# 6. systemd-analyze verify on the installed units (ExecStart targets exist in the root)
fresh
install_run
cp /etc/passwd /etc/group "$R/etc/" 2>/dev/null
mkdir -p "$R/usr/lib/systemd"
cp -a /usr/lib/systemd/system "$R/usr/lib/systemd/"
# izi-screenshots-net.service requires docker.service; a stand-in as the docker.io package would install it.
printf '[Unit]\nDescription=Docker stand-in\n[Service]\nExecStart=/bin/true\n' >"$R/usr/lib/systemd/system/docker.service"
check "install: the screenshots network unit is installed" test -f "$R/etc/systemd/system/izi-screenshots-net.service"
check "install: the screenshots network unit runs the installed script" \
  grep -qx 'ExecStart=/usr/local/sbin/izi-screenshots-net' "$R/etc/systemd/system/izi-screenshots-net.service"
if systemd-analyze verify --root="$R" "$R"/etc/systemd/system/izi-*.service "$R"/etc/systemd/system/izi-*.timer >"$T/verify" 2>&1; then
  pass "systemd-analyze verify: seven units clean"
else
  cat "$T/verify" >&2
  fail "systemd-analyze verify: seven units clean"
fi
if [ -s "$T/verify" ]; then echo "verify output:"; cat "$T/verify"; fi

echo
if [ "$fails" -ne 0 ]; then
  echo "$fails check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
INNER
