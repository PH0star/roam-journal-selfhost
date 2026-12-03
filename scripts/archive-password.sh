# Sourced by the short-lived Docker backup and restore commands.
if [ -n "${ROAM_BACKUP_PASSPHRASE_FILE:-}" ]; then
  ROAM_BACKUP_PASSPHRASE=$(cat < "$ROAM_BACKUP_PASSPHRASE_FILE")
  # Accept a single UTF-8 line written by either Windows or Unix editors.
  cr=$(printf '\r')
  ROAM_BACKUP_PASSPHRASE=${ROAM_BACKUP_PASSPHRASE%"$cr"}
fi
if [ -z "${ROAM_BACKUP_PASSPHRASE:-}" ]; then
  echo '請先設定 ROAM_BACKUP_PASSPHRASE_FILE，指向站主私存的備份密碼檔。' >&2
  exit 1
fi
export ROAM_BACKUP_PASSPHRASE
