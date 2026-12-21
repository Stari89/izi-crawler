#!/usr/bin/env bash
# Shared by resolve-ref.sh and publish-page.sh. Source it; it only defines functions.

# valid_ref_name <name>: returns 0 when the name is a safe branch or tag name, 1 otherwise. Prints nothing.
# Safe: starts with a letter or digit, then letters, digits and . _ / # -, with no '..' or '//',
# no trailing '/', and no '.lock' ending.
valid_ref_name() {
  local name="${1-}"
  local pattern='^[A-Za-z0-9][A-Za-z0-9._/#-]*$'
  [[ "$name" =~ $pattern ]] || return 1
  case "$name" in
    *..* | *//* | */ | *.lock) return 1 ;;
  esac
  return 0
}
