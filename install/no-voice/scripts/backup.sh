#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")/.."
dir=${1:-./backups}
. ./scripts/archive-password.sh
mkdir -p "$dir"
tmp=$(mktemp "$dir/.roam-XXXXXXXX")
name="$dir/roam-$(date -u +%Y%m%dT%H%M%SZ)-${tmp##*.roam-}.roam.enc"
restart=0
cleanup() {
  status=$?
  trap - EXIT HUP INT TERM
  rm -f "$tmp"
  if [ "$restart" = 1 ]; then docker compose start app >&2 || status=1; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
running=$(docker compose ps --status running --services app)
if [ "$running" = "app" ]; then
  restart=1
  docker compose stop app >&2
fi
docker compose run --rm --no-deps -T -e ROAM_BACKUP_PASSPHRASE app node server/manage.mjs backup > "$tmp"
mv "$tmp" "$name"
printf '備份完成 %s\n' "$name"
