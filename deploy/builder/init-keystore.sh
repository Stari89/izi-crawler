#!/usr/bin/env bash
# Usage: sudo -u gha-runner /srv/izi-crawler/deploy/builder/init-keystore.sh
# Run once, interactively: creates the Android signing keystore and the credentials.json that build.sh
# uses, in $IZI_ROOT/android/keystore. Every APK is signed with it, so a lost or replaced keystore forces
# every tester to reinstall the app; the script refuses to run if either file exists.
# Env: IZI_ROOT, IZI_DOCKER (default docker; tests use a stub).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

DOCKER="${IZI_DOCKER:-docker}"
IMAGE=izi-crawler-builder:local

die() {
  echo "error: $*" >&2
  exit 1
}

keystore_dir="$IZI_ROOT/android/keystore"
jks="$keystore_dir/keystore.jks"
creds="$keystore_dir/credentials.json"
for f in "$jks" "$creds"; do
  if [ -e "$f" ] || [ -L "$f" ]; then
    die "$f already exists; refusing to replace the signing keystore (testers would have to reinstall)"
  fi
done
command -v jq >/dev/null || die "jq is not installed"

# Built as the calling user's UID/GID, so the keystore the container writes is ours.
if ! "$DOCKER" image inspect "$IMAGE" >/dev/null 2>&1; then
  log "building $IMAGE"
  "$DOCKER" build --build-arg UID="$(id -u)" --build-arg GID="$(id -g)" -t "$IMAGE" "$SCRIPT_DIR" >&2
fi

# read_secret <prompt>: one line from stdin, not echoed on a terminal; the prompt goes to stderr.
read_secret() {
  local v
  printf '%s' "$1" >&2
  IFS= read -rs v || die "no password given"
  echo >&2
  printf '%s' "$v"
}
pass="$(read_secret 'Keystore password: ')"
again="$(read_secret 'Repeat the password: ')"
[ "${#pass}" -ge 8 ] || die "the password must be at least 8 characters"
[ "$pass" = "$again" ] || die "the passwords do not match"
unset again

# Everything is written to a temp dir inside the keystore dir and moved into place at the end (same
# filesystem), so a failure leaves no partial keystore behind.
umask 077
mkdir -p "$keystore_dir"
chmod 700 "$keystore_dir"
tmp="$(mktemp -d "$keystore_dir/.init.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The password goes in by name (-e IZI_KS_PASS, set for this command only) and keytool reads it from
# the env, so it never appears in an argument list. PKCS12 needs the key password to equal the store's.
log "generating the keystore"
IZI_KS_PASS="$pass" "$DOCKER" run --rm --network none \
  -v "$tmp:/out" \
  -e IZI_KS_PASS \
  "$IMAGE" \
  keytool -genkeypair -noprompt \
  -keystore /out/keystore.jks -storetype PKCS12 \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias izi-crawler -dname "CN=Izi Crawler" \
  -storepass:env IZI_KS_PASS -keypass:env IZI_KS_PASS >&2 ||
  die "keytool failed; nothing was written"
[ -s "$tmp/keystore.jks" ] || die "keytool wrote no keystore; nothing was written"

# keystorePath is where build.sh mounts this dir in the build container.
IZI_KS_PASS="$pass" jq -n '{android: {keystore: {
  keystorePath: "/keystore/keystore.jks",
  keystorePassword: env.IZI_KS_PASS,
  keyAlias: "izi-crawler",
  keyPassword: env.IZI_KS_PASS
}}}' >"$tmp/credentials.json"
chmod 600 "$tmp/keystore.jks" "$tmp/credentials.json"

# ln refuses an existing target, so a keystore that appeared meanwhile is never replaced. The keystore
# goes first: if the second step fails, it is kept and credentials.json can be written by hand.
ln "$tmp/keystore.jks" "$jks" || die "could not move the keystore into $keystore_dir"
ln "$tmp/credentials.json" "$creds" || die "kept $jks but could not write $creds"

cat >&2 <<EOF

Created $jks and $creds.
Keep the password somewhere safe. The nightly backup copies $keystore_dir to the NAS;
check that the next backup includes it.
EOF
