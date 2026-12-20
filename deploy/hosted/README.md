# Hosted Parsec: the production box

One rented x86 box runs everything (PARSEC-P-25): a web process and a worker (`PARSEC_ROLE`), three single-job
slicers, OpenSCAD, Postgres and a backup sidecar, behind a Cloudflare tunnel. Nothing listens on a public address.
Self-hosted installs don't use any of this; they keep the repository's `docker-compose.yml`.

| File | What it is |
| --- | --- |
| `compose.yml` | The stack. Images come from private ghcr packages, tagged `PARSEC_TAG`. |
| `env.example` | The `.env` template. `bootstrap.sh` fills in the secrets. |
| `bootstrap.sh` | Sets up a fresh box or updates one. Safe to repeat. |
| `postgres/` | Postgres 16 with pgBackRest (WAL archive and base backups) and restic (files). |
| `fence-check.sh` | Checks from the box that it can reach the internet and nothing of the operator's (PARSEC-T-25.2). |

## Releases (PARSEC-T-25.8)

Nebula runs every build first. Hosted takes a build only after it has been live on nebula for 48 hours.

1. On the Mac, run `scripts/release-hosted.sh`. It picks the newest `deployed/*` tag that is at least 48 hours old and
   builds the four images.
2. On the box, set `PARSEC_TAG` in `.env` to the tag the run prints, then run `./bootstrap.sh --tunnel`.

Migrations take an advisory lock, so a web and a worker starting together don't race. A send that was running when
the web stopped is marked failed with a plain reason instead of hanging. The web waits up to 2 minutes for running
sends before it stops (`stop_grace_period`).

## Backups (PARSEC-T-25.6)

Backups are **off** until a target is set. With them off, `archive-wal` keeps nothing and the backup sidecar logs that
backups are off, then sleeps.

To turn them on:

1. Make a bucket with Object Lock (compliance mode, 30 days) and a lifecycle rule that deletes objects older than 35
   days. Use a different provider from the box's.
2. Make a key that can put and get, but not delete. A stolen box can't erase its own history.
3. In `.env`, set `BACKUP_S3_*`, and `RESTIC_REPOSITORY=s3:<endpoint>/<bucket>/files`.
4. Keep `BACKUP_PASSPHRASE` off the box as well. Without it the backups can't be read.
5. Run `./bootstrap.sh`. The sidecar creates the pgBackRest stanza and the restic repository the first time.

| What | How | Lost at most |
| --- | --- | --- |
| Database | Every WAL segment, at least every 5 minutes; a base backup at 03:00 UTC (full on Sundays) | 5 minutes |
| Files (uploads, plates, photos) | A restic snapshot every hour | 1 hour |

## Restore drill (PARSEC-T-25.7)

Do this once a quarter, on a scratch box, never on the live one. A drill counts once the time from a blank box to a
signed-in Home page has been written down.

1. Run `bootstrap.sh` on the scratch box. Copy the live `.env` over the new one and set `TUNNEL_TOKEN=` empty.
2. Restore the database:
   ```sh
   docker compose stop app worker && docker compose run --rm --user postgres --entrypoint sh postgres -c \
     'rm -rf /var/lib/postgresql/data/* && pgbackrest restore --type=time --target="<UTC time>"'
   ```
3. Restore the files (the sidecar mounts them read-only, so this uses a one-off container):
   ```sh
   set -a; . ./.env; set +a
   docker run --rm -v "$PWD/data:/backup/data" -v "$PWD/projects:/backup/projects" \
     -e RESTIC_REPOSITORY -e RESTIC_PASSWORD="$BACKUP_PASSPHRASE" -e AWS_ACCESS_KEY_ID="$BACKUP_S3_KEY" \
     -e AWS_SECRET_ACCESS_KEY="$BACKUP_S3_KEY_SECRET" ghcr.io/matdemers1/parsec-postgres:"$PARSEC_TAG" \
     restic restore latest --target /
   ```
4. Run `docker compose up -d`.
5. Find rows whose files didn't come back. The files can be up to an hour older than the database:
   `docker compose exec app node dist/cli.js files reconcile`. Add `--fix` to drop project-file rows with no file.
   Parts whose mesh is gone are listed for a person to upload again.
6. Sign in, open a project and its plates, and write down how long it took.
