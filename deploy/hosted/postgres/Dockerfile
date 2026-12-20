# Postgres for hosted Parsec (PARSEC-T-25.6): the official image plus pgBackRest (from the PostgreSQL project's own apt
# repository, which this image already trusts) for WAL archiving and base backups, and restic (Debian) for files.
# pgBackRest instead of WAL-G: same job (continuous WAL archive + nightly base backups to S3, encrypted, point-in-time
# restore), but a signed package rather than a binary fetched from a release page.
FROM postgres:16-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends pgbackrest restic ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o postgres -g postgres /var/log/pgbackrest /var/lib/pgbackrest /var/spool/pgbackrest
COPY archive-wal.sh /usr/local/bin/archive-wal
COPY backup-loop.sh /usr/local/bin/backup-loop
RUN chmod 755 /usr/local/bin/archive-wal /usr/local/bin/backup-loop
