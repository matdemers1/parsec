#!/bin/sh
# Postgres's archive_command (PARSEC-T-25.6): one finished WAL segment to the backup target. With no target set,
# nothing is kept and Postgres carries on (backups are off; README.md says how to turn them on).
[ -n "${PGBACKREST_REPO1_S3_BUCKET:-}" ] || exit 0
exec pgbackrest archive-push "$1"
