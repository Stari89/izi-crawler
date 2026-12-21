#!/usr/bin/env bash
# Shared helpers, meant to be sourced.

IZI_ROOT="${IZI_ROOT:-/srv/izi-crawler}"
# IZI_PROJECT_PREFIX (compose.sh, default "izi") is for rehearsals only: it keeps their Compose project
# apart from the real izi-<env> ones. Never set it for a real environment.

# env_dir <env>: directory holding one environment's compose file, .env, deployed.env and data/.
env_dir() {
  printf '%s/%s\n' "$IZI_ROOT" "$1"
}

# require_env_name <env>: only staging and beta exist; anything else exits 2.
require_env_name() {
  case "${1:-}" in
    staging | beta) ;;
    *)
      echo "error: environment must be 'staging' or 'beta', got '${1:-}'" >&2
      exit 2
      ;;
  esac
}

# log <msg>: timestamped line on stderr.
log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

# require_staged_version <version> <history_file>: exit 2 unless the file is a JSON array with an entry
# whose .version equals <version> (deploy.sh writes it on every successful staging deploy).
require_staged_version() {
  local version="$1" file="$2"
  if [ ! -f "$file" ]; then
    echo "error: $version has not been deployed to staging (no $file)" >&2
    exit 2
  fi
  if ! jq -e --arg v "$version" 'type == "array" and any(.[]; type == "object" and .version == $v)'     <"$file" >/dev/null 2>&1; then
    echo "error: $version is not in the staging history ($file); deploy it to staging first" >&2
    exit 2
  fi
}

# env_default <env> <key>: the value an upgraded .env gets for a key added since it was made (init-env.sh
# uses it for the ports and the origin too); returns 1 for any other key. A fixed default for every key but
# AUTH_TOKEN_SECRET, the one generated value: made fresh each time it is asked for.
env_default() {
  case "$1:$2" in
    staging:API_HOST_PORT) echo 3100 ;;
    beta:API_HOST_PORT) echo 3200 ;;
    staging:GARAGE_HOST_PORT) echo 9100 ;;
    beta:GARAGE_HOST_PORT) echo 9200 ;;
    staging:WEB_HOST_PORT) echo 8100 ;;
    beta:WEB_HOST_PORT) echo 8200 ;;
    staging:CORS_ORIGINS) echo https://staging.izi-crawler.dko.si ;;
    beta:CORS_ORIGINS) echo https://beta.izi-crawler.dko.si ;;
    *:AUTH_TOKEN_SECRET) openssl rand -hex 32 ;;
    *) return 1 ;;
  esac
}

# ensure_env_keys <env> <file> <key...>: appends KEY=<env_default> for each key the file has no line for.
# Existing lines are never changed; appending keeps the file's mode and owner. Logs key names only.
ensure_env_keys() {
  local env="$1" file="$2" key value
  shift 2
  for key in "$@"; do
    grep -qE "^${key}=" "$file" && continue
    value="$(env_default "$env" "$key")" || {
      echo "error: no default for $key in $env" >&2
      return 1
    }
    # A last line without its newline would be joined to the new one.
    if [ -s "$file" ] && [ "$(tail -c 1 "$file" | wc -l)" -eq 0 ]; then
      printf '\n' >>"$file" || return 1
    fi
    printf '%s=%s\n' "$key" "$value" >>"$file" || return 1
    log "added $key to $file"
  done
}

# require_image <ref>: exit 2 unless the image exists: locally with IZI_SKIP_PULL=1 (rehearsals), otherwise
# in the registry (docker manifest inspect, with the caller's DOCKER_CONFIG login).
require_image() {
  local ref="$1"
  if [ "${IZI_SKIP_PULL:-}" = "1" ]; then
    docker image inspect "$ref" >/dev/null 2>&1 && return 0
    echo "error: image $ref not found locally (IZI_SKIP_PULL=1): build or tag it first, or the tag was built before the web image existed" >&2
  else
    docker manifest inspect "$ref" >/dev/null && return 0
    echo "error: cannot find image $ref in the registry (docker's error is above): CI has not pushed it yet, the registry login failed, or the tag was built before the web image existed" >&2
  fi
  exit 2
}

# require_same_build <api_ref> <web_ref> <tag>: exit 1 unless both images, already local (pulled, or local
# with IZI_SKIP_PULL=1), report the same version: the API's APP_VERSION and the web's /srv/version.json.
# For main the two images can come from different commits while CI is still pushing one of them.
require_same_build() {
  local api_ref="$1" web_ref="$2" tag="$3" api_version web_version
  api_version="$(docker image inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$api_ref" 2>/dev/null |
    sed -n 's/^APP_VERSION=//p' || true)"
  # No path rewriting of /srv/version.json under Git Bash (rehearsals on Windows).
  web_version="$(MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --entrypoint cat "$web_ref" /srv/version.json 2>/dev/null |
    jq -r '.version // empty' 2>/dev/null || true)"
  if [ -z "$api_version" ] || [ -z "$web_version" ] || [ "$api_version" != "$web_version" ]; then
    log "the API image (${api_version:-unreadable}) and the web image (${web_version:-unreadable}) of $tag are not the same build; CI may still be pushing one of them, retry when both image jobs are green"
    exit 1
  fi
}

# version_matches <tag> <version>: a deploy of main accepts any sha-<hex> version (the image reports the
# commit it was built from); any other tag accepts only itself.
version_matches() {
  case "$1" in
    main) [[ "$2" =~ ^sha-[0-9a-f]{7,40}$ ]] ;;
    *) [ "$2" = "$1" ] ;;
  esac
}
