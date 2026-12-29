# AGENTS.md: Parsec

Instructions for coding agents. Humans: start with [README.md](README.md).

## What this is

- Parsec plans and tracks big multi-part 3D prints on Bambu printers: projects hold parts, Parsec packs them onto
  plates per printer, slices them for grams and hours, writes ready-to-print 3MFs, watches the printers, and tracks
  what's printed and built. Project 1 (`freighter`, kind `falcon`) is the original brick-built freighter build.
- Live at https://parsec.dormice.ai (production on the home server "Nebula", reached as `ssh homelab`).
- One npm package, not a monorepo: TypeScript (ESM) Hono API in `src/`, React 19 + Vite + Tailwind 3 SPA in `web/`,
  PostgreSQL 16 via `postgres` (tagged-template SQL, no ORM), zod, pino. Two small Python HTTP wrappers run as
  separate containers in production: `slicer/` (Bambu Studio CLI) and `scad/` (OpenSCAD).
- Plan of record: Foreman project **PARSEC**. Reasoning, decisions (D1–D15) and numbers: `docs/PLAN.md`.

## Setup

Prerequisites: Node 22 (`engines: >=22`, CI and the Dockerfile use 22), npm (lockfile is `package-lock.json`),
Docker for the dev database. Optional: Bambu Studio on a Mac (`BAMBU_CLI`) for local slicing.

1. Start the dev database (Postgres 16 on `127.0.0.1:5435`, user/password/db `parsec`):
   ```bash
   docker compose -f docker-compose.dev.yml up -d
   ```
2. Install: `npm install` (CI uses `npm ci`).
3. Optional: `cp .env.example .env` and uncomment only what you need. With no `.env`, every default already points at
   the dev database and `./tmp/…` folders.
4. Run: `npm run dev` → API on `:8795`, web on `:5183` (Vite proxies `/api`, `/files`, `/auth`, `/healthz`, `/mcp`).
   The server migrates the database and bootstraps seed data on every start.
5. Dev-only account (local DB only, never production), from `.env.example`:
   ```bash
   PARSEC_OWNER_PASSWORD=parsec-dev-owner-2026 npm run cli -- owner dev@parsec.test
   ```
6. **Verify:** `curl -fsS http://localhost:8795/healthz`, then `npm run typecheck && npm run lint`.
   For `npm test` see the test database note under Gotchas.

## Environment

Names only; never commit values. Local dev needs none of these. Production values live only in the server's
`/DATA/parsec/.env` (template: `deploy/server.env.example`) and `docker-compose.yml`. **Ask the owner; never invent
or generate a production secret.**

| Var | Purpose | Required? |
|---|---|---|
| `DATABASE_URL` | Postgres URL | Defaults to the dev DB on :5435 |
| `PARSEC_SECRET_KEY` | KEK sealing TOTP secrets, printer LAN codes, Bambu tokens, share links (32 bytes, base64) | **Required in production** (dev fallback outside it) |
| `PARSEC_SECRET_KEY_OLD` | Earlier keys, comma-separated, while rotating `PARSEC_SECRET_KEY`: they open old secrets until `npm run cli -- secrets reseal` seals them under the new key (PARSEC-T-24.1) | Only while rotating |
| `AUTH_PEPPER` | HMAC'd into passwords before Argon2id | **Required in production** |
| `BASE_URL` | Public origin; `https://` turns on secure cookies | Default `http://localhost:5183` |
| `NODE_ENV` | `production` disables dev fallbacks | Set by the Dockerfile |
| `PORT` | API port | Default 8795 |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile for sign-up requests and drop-off links | Production; outside it Cloudflare's always-pass test keys |
| `D3AUTH_ISSUER`, `D3AUTH_CLIENT_ID`, `D3AUTH_CLIENT_SECRET` | Sign in with D3 Auth; dormant unless all three are set | Optional |
| `FILES_DIR` | v1 build's source files (STLs, `Print Order.md`, booklet), read-only | Defaults to `./tmp/files`; the owner's `.env` points it at their copy |
| `DATA_DIR`, `PROJECTS_DIR`, `LIBRARY_DIR` | Writable app data / per-project files / purchased model libraries (read-only) | Default `./tmp/data`, `./tmp/projects`, `./tmp/library` |
| `SEED_DIR` | Seed folder | Default `seed` |
| `DEFAULT_PROJECT` | Project shown at `/` | Default `freighter` |
| `SLICER_URL` / `BAMBU_CLI` | Slicer service(s) (production; a comma-separated list is a pool, one job per slicer, PARSEC-T-25.5) / local Bambu Studio binary; neither set = estimate from volume | Optional |
| `PARSEC_ROLE` | `all` (default: one process does everything), `web` (serves and sends; imports, re-plans and slicing go to the worker as `work_jobs`) or `worker` (`node dist/worker.js`); PARSEC-T-25.3 | Optional |
| `PARSEC_TRUSTED_PROXY` | Who may set `cf-connecting-ip`: comma-separated IPs or names (`tunnel`). Unset: self-hosted trusts it, hosted doesn't (PARSEC-T-25.5) | Optional |
| `WORK_CONCURRENCY` | Worker: jobs at a time | Default 2 |
| `BAMBU_PROFILES` | (slicer service) Bambu Studio's `profiles/BBL` folder, when it isn't next to the CLI | Optional |
| `SLICE_CONCURRENCY`, `SLICE_MAX_TRIS`, `IMPORT_MAX_TRIS`, `IMPORT_THIN_MAX_CELL` | Slicing and import limits | Optional |
| `SCAD_URL` | OpenSCAD service for generated libraries (Gridfinity) | Default `http://127.0.0.1:8797` |
| `GO2RTC_URL` | Live camera service; unset = camera off | Optional |
| `PARSEC_WATCH` | `off` disables printer watching, card sync and cloud sync | Optional |
| `PARSEC_EDITION` | `self` (default: everything) or `hosted` (parsecprint.com: no direct LAN, no Bambu cloud, no camera; see `src/edition.ts`) | Optional; anything else stops the server |
| `PARSEC_BRAND_NAME`, `PARSEC_BRAND_DOMAIN`, `PARSEC_SUPPORT_EMAIL`, `PARSEC_BRAND_LOGO` | The product's name (default Parsec), domain (default BASE_URL's host), support address and icon file (.svg/.png); see `src/brand.ts` (PARSEC-T-24.4) | Optional |
| `PARSEC_INSTALL_PING`, `PARSEC_INSTALL_PING_URL` | Opt-in daily install count (`on`; self-hosted only; what it sends is in the README and `src/domain/installPing.ts`, PARSEC-T-24.5) | Optional, off |
| `BED_TYPE` | Bed type written into 3MFs | Default `Textured PEI Plate` |
| `LOG_LEVEL`, `LOG_FORMAT` | pino level (tests default silent); `text` for readable lines | Optional |
| `PARSEC_PROJECT` | CLI: which project a command acts on | Optional |
| `PARSEC_OWNER_PASSWORD` | CLI `owner`: password to set (else written to a mode-600 file) | Optional |
| `WEB_PORT`, `API_PORT` | Vite dev port / proxy target, for a second checkout beside the usual one | Optional |
| `PARSEC_BUILD` | Build label baked into the web bundle for error reports | Optional |
| `BACKUP_DIR`, `BACKUP_PASSWORD` | Where `parsec backup` writes, and the restic password that makes backups encrypted snapshots (unset: plain dumps, and Admin → Backups warns); PARSEC-T-36.2, `docs/RESTORE.md` | Optional |
| `PG_BIN` | Folder with `pg_dump`/`pg_restore`/`psql` when they aren't on the PATH (the backup tests) | Optional |
| `TEST_DATABASE_URL` | Database the tests use (see Gotchas) | Default `…@127.0.0.1:5435/parsec_test` |

Compose-only (production): `POSTGRES_PASSWORD`, `TUNNEL_TOKEN`, plus path overrides in `docker-compose.yml`. The
hosted box has its own compose and env template in `deploy/hosted/` (README there: releases, backups, restore drill).

## Commands

```bash
npm run dev          # API (tsx watch, :8795) + web (Vite, :5183)
npm run typecheck    # tsc --noEmit -p . && tsc --noEmit -p web
npm run lint         # eslint .
npm test             # vitest run (needs Postgres; see Gotchas)
npm test -- test/planner.test.ts          # one file
npm test -- test/planner.test.ts -t "name" # one test by name (not api.test.ts: its tests build on each other)
npm run test:browser # the built app in Chrome, on demo data in its own database, parsec_browser, wiped each run
npm run pictures     # 114 pictures of the app compared with origin/canary (or `-- <ref>`), in about a minute
npm run build        # typecheck + vite build + esbuild dist/server.js and dist/cli.js
npm run cli -- <cmd> # CLI; run with no command for usage (import, plan, owner, plate3mf, library …, history …,
                     # backup run|loop|list|restore, 2fa reset <email>, unlock <email>, demo [file] [--big])
```

There is no formatter configured; match the surrounding style.

## Definition of done

Mirror `.github/workflows/ci.yml` (Node 22, Postgres 16 service), in this order, all green:

```bash
npm ci && npm run typecheck && npm run lint && npm test && npm run build && npm run test:browser
```

Also: tests added or updated for behaviour you changed; `docs/API.md` updated when an API or MCP route changes;
README section updated when a user-visible feature changes.

**Looks.** CI's `pictures` job compares every page with the version before and fails when one changed without being
meant to. Name the pages in the commit message: `Looks-changed: today, printers`, or `Looks-changed: all`. Look at the
side-by-sides in `tmp/pictures/changed` first. A new page goes in the list in `test/browser/pages.ts`: the
pictures use it, and so does `every-page.spec.ts`, which fails on a serious axe finding, more than 300 KB of scripts and
styles, a page wider than the screen, or an internal name (a task number, a `snake_case` key) in its text.

**Changelog and version, in the same commit as the change.** Every change someone using Parsec could notice (a
screen, a setting, an API or MCP route, a planner or slicing result, a fix) adds a version to the top of
`CHANGELOG.md` and sets the same version in `package.json`: minor (`1.6.0` → `1.7.0`) for something new, patch
(`1.6.0` → `1.6.1`) for fixes and small improvements, major only when an install needs hands-on steps to upgrade.
Several commits that deploy together can share one version: add to its entry instead of bumping again. Write the
entries for the person at the printer, under New / Better / Fixed / Behind the scenes; the app shows them on What's new
(`/changes`), so no internal task ids, file names or personal details. `test/changelog.test.ts` fails CI if the top
version and `package.json` disagree or the file is malformed. Changes nobody can notice (refactors, tests, docs) need
no entry.

## Layout

- `src/edition.ts` which edition this install is and what it may do with printers (P-23); `src/main.ts` server entry (migrate → bootstrap → serve, then slicer worker, watcher, syncs); `src/server.ts` builds
  the Hono app; `src/config.ts` reads env.
- `src/routes/` HTTP routes (`api.ts`, `auth.ts`, `admin.ts`, `library.ts`, `mcp.ts`, `stats.ts`, …).
- `src/domain/` all the logic: planner/packing/nesting, importers (`importers/`), slicing, 3MF writing, watcher,
  printer commands, library and kits, stats. `src/bambu/cloud.ts` is the only place for Bambu cloud API calls.
- `src/auth/` passwords, TOTP, sessions, RBAC, tokens, OIDC, Turnstile. `src/obs/` logging and request context.
  `pace.ts` learns how long a printer takes against its plans; `plates()` in `workspace.ts` and `whenNext` in
  `reprint.ts` both apply it, so screens get times that already count it: never multiply again.
- `src/shared/` code shared with the web app (geometry, telemetry, stats). `src/cli/main.ts` the CLI.
- `src/demo/` demo data (`parsec demo`, PARSEC-T-37.1): `seed.ts` fills a fresh install through the domain functions,
  then moves times into the past; `shapes.ts` makes the STLs. Use it to check screens and for browser tests. When a
  page gains a state (empty, busy, broken) or a table gains a column a page reads, add it to the demo so every page
  keeps something to show. `--big` adds a 7,505-piece project and 45 colors: check project and filament pages
  against it. Keep it made up: @example.com, documentation IPs, no `printer_lan` rows.
- `src/lan/bambu.ts` talking to a printer over the LAN (MQTT, FTPS, serial from the certificate), with no database or
  config in it: the watcher and the relay both use it. `src/relay/` the relay app (PARSEC-T-23.5): its own entry
  (`main.ts`, bundled whole into `dist/relay.js` by `npm run build:relay`), image in `relay/Dockerfile`, Pi install
  script `relay/install.sh`. It must never import from `src/domain/`, `src/db/` or `src/config.ts` (it runs on a
  customer's machine with none of that); `test/relayApp.test.ts` runs it end to end against a stand-in printer.
- `src/domain/storage.ts` what printer data costs to keep per printer-day (Admin → Server,
  `parsec storage`); `src/domain/installPing.ts` the opt-in install count. Never make the ping send more than its
  README section lists, and never turn it on by default.
- `src/db/migrations/NNN_name.sql` numbered SQL migrations (001–071 so far).
- `src/domain/focus.ts` a printer sticking to one color for a project until it's finished
  (`project_printers.focus_filament`; `printers.focus_filament` is unread): read by the planner (`printer.focus`), the
  shared queue (dispatch rule 11) and the stock hold (`focusCovered`). Change all three together.
- `src/domain/alerts.ts` every message to a person goes through `deliver()` (prints) or `notifyUser()` (the rest), which
  mind their quiet hours. Don't call `sendBark` or `sendWeb` yourself.
- `src/work/jobs.ts` the job queue between the web and the worker; `src/worker.ts` the worker's entry
  (`dist/worker.js`). `src/net/trustedProxy.ts` who may set the visitor's address. `src/domain/reconcile.ts`
  `parsec files reconcile`, for after a restore.
- `web/src/{pages,components,lib}` the SPA; `web/public/` static files (`sw.js`, `theme-init.js`).
  Use the shared pieces rather than drawing your own:
  - `components/bits.tsx`: `if (!q.data) return <Loading q={q} what="the plates" />` covers loading and failure (add
    `inline` in a panel; `q` can be a list); `Empty` (title, one sentence, one action) when there's nothing yet.
  - `components/Hold.tsx`: every page in the app's frame is inside a `Hold`. Until its first answers are in (it stops
    waiting 1.2 s after the last one came) it shows the page's shape from last time, which `lib/shape.ts` measures from the finished
    page and keeps in the browser, so there are no skeletons to draw or keep up to date. A frame that stays while what's
    under it changes (a project's tabs, Admin, Settings) has a second `Hold` inside, and its paths go in `frameOf`
    (`Layout.tsx`). `test/browser/refresh.spec.ts` fails when anything jumps on a refresh. A `.wait` that can last (work
    under way, not loading) needs `data-panel=""`, or the page stays hidden behind it.
  - `components/dialog.tsx`: `Dialog`, `useAsk()` for `confirm` and `prompt` (lint bans the browser's own), `Menu` for a
    row's extra actions, `Popover` for more about one thing beside the button that opened it (never only a `title`,
    which a phone can't show), `Switch` for what takes effect at once, `Check` for a choice that waits for Save,
    `Field`. Prefer an Undo toast to a question when the action can be undone.
  - `components/icons.tsx`: `Icon` by name (Lucide). `components/Spool.tsx`: a roll of filament, as full as it is.
    `components/PrinterCards.tsx`: `cardOf()` says what a printer is doing in a word, for every card and list.
  - `/gallery` (development only) draws every shared piece in every state, dark beside light. Add new ones there.
  - `components/ui.tsx`: `PageHead`, `Panel`, `DataTable` (cards on a phone; `fit` for a few narrow columns), `LinkTabs`
    and `Tabs` to move between views, `Segmented` for a choice, `Chips` and `FilterSelect` to filter, `SearchField`,
    `SettingsCard` with a `SettingRow` per setting (name and note left, control right), `Ring`, `Count`.
  - `components/Outside.tsx`: the frame for pages before the app (signing in, invites, two-step sign-in), with its big
    fields and the six-digit `CodeField`.
  - `components/bits.tsx` `PlatePicture`: a plate drawn by the server (`GET plates/:id/picture.png`), for any list.
  - `src/shared/format.ts` (also through `web/src/lib/format.ts`): `hours()` for every duration, `plateNo()` for every
    plate number and `pieces()` for how many pieces, server text included.
  - `web/src/index.css`: `.btn-primary` (one a screen at most), `.btn-white/-ghost/-good/-bad/-quiet`, `.btn-lg`, `.btn-danger` (the last step of a question), `.btn-sm`,
    `.icon-btn`, `.input`, `.label`, `.title`/`.title-tab`, `.filament-edge` on anything painted in a filament's colour.
    Numbers are `tabular`; `font-mono` is for codes, file names and things to copy. Pages are full width, or `max-w-3xl`
    for reading and forms.
  - `lib/pages.ts` `page()`: every page is its own file, fetched when it's opened; add new ones the same way in
    `main.tsx`, never with a plain import.
  - `lib/typing.ts` `useAfterTyping()` for a field that saves or searches by itself.
  - `lib/road.ts` `WIDE` (1280 px): a list has its side panel beside it from there up, and a sheet below it.
  UI findings: `docs/ui-audit/`. `docs/ui-audit/keep-list.md` says where every action is; `test/keepList.test.ts` fails when
  a page uses a route it doesn't list, or a control it names is gone. Add a row with a new route; don't delete one to pass.
- `test/*.test.ts` vitest; `test/fixtures/`, `test/helpers.ts`. `test/browser/` runs the built app in Chrome:
  `server.ts` starts it on demo data with a stand-in printer (the test says when a print starts and finishes) and, with
  `FROZEN`, a stopped clock so pictures come out the same.
- `seed/` printer library, flattened Bambu profiles and 3MF templates, slice data, booklet steps. **Generated**:
  `seed/printer-library.json` and `seed/profiles/` come from `tools/profiles/flatten.py` and
  `tools/profiles/make-templates.sh` (need Bambu Studio on a Mac); `seed/bambu-colours.json` from
  `tools/profiles/colours.py` (Bambu Studio's colour list, same Mac); `seed/oriented_250.json` from
  `tools/profiles/reslice.ts`; `src/domain/hms-text.json` from `node scripts/hms-text.mjs`; `seed/bambu-barcodes.json` from
  `node scripts/bambu-barcodes.mjs` (Open Filament Database, needs `gh`; a barcode someone named goes before it). Regenerate, don't hand-edit.
- `slicer/`, `scad/` service images; `deploy/` server env template, D3 Auth client, go2rtc config; `deploy/hosted/` the
  hosted box (compose, bootstrap, Postgres with pgBackRest/restic, fence check); `scripts/` deploy, and
  `release-hosted.sh` (hosted images from a `deployed/*` tag 48 hours old, `.github/workflows/hosted-images.yml`).
- `integrations/home-assistant/` the Home Assistant integration (`custom_components/parsec`, Python, follows
  `/api/printers/live/stream` with an API token; PARSEC-P-32), a WLED status-light blueprint, and `dev/fake_parsec.py`,
  a stand-in server for testing it. Not part of the npm build or CI; test it in a throwaway Home Assistant container
  against the stand-in. If you change `PrinterLive` or the live stream, update the integration too.
- `docs/` PLAN, API, spikes. Ignored/build output: `dist/`, `tmp/`, `node_modules/`.

## Conventions

- TypeScript strict, ESM, imports carry the `.ts` extension. Unused vars/args must start with `_`.
- SQL is written inline with `sql\`…\`` from `src/db/index.ts`; bigint and numeric come back as JS numbers.
- Validate request bodies with zod. Log through `src/obs/log.ts` (console is bridged to structured JSON).
- Comments cite Foreman IDs for why code exists: `PARSEC-T-21.2`, `PARSEC-REQ-023`, `PARSEC-P-18`.
- Web: TanStack Query for data, react-router 7. In new code use the design tokens (`surface-*`, `edge`, `fg-*`,
  `accent-*`, `status-*` in `web/tailwind.config.js`, values in `web/src/index.css`); the older aliases are gone. Every
  screen must work in dark and light; dark is the default; greys stay neutral.
- Tests: integration tests run against real Postgres (they recreate the schema) and call the app with
  `createApp(...).request()`; MQTT brokers are faked with `aedes` (plus a local TLS server in `test/cloud.test.ts`). No STL files needed:
  `test/fixtures/parts.json` and `seed/*.json` stand in for the catalogue.
- Docs and UI copy: plain English, short sentences. **American spelling** in everything people read (color, gray,
  center, organize): screens, errors, notifications, docs, changelog. Names already in code, SQL, routes and JSON keep theirs
  (`colour`, `/filament-colours`). `test/spelling.test.ts` checks it; `node scripts/spelling.mjs --fix` corrects it.
- Commits: one-line subject in plain English, often prefixed by area or task (`Watcher: …`, `P-21 T-21.9: …`,
  `Stats: …`); body says what broke and why. Deploys are logged on the server, not in commits.

## Rules / never do

- **Work lands on `canary`, never straight on `main`.** Merge or push to `canary`; `main` is the stable branch other
  installs pull, and only `.github/workflows/promote.yml` moves it, fast-forwarding to a canary deploy that has run on
  Nebula for 48 hours (`scripts/promote.mjs`). Don't push to `main` or move `deployed/*` tags by hand.
- **Deploy only from a clean checkout of `origin/canary`.** `scripts/deploy.sh` refuses anything else and tags the
  deploy `deployed/<UTC time>` on GitHub, which is the promotion's record of what went live and when.
  `--emergency "why"` (a rollback) deploys another clean commit and is tagged too; a deploy a later one dropped is
  never promoted.
- **Don't deploy unless the owner asks.** `scripts/deploy.sh` rsyncs to Nebula and rebuilds with sudo. Sudo on Nebula
  is allowed for this project's deploy only (PLAN.md D12), and every sudo command must go through
  `scripts/nebula-sudo.sh "why" "command"`, which appends it to the deploy log on the server
  (`~/parsec-ops/DEPLOY-LOG.md` on Nebula). The log is private: never copy it into this public repository.
- Before deploying a new migration, take a `pg_dump` of the live DB to `/tank/backups/parsec` (see the server's deploy
  log for the pattern). Write to production data only when the owner asks.
- Migrations are forward-only: never edit or renumber one that is already on `canary` (it may be live). Add the next free number; if a
  parallel branch took it, renumber yours before merging (see commit 92ff3bb).
- Never point `TEST_DATABASE_URL` at a database you care about: tests run `drop schema if exists public cascade`.
- Anyone can read a public project, signed out. A project route with `pub` serves visitors too: when `c.get("role")` is
  null, pass anything beyond progress (shelf, notes, people, printer setup) through `src/domain/publicPage.ts`, and add
  it to "what a visitor to a public project gets" in `test/tenants.test.ts`.
- This repository is public (AGPL-3.0). Never commit `.env`, secrets, printer serials or access codes, tokens, the
  owner password file, email addresses, LAN addresses or other details of the owner's home network; use made-up values
  in tests and docs.
- Never send commands to real printers while developing (`src/domain/commands.ts`, `sendPlate.ts`, the watcher).
  Run locally with no printers configured, or `PARSEC_WATCH=off`.
- Keep the copyright line (D10): booklet pages, booklet images and booklet-derived thumbnails stay owner-only; the
  public side uses Parsec's own STL renders. Purchased library files are never copied into projects or shown to
  non-members.
- **The product name is config (PARSEC-T-24.4).** User-facing text, in the server and the web app, says
  `BRAND.name` (`src/brand.ts`, `web/src/lib/brand.ts`), never "Parsec" itself; `test/brand.test.ts` fails on a
  hard-coded one. Comments, code names (`parsec` CLI, `PARSEC_*`, `X-Parsec-*`, `parsec-…` files), SQL, the relay app,
  the CLI and migrations are exempt. The server puts the brand on index.html (title, icon, a `parsec-brand` meta tag
  the web app reads) and the manifest, so those two are served by `src/server.ts`, not as static files. Under Vite's
  dev server the page has no tag and the name is Parsec. Email templates (when they come, PARSEC-T-26.1) use it too.
- **Secrets stay out of logs and stay rotatable (PARSEC-T-24.1).** A new route with a secret in its path (a link
  token) adds its prefix to `PATH_SECRETS` in `src/obs/redact.ts`, with a case in `test/diag.test.ts`. A new column
  holding a sealed secret (`encryptSecret`) is added to `SEALED_COLUMNS` in `src/auth/reseal.ts`, or a key change
  leaves it behind. Sealed values are `kid.iv.ciphertext.tag`; three-part values are from before key ids and still open.
- **The raw printer archive holds no secrets.** `RawArchive.write` passes each message through `scrubMessage`
  (`src/domain/rawScrub.ts`); live handling keeps the real one. A newly seen secret field goes in `SECRET_NAMES` there,
  with a case in `test/rawScrub.test.ts`. Don't use `scrub` from `src/obs/redact.ts` on it: that blanks HMS codes.
- **Every route is in the route table (PARSEC-P-35).** `src/auth/routes.ts` lists each `/api` route with the
  permission it needs (`needs`) and the audit action it writes (`log`), or `quiet` for a write that isn't worth one;
  `src/auth/guard.ts` checks the permission and writes the entry, so handlers don't. `test/routes.test.ts` fails on a
  route missing from the table, a stale entry, a write with neither `log` nor `quiet`, and any action not in
  `src/shared/auditActions.ts`. Permissions live in `src/shared/access.ts` (roles are rows in `roles`; the built-ins
  must match `BUILTIN_ROLES`). Nobody gives a permission they don't hold (`assertHolds`), and Parsec always keeps one
  active admin. Project and printer access go through `project_access`/`printer_access` (people and groups), never
  `project_members` alone.
- **The audit log is append-only (PARSEC-T-34.1).** A trigger refuses updates and deletes except the retention prune
  (`pruneAudit`) and scrubbing a deleted person's email. Never log secrets, passwords or tokens in `detail`.
- Keep token limits: API tokens must never reach sign-in, tokens, invites, members, the admin panel or LAN codes
  (`docs/API.md`). Sealed secrets (LAN codes, Bambu tokens) are never returned by any route.
- **Hosted ships none of the owner's own build (PARSEC-T-24.2).** The v1 build (`kind = 'falcon'`: booklet, Print
  Order importer, LEGO colours, job names without a project slug), Bambu's error texts (`hms-text.json`) and the VAULT
  reader (`vault-ussa`) are self-hosted only; on hosted, boot removes what migration 003 seeds (`removeSeededBuild` in
  `src/boot.ts`) and `docker build --build-arg PARSEC_EDITION=hosted` leaves the v1 seed files out of the image. New
  owner-specific data or text gets the same treatment, with a case in `test/hostedContent.test.ts`.
- **Hosted never reaches printers or Bambu itself (P-23).** Anything new that dials a printer (MQTT, FTPS, RTSP) or
  calls Bambu's cloud checks `capabilities()` from `src/edition.ts` on the server, not only in the web app, and a test
  covers it in `test/edition.test.ts`. Never gate anything on the self-hosted edition: it stays complete.
  A new route that reaches a printer also calls `requireLivePrinter` (hosted plans, `src/domain/plans.ts`), and one
  that makes a printer live calls `requireLiveRoom`; both pass on self-hosted.
- **Accounts see nothing of each other unless shared (PARSEC-T-23.3).** Query custom colours through `colourScope`,
  `materialFilaments(…, scope)` or `scopedColour` (no scope means Bambu's only), never `select … from filaments` on its
  own; joining `filaments` to name codes a row already holds is fine. Never list across accounts without a membership
  or share check, and never return another person's email or a private project's name to someone who can't open it.
- **Relays carry printers, never their secrets (PARSEC-T-23.4).** The server never receives or stores a relay
  printer's access code or LAN address: the protocol (`src/domain/relay.ts`, docs/API.md) has no field for them, so
  don't add one. A relay's secret (`prl_…`) is only ever read on `/api/relay/…`; `attachAuth` refuses it everywhere
  else. A relay only gets and only sends for printers its owner attached to it. Anything new a printer can do over
  the LAN goes through the watcher's `command` or `uploadToPrinter`, which pick the relay themselves, and gets a case
  in `test/relay.test.ts` with the fake relay. On the relay side, error text bound for Parsec goes through `scrub`
  (`src/relay/relay.ts`), which takes out the printer's address.
- **Uploads are read through the limited zip reader (PARSEC-T-25.4).** Never unzip an upload with `fflate`'s
  `unzipSync` or anything that trusts an entry's stated size: use `unzipLimited`/`openZip`/`zipEntries` from
  `src/domain/zipread.ts`, which cap each entry, the archive's total and the compression ratio (hosted limits are
  tighter). A one-request upload on hosted stops at 95 MB (Cloudflare's 100 MB); bigger files use the resumable
  upload, which `upload_command` (MCP) writes out in 8 MB pieces.
- **Work that can take seconds goes through `runWork` (PARSEC-T-25.3).** Imports (`createDraft`) and re-plans
  (`replan`) run inline on self-hosted and on the worker on hosted, so never call them inside a transaction (the
  worker can't see uncommitted rows), and pass only JSON in the job's input. An error a route maps to a status code
  is registered with `registerWorkError` beside its class, so it comes back from the worker as itself. Anything new
  of that kind (heavy CPU, big files) gets a `registerWork` handler and a case in `test/work.test.ts`.
- **Several processes, one database (PARSEC-T-25.8).** Migrations take an advisory lock; a file both the web and the
  worker write in `/data` goes through a temporary name of its own (`randomUUID`), never a shared `.part`.
- Don't change CI's runner: personal repo, GitHub-hosted runners only (Nebula's runners belong to another org).

## Gotchas

- The whole suite in one run is slow. `vitest run --shard=n/4` side by side takes under a minute, if every shard has its
  own database and its own `PROJECTS_DIR`/`DATA_DIR` (vitest.config.ts sets them, so use a copy of it in `tmp/`). Run
  `test/deploySafety.test.ts` alone: it counts advisory locks across the whole Postgres server. If undo tests fail with
  409, compare `date -u` with the Postgres container's: Docker's clock can lag after the Mac sleeps.
- **The image's Alpine is pinned** (`node:22-alpine3.23` in both Dockerfile stages): newer Alpine has no
  `postgresql16-client`, and pg_dump 17's dumps don't restore into Postgres 16. CI's `image` job builds it and checks
  `pg_dump`, `restic` and `pdftoppm` are there.
- **Shared classes and utilities:** `.btn*`, `.input` and the rest sit in Tailwind's components layer, so a utility on the
  element wins (`btn-ghost hidden` hides). Vite keeps the Tailwind config it started with: restart it after adding a
  colour, or the new class quietly does nothing.
- **Events cross portals:** React sends a click inside a portal to the parent in the tree, not on the page. `Dialog`
  stops them, so a dialog opened from a clickable row doesn't click the row.
- **Filament: `short` vs `low`** (`domain/shelf.ts`): `short` holds plates back in dispatch, and only for filaments with
  spools logged. `low` is the warning people see, and counts unlogged as none. Don't merge them: every queue would stop
  for anyone who doesn't log spools.
- **Tests need a `parsec_test` database.** `vitest.config.ts` defaults to `parsec_test` on `:5435`, but
  `docker-compose.dev.yml` only creates `parsec`. Create it once on the dev container (unverified:
  `docker compose -f docker-compose.dev.yml exec postgres createdb -U parsec parsec_test`) or set `TEST_DATABASE_URL`.
- `docker-compose.dev.yml` uses `network_mode: bridge` because the Mac's Docker ran out of address pools.
- The owner's `FILES_DIR` is an iCloud folder whose files are often dataless until read; without `Print Order.md` the
  boot leaves the freighter catalogue empty, which is fine for most work.
- Bambu Studio CLI: `--export-3mf` takes a bare filename joined onto `--outputdir`; a full path fails with
  "Unable to open the file …tmp".
- STLs in the freighter set use LDraw axes (+Y up).
- **Fitting a part's mesh goes through `fitMesh(t, fit_scale, fit_zones)`** (`src/domain/stl.ts`): zones (cylinders in
  the STL's own axes that shrink across, e.g. only a connector's male pins) first, then the whole-part scale. Every
  place that reads a part's mesh for printing or a footprint must pass both, and cache keys use `fitKey` so parts
  without zones keep their old keys (and their cached 3MFs).
- **Heavy work stays off the web thread.** Mesh work, 3MFs, pictures and the planner's `plan()` go through `offThread()`
  (`src/work/offThread.ts`), which runs the plain functions in `src/domain/meshwork.ts` on worker threads. A job is
  structured-cloned: files, numbers, Maps and Sets, no database and no functions. The threads need the built
  `dist/meshWorker.js`; under `tsx` (dev, the browser tests) and in tests the same functions run inline, so only
  `test/offThread.test.ts` covers the threads.
- **Pages about several projects read them together** (`glances`, `partRows`, `printersOf`, `projectStocks`: one query
  with `project_id = any(ids)`), never a loop over `overview()` or `projectModel()`. `test/demo.test.ts` counts the
  queries. `projectModel` reads every part's outline file unless given `{ outlines: false }`.
- The four dual-nozzle printers (H2C, H2D, H2D Pro, X2D) slice headless with Bambu Studio 02.09 since T-22.6, given
  `extruder_nozzle_count`/`extruder_nozzle_stats` (`fitSlots`). Their filament → nozzle map is plate metadata
  (`filament_maps`, 1 = left), and the prime tower must sit where both nozzles reach (`towerSpot` in `settings.ts`;
  `NOZZLE_REACH` comes from `extruder_printable_area`), or the CLI fails with -102. A one-filament plate must fit inside one
  nozzle's span and a multi-filament one inside both's, or the CLI fails with -66 ("Some filaments cannot be mapped"):
  a downloaded 3MF gets its map from the printer's last report, and its pieces are moved into that nozzle's reach as the
  file is written (`src/domain/feeds.ts`), so a plate's stored layout can sit up to 25 mm left of the file's;
  lay out and check with `reachOf`, and ask whether a piece fits with `fitBed`, never the bare bed. No real H2D has printed from Parsec.
- The Bambu Studio CLI keeps temporary files in its working folder: give every run its own (`cwd`), or concurrent
  slices read each other's output.
- **Filament profiles (P-22).** The slicer service's `/catalog` and `/template` (`slicer/server.py catalog|template`
  locally, run by `cliBackend` with `BAMBU_CLI`) give every filament line and the project settings for a machine,
  nozzle and N filaments. They're cached in `DATA_DIR/bambu-catalogue.json` and `DATA_DIR/templates/`, keyed by the
  catalogue version; delete them to fetch again. The seed's 0.4 mm PLA Basic/PETG HF templates cover old projects so
  their 3MFs stay byte-identical. Bambu Studio's CLI refuses a multi-filament file whose purge matrix isn't N×N per
  nozzle ("Flush volumes matrix do not match"): `fitSlots` in `threemf.ts` sizes it; the fake slicer in tests won't
  catch that, so slice a multi-colour plate with the real CLI after touching it.
- **Print check-in:** a `done` plate with `plates.checked_at` null is waiting for "how did it go?"; `plateAction`
  "done" clears it, so a plate done again is asked again. Its events carry no `plate_id` (like reprints), or they'd
  block undoing the plate's "done". Settings in `UNPLANNED_SETTINGS` (`checkIn`) save without a re-plan.
- **What's on a printer isn't always the plate its file is named after.** When a job begins, `startRun` (`service.ts`)
  decides which plate the run counts for and writes it to `printer_jobs.plate_id`; ask `plateOnPrinter` (`watcher.ts`),
  not `plateForJob`, for a job under way. A run with no identical plate waiting is `printer_jobs.again = 'ask'`, and its
  filament is in `spool_charges` with a `job_id`, apart from the plate's own. In a timeline (`workspace.ts`) `outside` is
  a print no plate stands for: check it beside `printing` wherever a printer's being busy matters.
- **Bambu's cloud says when a printer comes or goes** (`event` messages, `presence` in `watcher.ts`), not how it stands
  when Parsec connects. Its first report of a cloud print has task id "0"; the real one follows seconds later.
- **Postgres arrays:** `update … set arr[1] = x` on a NULL array makes `{x}`, and `case … else null` assigned to
  `arr[1]` makes `{NULL}`; rebuild the array (`array_cat(array[x]::text[], arr[2:])`) and keep NULL as NULL. A
  `{NULL}` palette once unpinned plates in a re-plan.
- Browser checks: GitHub's machines are several times slower than a Mac. Wait with `settled()` (`test/browser/helpers.ts`),
  never Playwright's `networkidle`: it fires once, before a slow machine has drawn. No `fullPage` pictures: Chrome makes
  the window 1 by 1 for a moment, and the page rebuilds itself. Try a change with
  `taskpolicy -b npm run test:browser` (a Mac at background speed) before pushing.
- CI runs `npm test` before `npm run build`, so tests there see no `dist/web`: a page route in `src/server.ts` doesn't
  exist yet (`test/routes.test.ts` lists them). Try with `dist` moved away.
- A one-column grid on a phone needs `grid-cols-1`: with only `lg:grid-cols-[…]` its column grows to its longest line and
  the page scrolls sideways. A `%` padding is of the parent's width, not the element's.
- `npm run dev` pins the API to `PORT=8795`; `API_PORT` only moves Vite's proxy target. A second checkout needs its
  server started on another port by hand (unverified).
- A push to `canary` or `main` runs CI only; neither deploys. Promotion pushes to `main` with the Actions token,
  which by GitHub's design starts no new CI run there: the commit already passed CI on `canary`.

## Contributions

Outside pull requests go against `canary` and need the contributor agreement (`CLA.md`), signed by a comment that
CLA Assistant Lite (`.github/workflows/cla.yml`) records in the `cla-signatures` branch. The bot doesn't notice a new
pull request by itself: comment `recheck` on it and the bot asks for the signature. Someone who signed before the bot
asked is recorded by one more `recheck`. `CONTRIBUTING.md` carries the self-hosting promise: nothing may be built
hosted-only except the hosting itself and what only a shared server needs (billing, sign-up). Check a change against it.

## Related

- Foreman project **PARSEC** (requirements, phases, tasks; guidelines GL-001, GL-002, GL-007 are cited in PLAN.md).
- `@d3cloudio/auth-client` (D3 Auth sign-in), `homelab-infra` (Nebula firewall, backups, monitoring for Parsec).
- MCP endpoint `/mcp` and personal API tokens: `docs/API.md`.
