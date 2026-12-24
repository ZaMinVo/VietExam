#!/bin/sh
# Build the checked-out commit and start it. If it does not become healthy, the previous version is started again.
#   ./deploy.sh              deploy HEAD
#   ./deploy.sh rollback     go back to the version before the current one
set -eu
cd "$(dirname "$0")"
releases=.releases # one image tag per line, newest last; only versions that became healthy

current() { tail -n 1 "$releases" 2>/dev/null || true; }
previous() { tail -n 2 "$releases" 2>/dev/null | head -n 1; }
up() { RELAY_TAG="$1" docker compose up -d --no-build --wait --wait-timeout "${WAIT_SECONDS:-60}"; }

# Versions from before the web image existed cannot be started by this script.
web_missing() { ! docker image inspect "vietexam-web:$1" >/dev/null 2>&1; }
by_hand() { echo "No web image for $1. Go back by hand: git checkout $1 && deploy/deploy.sh" >&2; }

if [ "${1:-}" = rollback ]; then
  [ "$(wc -l < "$releases" 2>/dev/null || echo 0)" -ge 2 ] || { echo "No earlier version to roll back to." >&2; exit 1; }
  target=$(previous)
  if web_missing "$target"; then by_hand "$target"; exit 1; fi
  docker image inspect "vietexam-relay:$target" >/dev/null
  up "$target"
  sed '$d' "$releases" > "$releases.tmp" && mv "$releases.tmp" "$releases"
  echo "Rolled back to $target."
  exit 0
fi

# A tag must stand for exactly one set of sources, or a rollback would not restore them.
sources=". ../apps/relay ../apps/web ../packages/core ../package.json ../package-lock.json ../tsconfig.base.json"
# shellcheck disable=SC2086 # one path per word
[ -z "$(git status --porcelain -- $sources)" ] || { echo "Uncommitted changes in deployed sources." >&2; exit 1; }
tag=$(git rev-parse --short=12 HEAD)
old=$(current)
RELAY_TAG="$tag" docker compose build relay caddy
if up "$tag"; then
  [ "$tag" = "$old" ] || echo "$tag" >> "$releases"
  echo "Deployed $tag."
else
  echo "Version $tag did not become healthy." >&2
  if [ -n "$old" ]; then
    if web_missing "$old"; then
      by_hand "$old"
    else
      up "$old" && echo "Restored $old." >&2
    fi
  fi
  exit 1
fi
