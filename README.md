# Parsec

Print tracker for the brick-built light freighter (set 75192) at 250%, printed on an X1 Carbon and an H2S to
hang as a chandelier. Live at **https://parsec.dormice.ai**: anyone can follow progress; the owner signs in to
check off plates, download each plate's ready-to-print 3MF, and open the booklet.

Plan of record: Foreman project **PARSEC** (`foreman_brief PARSEC`). Reasoning and numbers: [docs/PLAN.md](docs/PLAN.md).
Every sudo command on Nebula: [docs/DEPLOY-LOG.md](docs/DEPLOY-LOG.md).

## What it does

- **Catalogue**: 669 part types / 7,505 pieces from `Print Order.md` (booklet order, pages, confidence flags), every STL
  measured, per-piece grams and print time from Bambu Studio's own slicer.
- **Orientation**: STLs come in LDraw-style axes (+Y up). Parsec prints studs up, unless another face gives twice the
  bed contact (round pins, Technic beams lie flat).
- **Presets**: each part is Strength (studs, Technic, pins, unsure) or Standard (tiles, slopes, small greebles) by a
  geometry rule; the owner can flip any part.
- **Colours**: LEGO colours → Bambu PLA Basic by CIEDE2000; colours under 0.3 kg fold into a filament already bought.
  Palette from Bambu Studio's `filaments_color_codes.json`.
- **Planner**: single-filament, single-preset plates, walking the booklet with a 40-page look-ahead, MaxRects packing
  with 90° turns, H2S-only parts to the H2S, everything else to whichever printer has fewer hours queued. Parts that fit
  neither bed are held out as "needs split". Re-planning never touches printing or done plates.
- **Queues**: start / done / failed (back to the front), every change in an event log, undo for 10 minutes.
- **3MF per plate**: Parsec writes the Bambu project itself; `project_settings.config` comes from templates Bambu
  Studio's CLI exported for each printer × preset, so files open with the right printer, preset and filament.
- **Filament stock** (`/stock`): counts and spools added, minus finished plates; warns when the next plates need more.
- **Build log** (`/log`): progress, ETA, weight, and owner photo posts (re-encoded, no EXIF/GPS).
- **Assembly** (`/build`): 1,379 booklet steps, dry-fit then glued, "buildable to" from printed pieces; booklet pages
  owner-only.
- **Public side**: STL renders made here (logo lettering stripped), never booklet images; booklet, STLs and the
  booklet-derived thumbnails are owner-only.

## Develop

```bash
docker compose -f docker-compose.dev.yml up -d   # Postgres 16 on :5435
npm install
npm run dev                                      # API :8795, web :5183 (imports the catalogue on first boot)
npm run typecheck && npm run lint && npm test && npm run build
```

`FILES_DIR` defaults to the iCloud folder (`~/Documents/3D_Models/06_Brick_Millennium_Falcon_Set`).
A dev-only owner: see `.env.example`.

CLI (`npm run cli -- <cmd>`, or `node dist/cli.js` in the container): `import`, `plan`, `owner <email> [file]`,
`renders`, `booklet`, `plate3mf <printer> <seq> <out>`, `bootstrap`.

### Bambu tooling (Mac, Bambu Studio installed)

- `python3 tools/profiles/flatten.py`: flatten the system presets into `seed/profiles/`.
- `tools/profiles/make-templates.sh`: have the Bambu CLI export a project config per printer × preset.
  Note: `--export-3mf` takes a bare filename and joins it onto `--outputdir`; a full path fails with
  "Unable to open the file …tmp".
- `npx tsx tools/profiles/reslice.ts 2.5`: slice every part in print orientation (~6 min) → `seed/oriented_250.json`.
- `npx tsx tools/profiles/spike-3mf.ts <elem> <n> <x1c|h2s> <strength|standard> out.3mf`: the T-0.6 spike.

## Deploy (Nebula)

`scripts/deploy.sh` syncs to `/DATA/parsec` and rebuilds with docker compose (app, Postgres 16, nightly `pg_dump` to
`/tank/backups/parsec`, cloudflared tunnel `parsec`). Secrets only in `/DATA/parsec/.env` (see
`deploy/server.env.example`). Source files are mounted read-only from `/tank/parsec/source`; renders and 3MFs live in
`/tank/parsec/app`. Owner account: `docker compose exec app node dist/cli.js owner <email> /data/owner.txt`.

Sign in with D3 Auth is built but dormant until `deploy/d3auth-client.json` is imported in the D3 Auth console and the
three `D3AUTH_*` values go in `.env`.
