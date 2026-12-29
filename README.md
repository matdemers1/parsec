# Parsec

Print tracker for big multi-part prints on Bambu printers. It started as the tracker for the brick-built light
freighter (set 75192) at 250%, printed on an X1 Carbon and an H2S to hang as a chandelier; that build is still
project 1 and the site's front page. Live at **https://parsec.dormice.ai**: anyone can follow a public project;
members sign in to check off plates, download each plate's ready-to-print 3MF, and (for the freighter) open the booklet.

Plan of record: Foreman project **PARSEC** (`foreman_brief PARSEC`). Reasoning and numbers: [docs/PLAN.md](docs/PLAN.md).
Coding agents: follow [AGENTS.md](AGENTS.md).

![Today: the bed to clear, what to load and the plate to print next](docs/images/today.webp)

## Around the app

The pictures show the demo data (`npm run cli -- demo`, below).

- **Today** (`/`): what to do at the printers now, a step at a time, then the days ahead as visits, and which spools to
  have ready by when.
- **Projects** (`/projects`, `/p/<slug>`): one bar for the whole project with when each plate is done, then its plates,
  pieces, filament, build steps and activity.
- **Printers** (`/printers`): what each one is doing, what's loaded and what's next; **Schedule** looks one or two weeks
  ahead, with free time to block out for maintenance, printers that are away for repair, and the days you're away.
- **Filament** (`/filament`): the shelf by kind, maker or color, what to buy by which day, and what's in the printers.
- **Library** (`/library`): things you print again, kits, model sets and a Gridfinity drawer planner.
- **Stats** (`/stats`), **Settings** (`/account`) and **Admin** (`/admin`).

Each person picks how they print (Settings): from Bambu Studio, where every print button gives the plate's 3MF and Parsec
sees the job start by itself, or straight from Parsec.

| A project | Printers | Schedule |
| --- | --- | --- |
| ![A project's bar and plates](docs/images/project.webp) | ![A column for each printer](docs/images/printers.webp) | ![Two weeks ahead for each printer](docs/images/schedule.webp) |

## Projects, people and printers (P-5)

- **Projects**: every part, plate, step, stock move, post and event belongs to one. The v1 build is project 1
  (`freighter`, kind `falcon`: booklet, Print Order.md and LEGO colors); new projects are `generic`. The root shows
  `DEFAULT_PROJECT`; any project is at `/p/<slug>`, API at `/api/p/<slug>/…` (plain `/api/…` is the default project).
- **Roles**: owner (settings, printers, people), edit (runs the build), view (reads a private project). A public
  project's progress is open to anyone; a private one is a 404 to non-members.
- **Invites**: single-use links, 14 days. A project owner invites to their project; the admin (the first account)
  can also invite someone to create their own projects. Sign-up is password + TOTP or D3 Auth (GL-001); there is no
  other way to make an account.
- **Printers**: owned per user, added from `seed/printer-library.json`: every Bambu printer Bambu Studio ships a 0.4
  nozzle profile for (15 as of 2.09), with bed, height, no-print zones and presets. A project prints on some of its
  owner's printers; fit, planner and 3MF templates read the profiles. The four dual-nozzle models (H2C, H2D, H2D Pro,
  X2D) aren't verified headless: the CLI wants a nozzle count, so Bambu Studio may ask for it when a plate opens.
- **Color per printer** (`src/domain/focus.ts`): in a project's settings, a printer can be given one filament to print
  until it's finished. The planner gives it that filament's pieces first and keeps them off the project's other printers
  (unless a piece fits only them); the shared queue prints those plates before the project's others (dispatch rule 11),
  while the project order still decides which project goes first. It ends when the project has no plates left in it on that printer.
- **Storage**: each non-v1 project gets `PROJECTS_DIR/<id>/{source,data}` (`/tank/parsec/projects` on Nebula); uploads
  count against a per-user quota (10 GiB default).

## Importing parts (P-6)

- **Upload** (`/import`, editors): drop a folder, a zip or a 3MF. Files go up in 8 MB chunks at explicit offsets, so a
  reload or a dropped connection resumes; each file's SHA-256 is checked, and bytes the project already has aren't sent.
- **Importers** (`src/domain/importers/`), all producing the same part list: folder (`wall_x12.stl` is 12 of `wall`,
  subfolders are sections, a CSV with `file, qty, name, section, filament, preset` overrides), zip (unpacked with a
  count and size cap), 3MF (objects to STLs, copies counted, Bambu plates as sections), and the v1 Print Order.md.
- **Review** (`/import/<id>`): every part measured and laid on its largest flat face, fit-checked against the project's
  printers, and sliced on the server before anything is committed; names, quantities, sections, orientation, preset and
  filament are editable. Commit plans plates; discard deletes the draft.
- **Slicing** (`slicer/`, docs/SPIKE-T6.1-linux-slicer.md): Bambu Studio 2.09's Linux CLI in its own container on an
  internal network, behind a tiny HTTP wrapper; the app queues jobs per part × printer model × preset (`slice_jobs`),
  runs two at a time, retries, and re-plans when a project's queue drains. On the Mac, `BAMBU_CLI` slices locally.
  Build the image on Nebula with `slicer/build.sh`.
- **Materials** (`/materials`): filament per section or per part; the v1 build keeps its LEGO color mapping.

## Filaments, nozzles and multi-color (P-22)

- **Any filament**: a project prints in any filament line Bambu Studio has a profile for (PLA Matte, PETG Basic,
  PLA-CF, Polymaker, eSUN…), picked in New project or project Settings. The slicer service lists them (`/catalog`) and
  writes the project settings for each printer, nozzle and filament count (`/template`); Parsec caches both in
  `DATA_DIR`. Without the slicer service it offers PLA Basic and PETG HF from the seed.
- **Your own colors**: every Bambu filament comes with Bambu's color list (`seed/bambu-colours.json`, made from
  Bambu Studio's own list by `tools/profiles/colours.py`). For any filament you can add colors
  (name, hex, optional price per kg) on the project's Materials page; the price goes into the plate 3MFs, so printer
  history and Stats count it.
- **Nozzles** (printer page): size and material per printer, or "use what it reports". Slices are per nozzle; a
  printer whose nozzle can't take the filament (carbon or glass fiber needs hardened steel) is left out of the plan, and
  the Plates tab says why.
- **Multi-color models**: a MakerWorld 3MF's painted colors and multi-part objects come through import. Each piece
  keeps its palette, a plate holds pieces with the same palette, the plate 3MF carries the paint, and sending a plate
  asks for an AMS tray per filament. The shelf is charged per filament from the slicer's grams.
- **Two nozzles, two AMS units (H2D, H2D Pro, H2C, X2D)**: Printers shows which nozzle each AMS feeds, and so does the
  send dialog. A plate sent to one prints each filament from the nozzle its tray's AMS is on. Multi-color plates keep
  the back-left corner free for the prime tower, and all their pieces inside what both nozzles reach. A one-color plate
  stays inside what one nozzle reaches (325 mm of an H2D's 350), so that's also the widest piece that fits.
- **Plates in 3D**: a plate's page opens on the plate in 3D, every piece in its colors where it will print on that
  printer's bed, with the prime tower's corner marked; Layout switches to the top-down editor.

## Steps and stages (P-7)

- **Steps board** (`/steps`): a project is sections of steps; each step uses some of each part's pieces. Drag grips to
  reorder sections and steps, drag a part (long-press on a phone) to another step or back to Unassigned, or tick several
  with Select and move them together. Imports land as one section per folder. The queue prints in step order and
  re-plans after every change, keeping printing and done plates.
- **Stages**: Printed (from finished plates), then whatever the project needs: Supports off → Primed → Painted → Placed,
  say. Count pieces per part and step, bulk-advance a selection, or mark a whole step. The v1 build's stages are
  Printed → Dry-fit → Glued, driven from its Build steps tab.

## Plate editor and nesting (P-8)

- **Plate editor** (open any plate): the bed to scale with each piece's real outline seen from above. Editors drag
  pieces (Shift or "Pick several" for more than one), turn them by any angle, and nudge with the arrow keys; red means
  touching or off the bed, amber closer than the planner's gap. Saving checks the layout on the server too and pins the
  plate. Selected pieces move to another plate of the same filament and preset, or to a new plate after this one.
- **Pins**: a pinned plate (or any plate holding a pinned part) is kept through re-plans like a printing one.
  "Plan the plates again…" in the project's menu, and every planner setting, shows the change in plates, kilograms and
  hours before it applies.
- **Footprints** (`src/domain/footprint.ts`): each part's outline on its resting side, rasterised, holes filled,
  traced and simplified, cached under the project's data folder. Shared layout checks are in `src/shared/geom.ts`.
- **Outline nesting** (Settings → Packing): a raster nest at 0.5 mm with quarter-turns, behind a setting.
  `parsec nest-bench` compares it with the box packer on a project.

## Printer watching (P-9)

- **A printer's Setup tab, Your network**: the printer's IP, serial and LAN access code. The code is sealed with
  `PARSEC_SECRET_KEY` (AES-256-GCM) and never sent back; addresses must be on the local network; the printer's
  self-signed TLS certificate is pinned on first connect.
- **The watcher** (`src/domain/watcher.ts`, started by the server; `PARSEC_WATCH=off` disables it) keeps one MQTT
  connection per watched printer (port 8883, user `bblp`), subscribes to its reports and asks once for a full one.
  It never sends a print command. A job maps to its plate by the 3MF's name (`parsec-[project-]X1C-0042-…`): the plate
  starts when the job starts and is done when it finishes; a failed or stopped print asks "did it fail?" on the queue.
- **After each print** (project Settings → When a plate finishes, on by default): a plate that comes off the bed, by the
  watcher or marked done by hand, opens a window anywhere in the app: "Did every piece come out right?" It goes
  through every waiting plate; failed pieces are queued to print again in one re-plan while the plate keeps them as
  printed. "Ask me in an hour" puts it off, with a banner until it's answered. Any finished plate also has "Print pieces
  again". `GET /api/check-ins`, `POST plates/:id/check-in`, MCP `check_in_plate`.
- **Messages** (Settings → Messages): a stopped or failed print, a printer that needs you, a finished plate, by browser
  notification or [Bark](https://bark.day.app). Each phone and browser picks its own. Quiet hours hold what isn't
  urgent and send it as one message when they end.
- **On the printer**: LAN Only mode plus Developer Mode (current firmware). That disconnects it from Bambu Cloud and the
  Handy app; prints go from Bambu Studio on the local network.

## Stats

- **Answers** (`/stats`): are prints coming out right, which printer fails most, what a print costs, how long finished
  beds wait, whether estimates hold, when each printer was last cleaned. Each opens its charts. With too few prints it
  says so instead of guessing.
- **Every print**: one table to search and filter, with each print's readings, log, print file and timelapse.
- **Your month**: a month in five figures, with a few lines to share.
- **Finish times learn**: once a printer has eight watched prints, finish times go by how long it really takes.

## Home Assistant (P-32)

`integrations/home-assistant/` has a Home Assistant integration that follows your printers through Parsec (status,
progress, time left, temperatures, filament, errors, the chamber light) with a personal API token, and a blueprint that
shows a printer's status on a WLED light strip. Install steps are in
[its README](integrations/home-assistant/README.md). Home Assistant never connects to the printers itself.

## Editions: self-hosted and hosted (P-23)

One codebase, two editions, picked per install by `PARSEC_EDITION`:

- **Self-hosted** (`self`, the default): everything above. Printers over the LAN, through Bambu's cloud, the camera,
  every control. Nothing is ever gated here.
- **Hosted** (`hosted`, for parsecprint.com): Parsec never reaches a printer directly and never signs in to Bambu or
  keeps Bambu tokens. The server refuses it, not just the web app: the Bambu account routes are off, a printer can't
  be switched to LAN or cloud, and the watcher, card sync, cloud sync and camera don't connect to anything. Printers
  are added by model to plan with; plates are downloaded and printed from Bambu Studio or Handy, or the printers
  connect through a Parsec relay on the customer's own network.

Hosted accounts have a plan (P-23, T-23.2): **Basic** plans, slices and tracks; **Farm** adds live printers, up to an
allowance (10 unless set). A printer goes by its owner's plan. An admin sets plans in Admin › People until billing
exists; Settings → Sign-in shows yours. Self-hosted Parsec has no plans.

Many customers share one hosted server (T-23.3): project addresses get a short random ending, nobody sees a list of
anyone else's projects, and the root has no project of its own. Colors you add are yours in either edition.

A **relay** (T-23.4, both editions) is a small program on your own network that holds your printers' access codes,
talks to them over the LAN, and keeps one connection out to Parsec: pair it in Settings → Connections with a one-time code,
then pick it in a printer's connection settings. Status, controls, sends, history and alerts work as over the LAN; the
camera and the printer's storage don't come through yet. The protocol is in docs/API.md.

### Running a relay (T-23.5)

The relay is `src/relay/` in this repo, bundled into one file (`npm run build:relay` → `dist/relay.js`) and shipped as
the Docker image `ghcr.io/matdemers1/parsec-relay` (arm64 and amd64, `relay/Dockerfile`). On a Raspberry Pi or any
Linux machine on the printers' network:

```sh
curl -fsSL https://raw.githubusercontent.com/matdemers1/parsec/main/relay/install.sh | sh
```

That installs Docker if it's missing and runs the relay with host networking (it hears printers announce themselves
on UDP 2021), starting with the machine; running it again updates it. Then open `http://<the machine>:8796`, the
relay's setup page: pair it with the code from Parsec's Settings → Connections, and add printers (the ones it found, or by
address) with their access codes. The same from a shell: `docker exec parsec-relay parsec-relay pair|add|remove|status`.
Without Docker: `node dist/relay.js` (Node 22). Its settings and the printers' access codes are in one file,
`relay.json`, readable only by its user (`/data` in Docker, else `~/.parsec-relay`); `PARSEC_RELAY_PORT`,
`PARSEC_RELAY_PAGE` (`127.0.0.1` keeps the setup page to the machine) and `PARSEC_RELAY_NAME` change the defaults.

For sends and controls a printer needs **LAN Only** mode and **Developer Mode** on, which takes it off Bambu's cloud:
Bambu Handy and cloud printing stop working for it, Bambu Studio still prints to it over the network.

The image is published by `.github/workflows/relay.yml` when a `relay-v<version>` tag is pushed (or it's run by
hand); pushes only check that it builds.

`/healthz` and the session say which edition a server is and what it can do (`edition`, `capabilities`).

## Model library (P-10)

- **Libraries** are purchased archives in `LIBRARY_DIR` (on Nebula `/tank/parsec/library`, mounted read-only). Add and
  index one with `parsec library add <slug> <dir> <profile> <name…>` then `parsec library index <slug>`, which reads
  every file into its place in the system (the `vault-ussa` profile reads VAULT's names: kind, family, depth, height,
  part, variant, supports, TPU), measures each mesh, counts pieces in small files, and makes thumbnails and 3D previews.
- **Library page** (`/library`): things you print again (one button each: how many, which spool, which printer, when
  it'd be done), your kits, and your model sets, with one search over all of it. "Uses up a spool" shows only what
  would finish a nearly empty one. A model set has a page of its own (`/library/<slug>`): its parts grouped by what
  they are with every size in a table, the manuals, which of your printers take each, and a download of whatever you pick.
- **Kits** (a model set → New kit) builds any VAULT drawer or sustainer, in any size, depth and height, with a
  roof or interior, baseplate, rails, dividers, and whole-or-halves for big parts. A 2F or 4F drawer module can hold
  shorter boxes (two 1F; or two 2F, a 2F and two 1F, or four 1F), each with its own front, lock and runners, plus the
  geared rails the designer says several boxes need. It shows exactly what one container
  takes and why, its color roles and hardware, and what the manuals leave open. Save it to edit counts, colors and
  files, or build any grouping by hand. Recipes are in `src/domain/vault.ts`.
- **Kit groups in a project** (a kit's "Put it in a project"): N
  containers go into a project as a group, which can start printing now or wait. A project can hold every preset you
  plan; the Steps page's Kit groups card starts them, puts them back to waiting, or removes ones not yet printed.
  Started groups print in the order they were started, each on plates of its own. The panel can make a new project
  on the spot (at 100%, library attached), and the library's owner adding to a project they own attaches it on the
  way. Each container gets a section on the Steps board; parts print as modeled, with supports where the file says so
  and the kit's colors; the card totals the hardware for every group. Library parts are never copied: 3MFs stream
  from the library (`readStlIndexed` + `write3mfFile`), thumbnails and outlines come from the index, and parts over
  `SLICE_MAX_TRIS` (2M) are estimated from volume instead of sliced (the slicer has 3 GB; the biggest modules need
  about 4.5 GB).
- **3D view** (any model's picture): turn and zoom the part as it stands on the
  bed, in the color it'll print in on a kit. It draws a light copy (at most about 60k triangles, under 1 MB) made
  by the indexer with quadric vertex clustering (`src/domain/preview.ts`), so edges stay sharp; the server only
  makes copies of small files itself. Plain WebGL, no 3D library (`web/src/components/ModelView.tsx`).
- **Gridfinity** (P-11, a generated library): bins and baseplates made by
  [gridfinity-rebuilt-openscad](https://github.com/kennetek/gridfinity-rebuilt-openscad) (MIT, pinned at 910e22d,
  in /tank/parsec/generators) through the `scad` service (scad/: the official OpenSCAD dev image, pinned, behind an
  allow-listed parameter wrapper). Files are made the first time anyone asks and kept under DATA_DIR; the name carries
  the parameters (`Bins/2x3/Bin 2x3x6 - 1x2 compartments.stl`), so indexing, previews, kits and downloads work as for
  VAULT. **Make a bin** (`/library/<slug>/bin`): any bin (squares, height, compartments, scoop, label tab, lip, holes)
  or drawer floor (squares, or a size in mm, cut into pieces that fit your biggest bed), drawn in 3D as you choose and
  only made when you print, keep or download it. **Plan a drawer** (`/library/<slug>/plan`): a floor of any size and
  one height for every bin; draw bins by dragging across squares, drag or click sizes in, move them, give each its own
  compartments and one of three colors, see it in 3D, fill the gaps; saved as a kit with the plan kept, so it can be
  laid out again (`web/src/pages/library/Drawer.tsx`, `POST /libraries/:lib/plan`). **Inserts** other people designed
  go in the same plans. "Fit a stacking drawer instead" makes the bins that fill a VAULT drawer (grid from VAULT's own
  baseplate, height from its box, five layouts), saved as a kit to add as a group. Set up with
  `parsec library gridfinity <slug> <name>` and `parsec library generate <slug>` (117 standard files).
- **API and MCP** (P-12): personal tokens (Settings → Connections; hashed, read or read-and-change, revocable,
  never reaching sign-in, tokens, invites, members or LAN codes), a one-request upload, imports that keep their source
  (URL, designer, license), and an MCP endpoint at `/mcp` so Claude can add a downloaded model to a project, review it
  with you and queue it. Reference: [docs/API.md](docs/API.md).
- **Who sees it**: its owner, and members of projects it's attached to (project Settings → Model libraries). Everyone
  else, signed out or not, gets a 404; nothing is cached publicly.

## What it does

- **Catalog**: 669 part types / 7,505 pieces from `Print Order.md` (booklet order, pages, confidence flags), every STL
  measured, per-piece grams and print time from Bambu Studio's own slicer.
- **Orientation**: STLs come in LDraw-style axes (+Y up). Parsec prints studs up, unless another face gives twice the
  bed contact (round pins, Technic beams lie flat).
- **Presets**: each part is Strength (studs, Technic, pins, unsure) or Standard (tiles, slopes, small greebles) by a
  geometry rule; the owner can flip any part.
- **Colors**: LEGO colors → Bambu PLA Basic by CIEDE2000; colors under 0.3 kg fold into a filament already bought.
  Palette from Bambu Studio's `filaments_color_codes.json`.
- **Planner**: single-filament, single-preset plates, walking the booklet with a 40-page look-ahead, MaxRects packing
  with 90° turns, H2S-only parts to the H2S, everything else to whichever printer has fewer hours queued. Parts that fit
  neither bed are held out as "needs split". Re-planning never touches printing or done plates.
- **Plates**: start / done / failed (back to the front), every change in an event log, undo for 10 minutes. The Plates
  tab filters by filament, by weight ("at most 180 g") and by what the printer's AMS already has loaded, to find a
  plate you can send now even out of build order; the filters live in the address, so they can be bookmarked.
- **3MF per plate**: Parsec writes the Bambu project itself; `project_settings.config` comes from templates Bambu
  Studio's CLI exported for each printer × preset, so files open with the right printer, preset and filament.
- **Filament**: counts and spools added, minus finished plates; says which spools to buy and by which day.
- **Activity** (a project's last tab): what printed and what changed, by day, with photos and notes (re-encoded, no
  EXIF/GPS).
- **Assembly** (Build steps): 1,379 booklet steps, dry-fit then glued, "buildable to" from printed pieces; booklet pages
  owner-only.
- **Public side**: a project's page shows progress, pieces and plates, never the shelf, prices or people (the owner's
  first name only if they turn it on). STL renders made here (logo lettering stripped), never booklet images; booklet, STLs and the
  booklet-derived thumbnails are owner-only.

## Develop

```bash
docker compose -f docker-compose.dev.yml up -d   # Postgres 16 on :5435
npm install
npm run dev                                      # API :8795, web :5183 (imports the catalogue on first boot)
npm run typecheck && npm run lint && npm test && npm run build && npm run test:browser
```

`FILES_DIR` (the freighter's source files) defaults to `./tmp/files`; point it at your own copy in `.env`.
A dev-only owner: see `.env.example`.

`npm run pictures` takes 114 pictures of the app (dark, light and phone) and compares them with `origin/canary`, side by
side in `tmp/pictures/changed`. If a page is meant to look different, name it in a commit message:
`Looks-changed: today, printers` (or `all`).

CLI (`npm run cli -- <cmd>`, or `node dist/cli.js` in the container; `PARSEC_PROJECT=<slug>` picks the project):
`import`, `plan`, `owner <email> [file]`, `renders`, `booklet`, `plate3mf <printer-code> <seq> <out>`, `bootstrap`.

**Demo data.** To see every screen with something on it, point a fresh database at the app and run
`npm run cli -- demo [file]`. In a couple of seconds it fills the install with made-up people, printers, eight
projects and two months of printing history, including the awkward cases: a plate printing, a bed to clear, a late
project short on filament, a printer that can't be reached, a failed backup, a locked account and two sign-up
requests. Everyone is @example.com and shares one password, written to `[file]` (or printed); Alex Morgan is the
admin. It refuses to run on an install that already has accounts, and no demo printer has a network address, so
nothing reaches a real printer. Add `--big` for a project of 7,505 pieces and a shelf of 45 colors as well.

### Bambu tooling (Mac, Bambu Studio installed)

- `python3 tools/profiles/flatten.py`: build `seed/printer-library.json` and flatten each printer's presets into
  `seed/profiles/`.
- `tools/profiles/make-templates.sh`: have the Bambu CLI export a project config per printer × preset (30 files).
  Note: `--export-3mf` takes a bare filename and joins it onto `--outputdir`; a full path fails with
  "Unable to open the file …tmp".
- `npx tsx tools/profiles/reslice.ts 2.5`: slice every part in print orientation (~6 min) → `seed/oriented_250.json`.
- `npx tsx tools/profiles/spike-3mf.ts <elem> <n> <x1c|h2s> <strength|standard> out.3mf`: the T-0.6 spike.

## Branches: canary and main

Every change people can notice gets a version (`package.json`) and an entry in [CHANGELOG.md](CHANGELOG.md), which
the app shows on its What's new page (the version at the foot of the sidebar, or the account menu). `/healthz` reports
the running version.

- **`canary`** is what runs at parsec.dormice.ai. New work lands here first, and only a clean checkout of
  `origin/canary` deploys (`scripts/deploy.sh` refuses anything else). Each deploy is tagged `deployed/<UTC time>`.
- **`main`** is the stable branch: install and update from it. It moves up to a canary deploy only after that deploy
  has run for 48 hours, no later deploy rolled it back, and CI passed on it. `.github/workflows/promote.yml` checks
  every three hours (or run it by hand from the Actions tab) and only ever fast-forwards `main`.

## Deploy (Nebula)

`scripts/deploy.sh` syncs to `/DATA/parsec` and rebuilds with docker compose (app, Postgres 16, nightly `pg_dump` to
`/tank/backups/parsec`, cloudflared tunnel `parsec`). Secrets only in `/DATA/parsec/.env` (see
`deploy/server.env.example`). The v1 build's source files are mounted read-only from `/tank/parsec/source`; its renders
and 3MFs live in `/tank/parsec/app`; other projects in `/tank/parsec/projects`. The first account is the admin:
`docker compose exec app node dist/cli.js owner <email> /data/owner.txt`.

Sign in with D3 Auth is built but dormant until `deploy/d3auth-client.json` is imported in the D3 Auth console and the
three `D3AUTH_*` values go in `.env`.

## Install count (opt-in)

Off unless you set `PARSEC_INSTALL_PING=on`. Then a self-hosted install sends this once a day to
`PARSEC_INSTALL_PING_URL` (default `https://parsecprint.com/api/ping`), and nothing else:

```json
{ "install": "<a random id made by this install>", "version": "1.12.0", "edition": "self", "printers": 2, "platform": "linux-x64" }
```

No names, emails, projects, printer details or addresses. The receiving server sees the request's IP address, as any
web request does, and is to keep only the count (parsecprint.com doesn't receive these yet). `src/domain/installPing.ts`
is the whole of it. Hosted Parsec never sends it.

## Contributing

Pull requests are welcome, against `canary`. Start with [CONTRIBUTING.md](CONTRIBUTING.md): it covers the branch
flow, the checks, the [Contributor License Agreement](CLA.md) and the **self-hosting promise** (Parsec stays AGPL and
complete to self-host, whatever happens with a hosted version).

## License

Parsec is free software under the [GNU Affero General Public License v3.0](LICENSE) or (at your option) any later
version. If you run a modified Parsec as a service for other people, the AGPL asks you to offer them its source.

Third-party material in this repository:

- `seed/profiles/`, `seed/printer-library.json`, `seed/bambu-colours.json`,
  `seed/bambu-pla-basic.json`, `seed/bambu-petg-hf.json` are flattened from the printer, process and
  filament profiles that ship with [Bambu Studio](https://github.com/bambulab/BambuStudio) (AGPL-3.0).
- `seed/bambu-barcodes.json` comes from the [Open Filament Database](https://github.com/SimplyPrint/open-filament-database)
  (MIT, © SimplyPrint ApS and the Open Filament Database contributors; the license is in the file), fetched by
  `scripts/bambu-barcodes.mjs`.
- `src/domain/hms-text.json` holds Bambu Lab's published printer error texts, fetched by `scripts/hms-text.mjs`.
- Bambu Lab, Bambu Studio and Bambu Handy are trademarks of Bambu Lab. LEGO is a trademark of the LEGO Group, and
  Star Wars and Millennium Falcon are trademarks of Lucasfilm. Parsec is a fan-made tool, not affiliated with or
  endorsed by any of them. No STL files, instruction booklets or purchased model libraries are included; the freighter
  project reads them from the owner's own files at run time.
