#!/usr/bin/env bash
# Rehearses the functions of deploy/host/backup-lib.sh against a beta-like stack (PostgreSQL+PostGIS and
# Garage only, no API image) in a temp IZI_ROOT, with a temp directory standing in for the NAS share.
# The root entry points (izi-backup, izi-backup-predeploy, izi-restore-test, izi-restore) are not run:
# they need root and fixed host paths.
# Needs: docker, openssl, node. Run from anywhere (Linux CI, dev PC with Git Bash).
#
# Uses its own Compose project (izi-rehearsal-beta) and host ports 3200/9200; refuses to start if a real
# izi-beta project, those ports or an izi-restore-test container exist, but still: do not run it on the mini PC.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DEPLOY_DIR="$(cd "$HOST_DIR/.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=../../scripts/test/rehearse-lib.sh
. "$DEPLOY_DIR/scripts/test/rehearse-lib.sh"
# shellcheck source-path=SCRIPTDIR source=../backup-lib.sh
. "$HOST_DIR/backup-lib.sh"
fail() { rehearse_fail "$@"; }
ok() { echo "ok   - $*"; }

export IZI_PROJECT_PREFIX="$REHEARSAL_PREFIX"
PROJECT="$REHEARSAL_PREFIX-beta"
TODAY=2026-12-06

rehearse_guard
if [ -n "$(docker ps -aq --filter name=^izi-restore-test$)" ]; then
  fail "a container named izi-restore-test exists; refusing to run"
fi

IZI_ROOT="$(mktemp -d)"
WORK="$(mktemp -d)"
export IZI_ROOT
ENV_DIR="$IZI_ROOT/beta"
COMPOSE="$DEPLOY_DIR/scripts/compose.sh"
SHARE="$WORK/share"
mkdir -p "$SHARE"

linux() { case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) return 1 ;; *) return 0 ;; esac }
mode_of() { stat -c %a "$1"; }

cleanup() {
  local code=$?
  set +e
  if [ -f "$ENV_DIR/compose.yml" ] && [ -f "$ENV_DIR/.env" ]; then
    IMAGE_TAG=cleanup "$COMPOSE" beta down -v --remove-orphans >/dev/null 2>&1
  fi
  docker rm -f izi-restore-test >/dev/null 2>&1
  rehearse_purge "$ENV_DIR"
  # rclone runs as root and writes root-owned files into the share stand-in.
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(backup_host_path "$WORK"):/w" --entrypoint sh \
    postgis/postgis:18-3.7 -c 'rm -rf /w/share' >/dev/null 2>&1
  rm -rf "$IZI_ROOT" "$WORK" 2>/dev/null
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

# psql_beta <sql>: runs SQL in the rehearsal's postgres container, prints unaligned tuples.
psql_beta() {
  local id
  id="$(backup_find_container "$PROJECT" postgres)" || return 1
  docker exec "$id" sh -c 'psql -v ON_ERROR_STOP=1 -qAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1"
}

# rclone_bucket <args...>: runs rclone against the rehearsal bucket (remote "src"), credentials by env file.
rclone_bucket() {
  local envf rc=0
  envf="$WORK/rclone.env"
  {
    echo "RCLONE_CONFIG_SRC_TYPE=s3"
    echo "RCLONE_CONFIG_SRC_PROVIDER=Other"
    echo "RCLONE_CONFIG_SRC_ENDPOINT=http://garage:3900"
    echo "RCLONE_CONFIG_SRC_REGION=garage"
    echo "RCLONE_CONFIG_SRC_FORCE_PATH_STYLE=true"
    echo "RCLONE_CONFIG_SRC_NO_CHECK_BUCKET=true"
    echo "RCLONE_CONFIG_SRC_ACCESS_KEY_ID=$(grep -E '^S3_ACCESS_KEY=' "$ENV_DIR/.env" | cut -d= -f2-)"
    echo "RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY=$(grep -E '^S3_SECRET_KEY=' "$ENV_DIR/.env" | cut -d= -f2-)"
  } >"$envf"
  MSYS_NO_PATHCONV=1 docker run --rm -i --network "${PROJECT}_default" \
    --env-file "$(backup_host_path "$envf")" "$BACKUP_RCLONE_IMAGE" --config "" "$@" || rc=$?
  rm -f "$envf"
  return "$rc"
}

echo "== beta-like stack (postgres, garage)"
mkdir -p "$ENV_DIR"
"$DEPLOY_DIR/scripts/init-env.sh" beta >/dev/null || fail "init-env.sh beta failed"
cp "$DEPLOY_DIR/compose.yml" "$ENV_DIR/compose.yml"
cp "$DEPLOY_DIR/garage/garage.toml" "$ENV_DIR/garage.toml"
mkdir -p "$ENV_DIR/data/postgres" "$ENV_DIR/data/garage"
IMAGE_TAG=unused "$COMPOSE" beta up -d --wait postgres garage >/dev/null 2>&1 || fail "the stack did not start"
BUCKET="$(grep -E '^S3_BUCKET=' "$ENV_DIR/.env" | cut -d= -f2-)"

echo "== backup_require_mount"
if command -v mountpoint >/dev/null 2>&1; then
  if backup_require_mount "$SHARE" 2>/dev/null; then fail "a plain directory was accepted as a mount"; fi
  ok "a directory that is not a mount point is refused"
else
  echo "skip - backup_require_mount: mountpoint is not available, skipped on this platform"
fi

echo "== backup_find_container"
backup_find_container "$PROJECT" postgres >/dev/null || fail "postgres container not found"
if backup_find_container "$PROJECT" nosuchservice >/dev/null 2>&1; then fail "found a container for a missing service"; fi
ok "finds running services, fails for missing ones"

echo "== backup_dump_db"
psql_beta "CREATE TABLE items (id int PRIMARY KEY, name text); INSERT INTO items VALUES (1,'a'),(2,'b'),(3,'c');
  CREATE TABLE migrations (id serial PRIMARY KEY, name text); INSERT INTO migrations (name) VALUES ('Init1');
  CREATE TABLE filler AS SELECT g AS id, md5(g::text) AS t FROM generate_series(1, 20000) g;" ||
  fail "could not create the test tables"
mkdir -p "$SHARE/daily"
DUMP="$SHARE/daily/$TODAY.dump"
backup_dump_db "$PROJECT" "$DUMP" || fail "backup_dump_db failed"
[ -s "$DUMP" ] || fail "the dump is missing or empty"
[ ! -e "$DUMP.partial" ] || fail "a .partial file was left behind"
if linux; then [ "$(mode_of "$DUMP")" = 600 ] || fail "the dump has mode $(mode_of "$DUMP"), expected 600"; fi
ok "dump written, no .partial left"

# A -Fc stream starts with its table of contents, so a dump cut anywhere in the data section still has a
# readable TOC; verification must read the whole file.
backup_verify_dump "$DUMP" || fail "backup_verify_dump refused a good dump"
size="$(stat -c %s "$DUMP")"
for pct in 60 95; do
  head -c $((size * pct / 100)) "$DUMP" >"$WORK/cut-$pct.dump"
  if backup_verify_dump "$WORK/cut-$pct.dump" 2>/dev/null; then fail "backup_verify_dump accepted a dump cut to $pct%"; fi
done
: >"$WORK/empty.dump"
if backup_verify_dump "$WORK/empty.dump" 2>/dev/null; then fail "backup_verify_dump accepted an empty file"; fi
ok "backup_verify_dump: good dump passes; cut to 60% or 95%, or empty, fails"

if backup_dump_db "$REHEARSAL_PREFIX-nothing" "$SHARE/daily/none.dump" 2>/dev/null; then
  fail "backup_dump_db succeeded for a project without postgres"
fi
[ ! -e "$SHARE/daily/none.dump" ] && [ ! -e "$SHARE/daily/none.dump.partial" ] ||
  fail "a failed dump left a file behind"
ok "a project without postgres fails and leaves nothing"

echo "== backup_sync_bucket"
printf 'one' | rclone_bucket rcat "src:$BUCKET/photos/one.txt" || fail "could not upload one.txt"
printf 'two' | rclone_bucket rcat "src:$BUCKET/photos/two.txt" || fail "could not upload two.txt"
CUR="$SHARE/bucket/current"
DEL="$SHARE/bucket/deleted"
mkdir -p "$CUR" "$DEL"
backup_sync_bucket "$ENV_DIR/.env" "$PROJECT" "$CUR" "$DEL/2026-12-06" || fail "first sync failed"
[ "$(cat "$CUR/photos/one.txt")" = one ] && [ "$(cat "$CUR/photos/two.txt")" = two ] ||
  fail "the objects are not in current/"
rclone_bucket deletefile "src:$BUCKET/photos/two.txt" || fail "could not delete two.txt"
backup_sync_bucket "$ENV_DIR/.env" "$PROJECT" "$CUR" "$DEL/2026-12-07" || fail "second sync failed"
[ -f "$CUR/photos/one.txt" ] || fail "one.txt vanished from current/"
[ ! -e "$CUR/photos/two.txt" ] || fail "the deleted object is still in current/"
[ "$(cat "$DEL/2026-12-07/photos/two.txt")" = two ] || fail "the deleted object is not in deleted/2026-12-07/"
ok "objects mirrored; a deleted object moves to deleted/<dir>/"
if backup_sync_bucket "$ENV_DIR/.env" "$REHEARSAL_PREFIX-nothing" "$CUR" "$DEL/2026-12-08" 2>/dev/null; then
  fail "sync succeeded against a missing network"
fi
ok "sync fails without the project's network"
backup_restore_bucket "$ENV_DIR/.env" "$PROJECT" "$DEL/2026-12-07" || fail "backup_restore_bucket failed"
[ "$(rclone_bucket cat "src:$BUCKET/photos/two.txt")" = two ] || fail "two.txt was not copied back into the bucket"
[ "$(rclone_bucket cat "src:$BUCKET/photos/one.txt")" = one ] || fail "one.txt is gone from the bucket"
ok "backup_restore_bucket copies a mirror back without deleting anything"

echo "== backup_prune"
P="$WORK/prune"
mkdir -p "$P"
for d in $(seq -w 1 16); do : >"$P/2026-11-$d.dump"; done
# Names that are not backups sort after (and before) the real ones: never counted, pruned or picked.
: >"$P/2026-11-30.dump.partial"
: >"$P/manual.dump"
: >"$P/zz-copy.dump"
: >"$P/0000.dump"
mkdir -p "$P/2026-11-31.dump"
backup_prune "$P" "$BACKUP_NAME_DATED" 14 || fail "backup_prune failed"
[ ! -e "$P/2026-11-01.dump" ] && [ ! -e "$P/2026-11-02.dump" ] || fail "the two oldest dumps were not removed"
[ "$(find "$P" -type f -name '2026-11-??.dump' | wc -l)" -eq 14 ] || fail "expected 14 dumps after pruning"
[ -e "$P/2026-11-03.dump" ] && [ -e "$P/2026-11-16.dump" ] || fail "a dump that should be kept was removed"
[ -e "$P/2026-11-30.dump.partial" ] && [ -e "$P/manual.dump" ] && [ -e "$P/zz-copy.dump" ] && [ -e "$P/0000.dump" ] ||
  fail "a file that is not a backup was removed"
[ "$(backup_count "$P" "$BACKUP_NAME_DATED")" -eq 14 ] || fail "backup_count does not say 14"
[ "$(backup_newest "$P" "$BACKUP_NAME_DATED")" = "$P/2026-11-16.dump" ] || fail "backup_newest did not pick 2026-11-16.dump"
if backup_newest "$WORK/deleted-nothing" "$BACKUP_NAME_DATED" 2>/dev/null; then fail "backup_newest succeeded on an empty dir"; fi
ok "16 dumps, keep 14: the newest 14 remain; other names never counted, pruned or picked"
P3="$WORK/prune3"
mkdir -p "$P3"
: >"$P3/20261201T010000Z-v0.1.0-to-v0.2.0.dump"
: >"$P3/20261202T010000Z-v0.2.0-to-v0.3.0.dump"
: >"$P3/20261203T010000Z-v0.3.0-to-v0.4.0.dump"
: >"$P3/20261204T010000Z-v0.4.0-to-v0.5.0.dump.partial"
: >"$P3/20261205T010000Z-main-to-v0.5.0.dump"
backup_prune "$P3" "$BACKUP_NAME_PREDEPLOY" 3 || fail "backup_prune failed"
[ "$(find "$P3" -type f | wc -l)" -eq 5 ] || fail "pruning 3 pre-deploy dumps to 3 removed something"
[ "$(backup_count "$P3" "$BACKUP_NAME_PREDEPLOY")" -eq 3 ] || fail "backup_count counted a file that is not a backup"
backup_prune "$P3" "$BACKUP_NAME_PREDEPLOY" 2 || fail "backup_prune failed"
[ ! -e "$P3/20261201T010000Z-v0.1.0-to-v0.2.0.dump" ] || fail "the oldest pre-deploy dump was kept"
[ "$(find "$P3" -type f | wc -l)" -eq 4 ] || fail "pruning to 2 removed more than the oldest pre-deploy dump"
if backup_prune "$P3" "$BACKUP_NAME_PREDEPLOY" 0 2>/dev/null; then fail "keep 0 was accepted"; fi
[ "$(backup_count "$P3" "$BACKUP_NAME_PREDEPLOY")" -eq 2 ] || fail "keep 0 removed a file"
P4="$WORK/prune4"
mkdir -p "$P4"
: >"$P4/20261201T010000Z.dump"
: >"$P4/20261202T010000Z.dump"
: >"$P4/latest.dump"
[ "$(backup_newest "$P4" "$BACKUP_NAME_PRERESTORE")" = "$P4/20261202T010000Z.dump" ] || fail "prerestore names not matched"
ok "pre-deploy and pre-restore names: only those count; keep 0 refused"

echo "== backup_restorable_dump (what izi-restore accepts)"
R="$WORK/rbase"
mkdir -p "$R/daily" "$R/weekly" "$R/predeploy" "$R/prerestore" "$R/bucket/current/photos" "$R/daily/sub"
for f in daily/2026-12-01.dump weekly/2026-11-29.dump predeploy/20261201T010000Z-v0.1.0-to-v0.2.0.dump \
  prerestore/20261201T010000Z.dump bucket/current/photos/2026-12-01.dump bucket/current/x.dump \
  daily/manual.dump daily/2026-12-01.dump.partial daily/sub/2026-12-02.dump predeploy/2026-12-01.dump; do
  : >"$R/$f"
done
for f in daily/2026-12-01.dump weekly/2026-11-29.dump predeploy/20261201T010000Z-v0.1.0-to-v0.2.0.dump \
  prerestore/20261201T010000Z.dump; do
  [ "$(backup_restorable_dump "$R" "$R/$f")" = "$(realpath "$R/$f")" ] || fail "$f was refused"
done
[ "$(backup_restorable_dump "$R" "$R/bucket/../daily/2026-12-01.dump")" = "$(realpath "$R/daily/2026-12-01.dump")" ] ||
  fail "a path with .. was not resolved"
for f in bucket/current/photos/2026-12-01.dump bucket/current/x.dump daily/manual.dump daily/2026-12-01.dump.partial \
  daily/sub/2026-12-02.dump predeploy/2026-12-01.dump daily/missing.dump daily; do
  if backup_restorable_dump "$R" "$R/$f" >/dev/null 2>&1; then fail "$f was accepted"; fi
done
ln -s "$R/bucket/current/photos/2026-12-01.dump" "$R/daily/2026-12-03.dump" 2>/dev/null &&
  if [ -L "$R/daily/2026-12-03.dump" ] && backup_restorable_dump "$R" "$R/daily/2026-12-03.dump" >/dev/null 2>&1; then
    fail "a symlink into the bucket mirror was accepted"
  fi
ok "only correctly named files directly in daily, weekly, predeploy or prerestore"

echo "== backup_prune_dated_dirs"
D="$WORK/deleted"
mkdir -p "$D/2026-11-05" "$D/2026-11-07" "$D/notadate"
: >"$D/2026-11-05/x"
backup_prune_dated_dirs "$D" 30 "$TODAY" || fail "backup_prune_dated_dirs failed"
[ ! -e "$D/2026-11-05" ] || fail "the 31-day-old directory was kept"
[ -d "$D/2026-11-07" ] || fail "the 29-day-old directory was removed"
[ -d "$D/notadate" ] || fail "a directory that is not a date was removed"
ok "31 days old removed, 29 days old kept"

echo "== backup_restore_db (what izi-restore runs)"
psql_beta "INSERT INTO items VALUES (4,'d');" || fail "could not insert the 4th row"
[ "$(psql_beta 'SELECT count(*) FROM items')" = 4 ] || fail "expected 4 rows before the restore"
backup_restore_db "$PROJECT" "$DUMP" || fail "backup_restore_db failed"
[ "$(psql_beta 'SELECT count(*) FROM items')" = 3 ] || fail "expected 3 rows after the restore"
ok "restore brings back the 3 rows of the dump"

echo "== backup_restore_test"
tables="$(backup_restore_test "$DUMP")" || fail "the restore test failed on a good dump"
[ "$tables" = 3 ] || fail "the restore test reported '$tables' tables, expected 3"
[ -z "$(docker ps -aq --filter name=^izi-restore-test$)" ] || fail "the restore-test container was left behind"
if backup_restore_test "$WORK/cut-60.dump" >/dev/null 2>&1; then fail "the restore test passed a truncated dump"; fi
[ -z "$(docker ps -aq --filter name=^izi-restore-test$)" ] || fail "the restore-test container was left behind after a failure"
ok "good dump passes ($tables tables), truncated dump fails, container removed"

echo "== backup_write_status"
S="$WORK/status"
mkdir -p "$S"
backup_write_status "$S/backup.json" ok 1000 2000 || fail "backup_write_status ok failed"
if linux; then [ "$(mode_of "$S/backup.json")" = 644 ] || fail "backup.json has mode $(mode_of "$S/backup.json")"; fi
parse() {
  (cd "$DEPLOY_DIR/www" && node --input-type=module -e "
    import { readFileSync } from 'node:fs';
    import { parseBackupStatus } from './status-model.js';
    const s = parseBackupStatus(readFileSync(0, 'utf8'));
    console.log(s ? s.result + ' ' + s.totalBytes : 'null');" <"$1")
}
[ "$(parse "$S/backup.json")" = "ok 3000" ] || fail "ok status parses as '$(parse "$S/backup.json")'"
backup_write_status "$S/backup.json" failed || fail "backup_write_status failed failed"
[ "$(parse "$S/backup.json")" = "failed null" ] || fail "failed status parses as '$(parse "$S/backup.json")'"
if backup_write_status "$S/backup.json" maybe 2>/dev/null; then fail "result 'maybe' was accepted"; fi
if backup_write_status "$S/backup.json" ok 1x 2 2>/dev/null; then fail "a non-numeric size was accepted"; fi
[ "$(parse "$S/backup.json")" = "failed null" ] || fail "a refused write changed the file"
[ "$(ls -A "$S")" = backup.json ] || fail "a temp file was left in the status directory"
ok "ok and failed records parse with status-model.js; bad input refused"

echo "== backup_human_bytes"
[ "$(backup_human_bytes 412000000)" = "412 MB" ] || fail "412000000 -> '$(backup_human_bytes 412000000)'"
[ "$(backup_human_bytes 1500000000)" = "1.5 GB" ] || fail "1500000000 -> '$(backup_human_bytes 1500000000)'"
[ "$(backup_human_bytes 0)" = "0 B" ] || fail "0 -> '$(backup_human_bytes 0)'"
[ "$(backup_human_bytes 999)" = "999 B" ] || fail "999 -> '$(backup_human_bytes 999)'"
for n in 0 999 1049 1050 9940 9960 999999 412000000 1500000000; do
  js="$(cd "$DEPLOY_DIR/www" && node --input-type=module -e "
    import { formatBytes } from './status-model.js'; console.log(formatBytes($n));")"
  [ "$(backup_human_bytes "$n")" = "$js" ] || fail "$n -> '$(backup_human_bytes "$n")', formatBytes says '$js'"
done
ok "sizes formatted like the status page's formatBytes"

echo "== backup_copy_secret_file / backup_copy_secret_dir"
SEC="$WORK/secrets"
mkdir -p "$SEC" "$WORK/keystore/sub"
printf 'K=v\n' >"$WORK/src.env"
printf 'ks' >"$WORK/keystore/sub/key.jks"
backup_copy_secret_file "$WORK/src.env" "$SEC/beta.env" || fail "copying a secret file failed"
cmp -s "$WORK/src.env" "$SEC/beta.env" || fail "the secret file copy differs"
backup_copy_secret_dir "$WORK/keystore" "$SEC/android-keystore" || fail "copying the keystore failed"
printf 'ks2' >"$WORK/keystore/sub/key.jks"
backup_copy_secret_dir "$WORK/keystore" "$SEC/android-keystore" || fail "copying the keystore again failed"
[ "$(cat "$SEC/android-keystore/sub/key.jks")" = ks2 ] || fail "the keystore copy was not replaced"
[ ! -e "$SEC/android-keystore.new" ] || fail "a temp keystore directory was left behind"
if linux; then
  [ "$(mode_of "$SEC/beta.env")" = 600 ] || fail "the secret file has mode $(mode_of "$SEC/beta.env")"
  [ "$(mode_of "$SEC/android-keystore")" = 700 ] || fail "the keystore dir has mode $(mode_of "$SEC/android-keystore")"
  [ "$(mode_of "$SEC/android-keystore/sub/key.jks")" = 600 ] || fail "a keystore file is not mode 600"
fi
if backup_copy_secret_file "$WORK/missing.env" "$SEC/missing.env" 2>/dev/null; then fail "copying a missing file succeeded"; fi
ok "secrets copied privately, the keystore copy is replaced as a whole"
