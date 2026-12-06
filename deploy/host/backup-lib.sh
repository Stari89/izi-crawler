#!/bin/bash
# Backup helpers for the beta environment, meant to be sourced. Installed root-owned at
# /usr/local/lib/izi-crawler/backup-lib.sh and sourced by the root entry points in /usr/local/sbin/
# (izi-backup, izi-backup-predeploy, izi-restore-test, izi-restore), which set PATH and the shell options.
# This file sets neither, so deploy/host/test/rehearse-backup.sh can source it on a dev PC or in CI.
#
# Every function takes its paths and names as arguments and reads no configuration from the environment.
# Each step is checked explicitly (`|| return 1`), so a function fails closed even when it is called in an
# `if` or `||` context, where `set -e` does not apply. Logs go to stderr; stdout carries results only.
# Secrets in .env files are read with grep, never sourced and never printed.

BACKUP_PG_IMAGE=postgis/postgis:18-3.7
BACKUP_RCLONE_IMAGE=rclone/rclone:1.76.0
BACKUP_OPS_ENV=/srv/izi-crawler/ops/.env
BACKUP_NOTIFY_SCRIPT=/usr/local/lib/izi-crawler/notify-discord.sh
BACKUP_RESTORE_TEST_NAME=izi-restore-test

backup_log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

# backup_host_path <path>: the path as the Docker CLI needs it. Identity on Linux; on Git Bash (dev PC
# rehearsals only) a Windows path, used together with MSYS_NO_PATHCONV=1.
backup_host_path() {
  case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) cygpath -m "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# backup_require_mount <mountpoint>: fails unless <mountpoint> is a mount point.
backup_require_mount() {
  if ! mountpoint -q -- "$1"; then
    backup_log "error: $1 is not a mount point"
    return 1
  fi
}

# backup_find_container <project> <service>: prints the ID of the one running container of a Compose
# service. Fails if there is none or more than one.
backup_find_container() {
  local project="$1" service="$2" ids count
  ids="$(docker ps -q --no-trunc \
    --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$service" \
    --filter "label=com.docker.compose.oneoff=False" \
    --filter status=running)" || return 1
  count="$(printf '%s' "$ids" | grep -c . || true)"
  if [ "$count" -ne 1 ]; then
    backup_log "error: expected one running $service container in $project, found $count"
    return 1
  fi
  printf '%s\n' "$ids"
}

# backup_verify_dump <file>: fails unless <file> is non-empty and pg_restore can read all of it. pg_restore
# turns the whole archive into SQL (discarded), so a dump cut short anywhere fails, not only one whose table
# of contents is damaged (--list would read only the front of the file).
backup_verify_dump() {
  local file="$1"
  if [ ! -s "$file" ]; then
    backup_log "error: $file is missing or empty"
    return 1
  fi
  if ! MSYS_NO_PATHCONV=1 docker run --rm -i --network none --entrypoint pg_restore "$BACKUP_PG_IMAGE" -f /dev/null \
    <"$file" >/dev/null; then
    backup_log "error: pg_restore cannot read $file"
    return 1
  fi
}

# backup_dump_db <project> <out_file>: pg_dump -Fc of the project's database (as $POSTGRES_USER on
# $POSTGRES_DB, local socket, no password), streamed to <out_file>.partial, verified, then renamed to
# <out_file> with mode 600. The parent directory must exist. On failure nothing is left behind.
backup_dump_db() {
  local project="$1" out="$2" id partial
  partial="$out.partial"
  id="$(backup_find_container "$project" postgres)" || return 1
  rm -f -- "$partial" || return 1
  # umask 077 in a subshell: the partial file is never readable by others, even for a moment.
  if ! (umask 077 && docker exec "$id" sh -c 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$partial"); then
    backup_log "error: pg_dump failed for $project"
    rm -f -- "$partial"
    return 1
  fi
  if ! backup_verify_dump "$partial"; then
    rm -f -- "$partial"
    return 1
  fi
  if ! chmod 600 -- "$partial" || ! mv -f -- "$partial" "$out"; then
    backup_log "error: could not move the dump to $out"
    rm -f -- "$partial"
    return 1
  fi
  backup_log "dumped $project to $out"
}

# backup_env_value <env_file> <key> <regex>: prints the value of KEY=... from an env file (by grep, never
# sourced). Fails if it is missing or does not match <regex> (anchored). Never logs the value.
backup_env_value() {
  local file="$1" key="$2" re="$3" value
  value="$(grep -E "^$key=" -- "$file" 2>/dev/null | head -n 1 | cut -d= -f2-)" || value=""
  if ! [[ $value =~ ^$re$ ]]; then
    backup_log "error: $key is missing or invalid in $file"
    return 1
  fi
  printf '%s\n' "$value"
}

# _backup_rclone_env <env_file>: writes the rclone remote "src" (the project's Garage, as seen on the
# project's network) with the credentials from <env_file> to a new mode-600 temp file and prints its path.
# The caller removes it.
_backup_rclone_env() {
  local env_file="$1" access secret envf
  access="$(backup_env_value "$env_file" S3_ACCESS_KEY '[A-Za-z0-9]+')" || return 1
  secret="$(backup_env_value "$env_file" S3_SECRET_KEY '[A-Za-z0-9]+')" || return 1
  envf="$(umask 077 && mktemp)" || return 1
  if ! {
    echo "RCLONE_CONFIG_SRC_TYPE=s3"
    echo "RCLONE_CONFIG_SRC_PROVIDER=Other"
    echo "RCLONE_CONFIG_SRC_ENDPOINT=http://garage:3900"
    echo "RCLONE_CONFIG_SRC_REGION=garage"
    echo "RCLONE_CONFIG_SRC_FORCE_PATH_STYLE=true"
    echo "RCLONE_CONFIG_SRC_NO_CHECK_BUCKET=true"
    echo "RCLONE_CONFIG_SRC_ACCESS_KEY_ID=$access"
    echo "RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY=$secret"
  } >"$envf"; then
    rm -f -- "$envf"
    return 1
  fi
  printf '%s\n' "$envf"
}

# backup_sync_bucket <env_file> <project> <dest_current> <dest_deleted_dir>: mirrors the project's bucket
# into <dest_current>; objects deleted or replaced since the last run move to <dest_deleted_dir>. rclone
# runs in a container on <project>_default; the credentials reach it through a mode-600 temp env file.
backup_sync_bucket() {
  local env_file="$1" project="$2" current="$3" deleted="$4" bucket envf rc=0
  bucket="$(backup_env_value "$env_file" S3_BUCKET '[a-z0-9][a-z0-9.-]*')" || return 1
  mkdir -p -- "$current" "$deleted" || return 1
  envf="$(_backup_rclone_env "$env_file")" || return 1
  MSYS_NO_PATHCONV=1 docker run --rm --network "${project}_default" \
    --env-file "$(backup_host_path "$envf")" \
    -v "$(backup_host_path "$current"):/backup/current" \
    -v "$(backup_host_path "$deleted"):/backup/deleted" \
    "$BACKUP_RCLONE_IMAGE" --config "" sync "src:$bucket" /backup/current --backup-dir /backup/deleted || rc=$?
  rm -f -- "$envf"
  if [ "$rc" -ne 0 ]; then
    backup_log "error: rclone sync of $project's bucket failed (exit $rc)"
    return 1
  fi
  backup_log "synced $project's bucket to $current"
}

# backup_restore_bucket <env_file> <project> <src_current>: copies a bucket mirror back into the project's
# bucket (rclone copy: missing and changed objects are uploaded, nothing in the bucket is deleted). The
# mirror is mounted read-only.
backup_restore_bucket() {
  local env_file="$1" project="$2" current="$3" bucket envf rc=0
  bucket="$(backup_env_value "$env_file" S3_BUCKET '[a-z0-9][a-z0-9.-]*')" || return 1
  [ -d "$current" ] || {
    backup_log "error: $current is not a directory"
    return 1
  }
  envf="$(_backup_rclone_env "$env_file")" || return 1
  MSYS_NO_PATHCONV=1 docker run --rm --network "${project}_default" \
    --env-file "$(backup_host_path "$envf")" \
    -v "$(backup_host_path "$current"):/backup/current:ro" \
    "$BACKUP_RCLONE_IMAGE" --config "" copy /backup/current "src:$bucket" || rc=$?
  rm -f -- "$envf"
  if [ "$rc" -ne 0 ]; then
    backup_log "error: rclone copy into $project's bucket failed (exit $rc)"
    return 1
  fi
  backup_log "copied $current into $project's bucket"
}

# Names of the dumps each directory holds (anchored ERE on the file name). Only names that match count as
# backups: anything else (a manual copy, a *.partial) is never counted, pruned or picked for a restore test.
BACKUP_NAME_DATED='[0-9]{4}-[0-9]{2}-[0-9]{2}\.dump'
BACKUP_NAME_PREDEPLOY='[0-9]{8}T[0-9]{6}Z-v[0-9]+\.[0-9]+\.[0-9]+-to-v[0-9]+\.[0-9]+\.[0-9]+\.dump'
BACKUP_NAME_PRERESTORE='[0-9]{8}T[0-9]{6}Z\.dump'

# _backup_list <dir> <name_regex>: regular files (not symlinks) directly in <dir> whose name matches
# <name_regex> as a whole, sorted by name (C locale), one per line. Backup names contain no whitespace.
_backup_list() {
  local dir="$1" re="$2" f
  for f in "$dir"/*; do
    [ -f "$f" ] && [ ! -L "$f" ] || continue
    [[ ${f##*/} =~ ^$re$ ]] || continue
    printf '%s\n' "$f"
  done | LC_ALL=C sort
}

# backup_count <dir> <name_regex>: number of files _backup_list finds.
backup_count() {
  _backup_list "$1" "$2" | grep -c . || true
}

# backup_newest <dir> <name_regex>: prints the newest matching file by name; fails if there is none.
backup_newest() {
  local f
  f="$(_backup_list "$1" "$2" | tail -n 1)"
  if [ -z "$f" ]; then
    backup_log "error: no backups in $1"
    return 1
  fi
  printf '%s\n' "$f"
}

# backup_restorable_dump <base> <path>: resolves <path> (symlinks, ..) and prints it if it is a regular
# file directly in <base>/daily or <base>/weekly (YYYY-MM-DD.dump), <base>/predeploy or <base>/prerestore,
# named as the backup scripts name them. Fails with a message otherwise.
backup_restorable_dump() {
  local base file dir name re
  base="$(realpath -e -- "$1" 2>/dev/null)" || {
    backup_log "error: $1 does not exist"
    return 1
  }
  file="$(realpath -e -- "$2" 2>/dev/null)" || {
    backup_log "error: $2 does not exist"
    return 1
  }
  dir="${file%/*}"
  name="${file##*/}"
  case "$dir" in
    "$base/daily" | "$base/weekly") re="$BACKUP_NAME_DATED" ;;
    "$base/predeploy") re="$BACKUP_NAME_PREDEPLOY" ;;
    "$base/prerestore") re="$BACKUP_NAME_PRERESTORE" ;;
    *)
      backup_log "error: $file is not in $base/daily, weekly, predeploy or prerestore"
      return 1
      ;;
  esac
  if ! [[ $name =~ ^$re$ ]]; then
    backup_log "error: $name is not a backup file name for $dir"
    return 1
  fi
  if [ ! -f "$file" ]; then
    backup_log "error: $file is not a regular file"
    return 1
  fi
  printf '%s\n' "$file"
}

# backup_prune <dir> <name_regex> <keep>: keeps the newest <keep> matching files by name (names sort by
# time) and deletes the other matching files. Never deletes when there are <keep> or fewer; files that do
# not match are left alone; <keep> must be at least 1.
backup_prune() {
  local dir="$1" re="$2" keep="$3" files=() f n
  if ! [[ $keep =~ ^[1-9][0-9]*$ ]]; then
    backup_log "error: keep must be a positive number, got '$keep'"
    return 1
  fi
  while IFS= read -r f; do files+=("$f"); done < <(_backup_list "$dir" "$re")
  n=${#files[@]}
  if [ "$n" -le "$keep" ]; then return 0; fi
  for f in "${files[@]:0:n-keep}"; do
    rm -f -- "$f" || return 1
    backup_log "pruned $f"
  done
}

# backup_prune_dated_dirs <dir> <days> <today>: removes YYYY-MM-DD subdirectories of <dir> more than
# <days> days before <today> (YYYY-MM-DD). Anything else in <dir> is left alone.
backup_prune_dated_dirs() {
  local dir="$1" days="$2" today="$3" today_s d name d_s
  if ! [[ $days =~ ^[1-9][0-9]*$ ]]; then
    backup_log "error: days must be a positive number, got '$days'"
    return 1
  fi
  today_s="$(date -u -d "$today" +%s 2>/dev/null)" && [[ $today =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || {
    backup_log "error: today must be YYYY-MM-DD, got '$today'"
    return 1
  }
  for d in "$dir"/*; do
    [ -d "$d" ] && [ ! -L "$d" ] || continue
    name="$(basename -- "$d")"
    [[ $name =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || continue
    d_s="$(date -u -d "$name" +%s 2>/dev/null)" || continue
    if [ $(((today_s - d_s) / 86400)) -gt "$days" ]; then
      rm -rf -- "$d" || return 1
      backup_log "pruned $d"
    fi
  done
}

# backup_restore_db <project> <dump>: replaces the project's database with <dump>, inside the postgres
# container as $POSTGRES_USER: dropdb --force, createdb, pg_restore from stdin in one transaction.
# Callers stop the API first. Destructive.
backup_restore_db() {
  local project="$1" dump="$2" id
  [ -f "$dump" ] || {
    backup_log "error: $dump is not a file"
    return 1
  }
  id="$(backup_find_container "$project" postgres)" || return 1
  docker exec "$id" sh -c 'dropdb -U "$POSTGRES_USER" --force --if-exists "$POSTGRES_DB" &&
    createdb -U "$POSTGRES_USER" -T template0 "$POSTGRES_DB"' || {
    backup_log "error: could not recreate the database of $project"
    return 1
  }
  docker exec -i "$id" sh -c 'exec pg_restore -U "$POSTGRES_USER" --no-owner --single-transaction -d "$POSTGRES_DB"' \
    <"$dump" || {
    backup_log "error: pg_restore into $project failed; the database is empty"
    return 1
  }
  backup_log "restored $dump into $project"
}

# backup_restore_test <dump>: restores <dump> into a throwaway container (no network, random password,
# always removed) and checks it: at least one table in public besides PostGIS's spatial_ref_sys, and at
# least one row in migrations. Prints that table count on stdout.
backup_restore_test() {
  local dump="$1" name="$BACKUP_RESTORE_TEST_NAME" rc=0 tables
  [ -s "$dump" ] || {
    backup_log "error: $dump is missing or empty"
    return 1
  }
  if [ -n "$(docker ps -aq --filter "name=^$name\$")" ]; then
    backup_log "removing a leftover $name container"
    docker rm -f "$name" >/dev/null || return 1
  fi
  tables="$(_backup_restore_test_run "$name" "$dump")" || rc=$?
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ "$rc" -ne 0 ]; then return 1; fi
  printf '%s\n' "$tables"
}

_backup_restore_test_run() {
  local name="$1" dump="$2" pw i tables migrations
  pw="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')" || return 1
  # The password reaches docker through its environment, not argv.
  POSTGRES_PASSWORD="$pw" docker run -d --name "$name" --network none -e POSTGRES_PASSWORD \
    "$BACKUP_PG_IMAGE" >/dev/null || return 1
  # TCP only answers once the image's init phase (socket-only temporary server) is over.
  for i in $(seq 1 90); do
    if docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres 2>/dev/null; then break; fi
    if [ "$i" -eq 90 ]; then
      backup_log "error: the restore-test database did not start"
      return 1
    fi
    sleep 2
  done
  docker exec "$name" createdb -U postgres -T template0 restore_test || return 1
  docker exec -i "$name" pg_restore -U postgres --no-owner --exit-on-error -d restore_test <"$dump" || {
    backup_log "error: pg_restore failed in the restore test"
    return 1
  }
  tables="$(docker exec "$name" psql -U postgres -d restore_test -qAt -v ON_ERROR_STOP=1 -c \
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'spatial_ref_sys'")" ||
    return 1
  if ! [[ $tables =~ ^[0-9]+$ ]] || [ "$tables" -lt 1 ]; then
    backup_log "error: the restored database has no tables in public"
    return 1
  fi
  migrations="$(docker exec "$name" psql -U postgres -d restore_test -qAt -v ON_ERROR_STOP=1 -c \
    'SELECT count(*) FROM migrations')" || return 1
  if ! [[ $migrations =~ ^[0-9]+$ ]] || [ "$migrations" -lt 1 ]; then
    backup_log "error: the restored migrations table is empty"
    return 1
  fi
  printf '%s\n' "$tables"
}

# backup_write_status <file> <ok|failed> [database_bytes photos_bytes]: atomically writes the status
# page's backup.json, mode 644. ok needs both sizes; failed takes none. The directory must exist.
# The status directory belongs to the runner user, so root touches nothing there by a path that user could
# have prepared: the temp file has an unpredictable name, is created exclusively (noclobber) with its final
# mode (umask 022, no chmod) and is renamed over <file> (rename replaces a symlink, never follows it).
backup_write_status() {
  local file="$1" result="$2" db="${3:-}" photos="${4:-}" at json tmp suffix
  at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  case "$result" in
    ok)
      if ! [[ $db =~ ^[0-9]+$ && $photos =~ ^[0-9]+$ ]]; then
        backup_log "error: ok status needs two byte counts"
        return 1
      fi
      json="$(printf '{"at":"%s","result":"ok","databaseBytes":%s,"photosBytes":%s}' "$at" "$db" "$photos")"
      ;;
    failed) json="$(printf '{"at":"%s","result":"failed"}' "$at")" ;;
    *)
      backup_log "error: result must be ok or failed, got '$result'"
      return 1
      ;;
  esac
  suffix="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')" || return 1
  [ -n "$suffix" ] || return 1
  tmp="$(dirname -- "$file")/.backup-status.$suffix"
  if ! (umask 022 && set -C && printf '%s\n' "$json" >"$tmp"); then
    backup_log "error: could not write $tmp"
    return 1
  fi
  if ! mv -f -- "$tmp" "$file"; then
    rm -f -- "$tmp"
    return 1
  fi
}

# backup_bytes <path>: size in bytes of a file, or the sum of the file sizes in a directory tree
# (directory entries themselves are not counted, so an empty tree is 0).
backup_bytes() {
  find "$1" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d\n", s }'
}

# backup_human_bytes <n>: like the status page's formatBytes: base 1000, B/KB/MB/GB, one decimal under 10.
backup_human_bytes() {
  awk -v n="$1" 'BEGIN {
    split("B KB MB GB", u, " "); v = n; i = 1
    while (v >= 1000 && i < 4) { v /= 1000; i++ }
    if (i == 1) printf "%d B\n", v
    else if (v < 10) printf "%.1f %s\n", int(v * 10 + 0.5) / 10, u[i]
    else printf "%d %s\n", int(v + 0.5), u[i]
  }'
}

# backup_copy_secret_file <src> <dest>: copies a file to <dest>, mode 600, through a temp file.
backup_copy_secret_file() {
  local src="$1" dest="$2"
  [ -f "$src" ] || {
    backup_log "error: $src is not a file"
    return 1
  }
  if ! install -m 600 -- "$src" "$dest.new" || ! mv -f -- "$dest.new" "$dest"; then
    rm -f -- "$dest.new"
    return 1
  fi
}

# backup_copy_secret_dir <src> <dest>: replaces <dest> with a copy of directory <src>; directories mode
# 700, files mode 600.
backup_copy_secret_dir() {
  local src="$1" dest="$2"
  [ -d "$src" ] || {
    backup_log "error: $src is not a directory"
    return 1
  }
  rm -rf -- "$dest.new" || return 1
  if ! cp -R -- "$src" "$dest.new" ||
    ! find "$dest.new" -type d -exec chmod 700 {} + ||
    ! find "$dest.new" -type f -exec chmod 600 {} + ||
    ! rm -rf -- "$dest" ||
    ! mv -- "$dest.new" "$dest"; then
    rm -rf -- "$dest.new"
    return 1
  fi
}

# backup_stop_service <project> <service>: stops the service's running containers, if any.
backup_stop_service() {
  local project="$1" service="$2" ids
  ids="$(docker ps -q \
    --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=$service" \
    --filter status=running)" || return 1
  if [ -z "$ids" ]; then
    backup_log "$service of $project is not running"
    return 0
  fi
  # shellcheck disable=SC2086 # one ID per word
  docker stop $ids >/dev/null || return 1
  backup_log "stopped $service of $project"
}

# backup_notify <message>: posts to Discord with the webhook URL from the ops .env (read by grep, passed
# only to notify-discord.sh's environment, never printed). Never fails: a notification must not mask the
# result it reports. Without the file or the key, notify-discord.sh logs a warning and does nothing.
backup_notify() {
  local url=""
  if [ -f "$BACKUP_OPS_ENV" ]; then
    url="$(grep -E '^DISCORD_WEBHOOK_URL=' -- "$BACKUP_OPS_ENV" 2>/dev/null | head -n 1 | cut -d= -f2-)" || url=""
    url="${url%\"}"
    url="${url#\"}"
  fi
  DISCORD_WEBHOOK_URL="$url" bash "$BACKUP_NOTIFY_SCRIPT" "$1" || true
}
