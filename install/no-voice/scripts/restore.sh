#!/bin/sh
set -eu
umask 077
archive=${1:?請指定備份檔案}
exec 3< "$archive"
cd "$(dirname "$0")/.."
case "$archive" in
  *.roam.enc)
    . ./scripts/archive-password.sh
    docker compose run --rm --no-deps -T -e ROAM_BACKUP_PASSPHRASE app node server/manage.mjs restore --encrypted <&3 ;;
  *.roam.gz)
    docker compose run --rm --no-deps -T app node server/manage.mjs restore <&3 ;;
  *) echo '請指定 .roam.enc 或舊版 .roam.gz 備份檔。' >&2; exit 1 ;;
esac
