#!/usr/bin/env bash
# Tests deploy/host/izi-caddy-apply in an ubuntu:24.04 container, on a sed-substituted copy of the
# script (paths moved into a temp dir, PATH extended with a stub systemctl that can be told to fail).
# The real caddy binary is copied from the official caddy image; nothing is installed from the network
# besides the two base images. Needs Docker. Never touches the host's Caddy.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IMG=izi-caddy-apply-test

docker build -q -t "$IMG" -f - "$HERE/.." >/dev/null <<'DOCKERFILE'
FROM caddy:2.11 AS caddy
FROM ubuntu:24.04
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY izi-caddy-apply /opt/izi-caddy-apply.orig
DOCKERFILE

docker run --rm -i "$IMG" bash -s <<'INNER'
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

export HOME=$T/home XDG_CONFIG_HOME=$T/home XDG_DATA_HOME=$T/home
GOOD='
:8081 {
	respond "good"
}
'
GOOD2='
:8082 {
	respond "good2"
}
'
BAD='
:8083 {
	bogus_directive
}
'

setup() { # fresh sandbox; copies the wrapper with substituted paths
  rm -rf "$T"
  mkdir -p "$T/etc/caddy" "$T/src" "$T/stub" "$T/home"
  chmod 755 "$T" "$T/src" "$T/etc" "$T/etc/caddy"
  printf 'import %s/etc/caddy/izi-crawler.caddy\n' "$T" >"$T/etc/caddy/Caddyfile"
  cat >"$T/stub/systemctl" <<'STUB'
#!/bin/sh
echo "$*" >>/tmp/t/systemctl.log
[ -e /tmp/t/systemctl-fail ] && exit 1
exit 0
STUB
  chmod 755 "$T/stub/systemctl"
  sed -e "s#^SRC=.*#SRC=$T/src/izi-crawler.caddy#" \
    -e "s#^DEST=.*#DEST=$T/etc/caddy/izi-crawler.caddy#" \
    -e "s#^MAIN=.*#MAIN=$T/etc/caddy/Caddyfile#" \
    -e "s#^PATH=.*#PATH=$T/stub:/usr/sbin:/usr/bin:/sbin:/bin#" \
    /opt/izi-caddy-apply.orig >"$T/apply"
  chmod 755 "$T/apply"
  grep -q "$T/src" "$T/apply" && grep -q "$T/stub" "$T/apply" || { echo "sed substitution failed" >&2; exit 1; }
}

apply() { SUDO_UID=1000 SUDO_GID=1000 "$T/apply" 2>"$T/err"; }
dest=$T/etc/caddy/izi-crawler.caddy
mode() { stat -c %a "$1"; }
reloads() { if [ -f "$T/systemctl.log" ]; then grep -c '^reload caddy$' "$T/systemctl.log" || true; else echo 0; fi; }

# 1. success installs 0644 and reloads
setup
printf '%s' "$GOOD" >"$T/src/izi-crawler.caddy"
apply
check "success: exit 0" test $? -eq 0
check "success: content installed" cmp -s "$T/src/izi-crawler.caddy" "$dest"
check "success: mode 644" test "$(mode "$dest")" = 644
check "success: caddy reloaded once" test "$(reloads)" = 1

# 2. invalid config restores the previous file byte-identical
setup
printf '%s' "$GOOD" >"$dest"
cp "$dest" "$T/before"
printf '%s' "$BAD" >"$T/src/izi-crawler.caddy"
apply
check "invalid: exit non-zero" test $? -ne 0
check "invalid: previous file restored byte-identical" cmp -s "$T/before" "$dest"
check "invalid: validate output on stderr" grep -qi 'bogus_directive\|unrecognized\|error' "$T/err"
check "invalid: no reload" test "$(reloads)" = 0

# 3. invalid config on first run removes the new file
setup
printf '%s' "$BAD" >"$T/src/izi-crawler.caddy"
apply
check "invalid first run: exit non-zero" test $? -ne 0
check "invalid first run: new file removed" test ! -e "$dest"

# 4. reload failure rolls back (existing file)
setup
printf '%s' "$GOOD" >"$dest"
cp "$dest" "$T/before"
printf '%s' "$GOOD2" >"$T/src/izi-crawler.caddy"
touch "$T/systemctl-fail"
apply
check "reload failure: exit non-zero" test $? -ne 0
check "reload failure: previous file restored" cmp -s "$T/before" "$dest"

# 5. reload failure rolls back (first run)
setup
printf '%s' "$GOOD" >"$T/src/izi-crawler.caddy"
touch "$T/systemctl-fail"
apply
check "reload failure first run: exit non-zero" test $? -ne 0
check "reload failure first run: new file removed" test ! -e "$dest"

# 6. SRC is a symlink to a root-only file: the read as the caller fails, nothing installed
setup
mkdir -p "$T/priv"
chmod 700 "$T/priv"
printf '%s' "$GOOD" >"$T/priv/secret.caddy"
chmod 600 "$T/priv/secret.caddy"
ln -s "$T/priv/secret.caddy" "$T/src/izi-crawler.caddy"
apply
check "root-only symlink: exit non-zero" test $? -ne 0
check "root-only symlink: nothing installed" test ! -e "$dest"
check "root-only symlink: no reload" test "$(reloads)" = 0

# 7. non-root refuses
setup
printf '%s' "$GOOD" >"$T/src/izi-crawler.caddy"
SUDO_UID=1000 SUDO_GID=1000 setpriv --reuid=1000 --regid=1000 --clear-groups "$T/apply" 2>"$T/err"
check "non-root: exit non-zero" test $? -ne 0
check "non-root: says must run as root" grep -q 'must run as root' "$T/err"
check "non-root: nothing installed" test ! -e "$dest"

echo
if [ "$fails" -ne 0 ]; then
  echo "$fails check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
INNER
