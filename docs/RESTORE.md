# Backups and restoring

Parsec's backup service (`backup` in `docker-compose.yml`) runs `node dist/cli.js backup loop` from the app's own image.
It takes a backup on the schedule set in **Admin › Backups** (every 24 hours, 30 days kept, unless changed) and when
someone presses **Back up now**. The page shows when the last one ran, how big it was and anything that needs a look.

| `BACKUP_PASSWORD` | What a backup is | Where |
|---|---|---|
| unset | a gzipped SQL dump of the database (`parsec-<time>.sql.gz`) | `BACKUP_DIR` |
| set | an encrypted [restic](https://restic.net) snapshot: a custom-format dump plus the app's data and project folders | `BACKUP_DIR/restic` |

A snapshot is restored to the moment it was taken: there's no replay to a point in between.

Keep `BACKUP_PASSWORD`, `PARSEC_SECRET_KEY` and `AUTH_PEPPER` somewhere off the server. Without the first the snapshots
can't be read; without the other two a restored database can't open its sealed secrets or check passwords.

## Restore

1. Turn on **Admin › Maintenance** if the app is still up, so nobody makes changes that the restore will throw away.
2. Stop the app and the backup service (the database stays up):

   ```bash
   docker compose stop app backup
   ```

3. List the backups and pick one:

   ```bash
   docker compose --profile tools run --rm tools node dist/cli.js backup list
   ```

4. Restore it. This **wipes the database** and loads the backup; a snapshot also puts the data and project folders back
   as they were:

   ```bash
   docker compose --profile tools run --rm --user 0:0 tools node dist/cli.js backup restore <id> --yes
   ```

5. Start everything again; the app runs any newer migrations as it starts:

   ```bash
   docker compose up -d
   ```

6. Check files against the database (a dump doesn't carry files, so after one this lists what's missing):

   ```bash
   docker compose --profile tools run --rm tools node dist/cli.js files reconcile
   ```

7. Turn maintenance off.

## Practising

A backup is only known to work once it has been put back. Practise on a copy, not on the live database: start a
throwaway Postgres 16, point `DATABASE_URL` at it and run `backup restore` there, then sign in to a copy of the app
pointed at it. The test suite does the same thing on every push (`test/backups.test.ts`).

## Other commands

| Command | What it does |
|---|---|
| `backup run` | take a backup now, outside the schedule |
| `2fa reset <email>` | take away someone's two-step sign-in when they've lost their phone |
| `unlock <email>` | unlock an account locked after too many wrong passwords |
