#!/bin/sh
# The backup sidecar (PARSEC-T-25.6). Every 5 minutes it checks the clock:
#   - 03:00 UTC: a database base backup (full on Sundays, differential otherwise) with pgBackRest;
#   - every hour: a restic snapshot of /data and /projects (uploads, plates, photos).
# The keys it holds can write but not delete; old backups go by the bucket's 30-day Object Lock and lifecycle rules,
# so a stolen box can't erase its own history. Without a target it says so and sleeps.
set -u
log() { echo "[backup] $(date -u +%FT%TZ) $*"; }
if [ -z "${PGBACKREST_REPO1_S3_BUCKET:-}" ] && [ -z "${RESTIC_REPOSITORY:-}" ]; then
  log "no backup target set (BACKUP_S3_BUCKET / RESTIC_REPOSITORY): backups are off"
  exec sleep infinity
fi
state=/tmp/backup-state
mkdir -p "$state"
if [ -n "${PGBACKREST_REPO1_S3_BUCKET:-}" ]; then
  # Safe to repeat: it checks the stanza against this database and creates it the first time.
  pgbackrest stanza-create 2>&1 | tail -1 || log "stanza-create failed; base backups will retry"
fi
if [ -n "${RESTIC_REPOSITORY:-}" ]; then
  restic cat config >/dev/null 2>&1 || restic init || log "restic init failed; snapshots will retry"
fi
while :; do
  day=$(date -u +%F); hour=$(date -u +%H)
  if [ -n "${PGBACKREST_REPO1_S3_BUCKET:-}" ] && [ "$hour" = 03 ] && [ ! -e "$state/db-$day" ]; then
    kind=diff; [ "$(date -u +%u)" = 7 ] && kind=full
    if pgbackrest backup --type="$kind"; then touch "$state/db-$day"; log "database $kind backup done"; else log "database backup FAILED"; fi
  fi
  if [ -n "${RESTIC_REPOSITORY:-}" ] && [ ! -e "$state/files-$day-$hour" ]; then
    if restic backup --quiet --host parsec-hosted /backup/data /backup/projects; then touch "$state/files-$day-$hour"; log "files snapshot done"; else log "files snapshot FAILED"; fi
  fi
  find "$state" -type f -mtime +2 -delete 2>/dev/null
  sleep 300
done
