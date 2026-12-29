# Parsec API and MCP

Parsec's own web app runs on this JSON API. With a personal token, scripts and Claude can use it too (PARSEC-P-12).

## Tokens

Make one on **Account → API and Claude**. It is shown once; Parsec keeps only its SHA-256.

```
Authorization: Bearer pst_…
```

- **A token is you**, through your site role and project roles: it sees what you see and changes what you can change.
  Site roles (PARSEC-P-18): **Admin** (everything), **Maker** (own projects, printers, shelf, common prints, tokens),
  **Member** (works in projects they're invited to, tokens), **Viewer** (read-only everywhere, no tokens). A route your
  role doesn't allow is a `403`. Turning an account off revokes its tokens for good.
- **Read only** tokens can only `GET`. **Read and change** tokens can do everything below.
- **Never, whatever the scope:** signing in, passwords and two-factor (`/api/auth/*`), tokens (`/api/me/tokens`), invites and
  members (`…/invites`, `…/members`), the admin panel (`/api/admin/*`), and printers' LAN access codes (`/api/printers/:id/lan`).
  Those stay in the browser.
- A bad, expired or revoked token is a `401` at once. Revoke from the same page.

Errors are `{ "error": "what went wrong" }` with a 4xx status. A private project you can't see is a `404`, not a `403`.

## Projects and you

| | |
|---|---|
| `GET /api/projects` | Projects you can see: `slug`, `name`, `kind`, `public`, `material`, `role` |
| `POST /api/projects` | `{ name, public?, printerIds?, material? }` → `{ id, slug, name, material }`. Gets all your printers unless you list ids. `material` is `"pla-basic"` (default), `"petg-hf"` or any line in `GET /api/materials`, by key or name (`"bambu-pla-matte"`, `"Bambu PLA Matte"`) |
| `GET /api/projects/setup` | Projects you're still setting up in the guided New project flow (made with `setup: true` on `POST /api/projects`): hidden from lists and visitors until `POST /api/p/<slug>/setup/finish` `{ importId? }` commits the import, creates it and answers its address (`slug`), which follows the name it ended up with; `DELETE /api/p/<slug>/setup` throws one away with its uploads |
| `GET /api/dropoffs` | `{ links }`: the drop-off links of every project you own: `id`, `name`, `url`, `slug`, `project`, `lastUsedAt`, `sends` (added to the project), `waiting` (sent, nobody has looked), `pieces` and `printed`, `bytes`, `maxBytes`, `endsAt`, `revokedAt` (turned off; it can be turned back on) |
| `GET /api/today` | The day as the Today page shows it: `todo` (what needs you now, first things first: a print that stopped, a free printer with its next plate, a plate to check), `days` (today and two more: `visits`, `events`, hands-on `minutes`, the longest `free` stretch), `buy` (short filaments and when each is needed), `trip` (a plate worth putting off to save a visit) and `held` (plates put off) |
| `GET /api/schedule?days=&waiting=1` | Each printer's plan for the next `days` (14 at most): `slots` with when and why (`waiting=1` adds the plates waiting for filament after the rest, marked `waits`), what's `loaded`, times blocked out (`blocks`), and `cleaned` (the last clean and the hours printed since; null until one is noted) |
| `POST /api/printer-blocks` | Block time out on your printers for maintenance: `{ printerIds, from, to, note?, plates? }`, 90 days at most, or `to: null` until you say it's back. No plate is planned over it, so finish dates move. `plates: "keep"` (default) leaves its waiting plates; `"move"` re-plans your projects onto their other printers and answers `moved: { plates, stayed, failed }`. `DELETE /api/printers/:id/blocks/:blockId` frees it, and shares plates out again if they had moved |
| `GET`/`POST /api/me/away`, `DELETE /api/me/away/:id` | When you're away: `{ from, to, note? }`, 90 days at most. Nothing is planned to start on your printers then; what's printing finishes |
| `POST /api/printers/:id/cleans` | Note that you cleaned the printer, so its hours count from now. `DELETE /api/printers/:id/cleans/:cleanId` takes it back |
| `GET /api/check-ins` | `{ plates }`: finished plates nobody has checked, newest first, in every project you can edit that asks (14 days back): `id`, `seq`, `slug`, `project`, `printerName`, `pieces`, `doneAt`, `items [{ elem, name, count, reprint }]`. Answer each with `POST /api/p/:slug/plates/:id/check-in` |
| `GET /api/printers` | Your printers: `id`, `code`, `model`, `bed` |
| `GET /api/printers/live` | Each printer as it last reported (PARSEC-T-17.2): `connected`, `updatedAt`, `telemetry` (state, stage, job, temperatures, fans, speed, lights, door, AMS, HMS errors). `/api/printers/live/stream` is the same as server-sent events |
| `POST /api/printers/:id/command` | Control a printer you own (PARSEC-T-17.4), with a **Read and change** token too (owner's choice, 2026-12-05): `{ kind: "pause" \| "resume" \| "home" \| "unload" \| "clearError" }`, `{ kind: "stop", confirm: true }`, `{ kind: "speed", level: 1-4 }`, `{ kind: "light", on }`, `{ kind: "temp", heater: "nozzle" \| "bed" \| "chamber", target }`, `{ kind: "fan", fan: "part" \| "aux" \| "chamber", percent }`, `{ kind: "move", axis, mm }`, `{ kind: "load", unit, slot }`, `{ kind: "detection", module, on, sensitivity? }`, `{ kind: "recording", on }` (camera recording to the SD card). `409` with the reason when the printer's state doesn't allow it. Every command is logged: `GET /api/printers/:id/commands` |
| `GET /api/materials` | Every filament line Parsec can print (PARSEC-T-22.2), from the slicer's catalog (`source: "slicer"`, else `"seed"`, the two below): `id`, `name`, `line`, `vendor`, `type`, `density`, `hrc` (nozzle hardness it needs: above 20 wants hardened steel), `cost`, `support`, `seeded` (comes with Bambu's color list) |
| `GET /api/filaments?material=` | Filament colors: Bambu's, and the ones you added: `code`, `name`, `hex`, `material`, `materialName`. `?material=petg-hf` for one material |
| `GET /api/filament-colours?material=` | Colors for one material: Bambu's and yours (`mine`), with `costPerKg`, `maker`, `line` and `kind` |
| `POST /api/filament-colours` | `{ material, name, hex: "#RRGGBB", costPerKg?, maker? }`: a color of your own (code `c…`), seen by you and the projects you're in. A name that maker already has in that material is refused |
| `PATCH /api/filament-colours/:code` · `DELETE` | Change one of yours (`name`, `hex`, `maker`, `costPerKg`, `null` clears the price), or remove one no part, plate, spool, order or barcode uses |
| `GET /api/printer-library` | Models Parsec knows, with `bed` and the `nozzles` Bambu Studio has profiles for |
| `PATCH /api/printers/:id` | (owner) `{ name?, nozzle?, nozzleType?: "stainless_steel" \| "hardened_steel" \| "tungsten_carbide" \| null }` (PARSEC-T-22.3). A new nozzle re-slices for it and re-plans the projects it's in; one that can't take a project's filament is left out of its plan |
| `GET /api/me/storage` | Your upload quota and what's used |
| `GET /api/shelf` | Your filament shelf: per filament its `maker`, `line` and `kind`, `onHand`, `spools`, `needNext`/`needAll` over every project you own that isn't archived, `need` in the next two `weeks` and `month`, `buyBy` (when each 1 kg spool to buy is needed, `null` with no date), `short`, `unassigned`; `orders` on the way; every spool (`grams` at its last weigh-in, `left`, `status`, `plates`); the `barcodes` you've named; `starting` counts until it's set up |
| `POST /api/shelf/start` | `{ counts: [{ code, grams }] }`: set the shelf up, a spool per count (`[]` starts it empty) |
| `POST /api/shelf/spools` | `{ code, grams? (1000), count? (1), note? }`: add sealed spools |
| `PATCH /api/shelf/spools/:id` | `{ grams?, status?: "sealed"\|"open"\|"empty", note? }`: `grams` is a weigh-in, net of the spool |
| `POST /api/shelf/orders` | `{ items: [{ code, count, grams? }] }`: spools you've ordered. Adding or scanning one of that color ticks it off |
| `PUT /api/shelf/orders/:code` | `{ count }`: how many of a color are on the way; `0` cancels it |
| `POST /api/shelf/orders/arrived` | `{ codes? }`: they're here, so each becomes a sealed spool; answers `added` |
| `POST /api/shelf/scan` | `{ text }`: a scanned barcode. One you've named, or else one on the built-in list of Bambu's boxes (`known.builtIn`), adds its spool (`known`, `spoolId`); an unknown one comes back with `known: null`, plus `blend` (its name) and `grams` when it's a gradient or multi-color filament the shelf has no color for |
| `POST /api/shelf/barcodes` | `{ text, format?, code, grams }`: name a barcode and add the spool it was scanned for. Yours goes before the built-in list. A 12-digit UPC-A is kept as its 13-digit EAN |
| `DELETE /api/shelf/barcodes` | `{ text }`: forget one you named, so the next scan goes by the built-in list, or asks |
| `DELETE /api/shelf/spools/:id` | A spool added by mistake; one plates printed from is marked empty instead |
| `GET /api/common` | Common prints (PARSEC-T-14.3): `threshold` (15 %), your `items` (title, `files`, `pieces`, per-material estimates: `grams`, `hours`, `sliced`, `printers` it fits), every `spools` entry in your AMS units (printer, slot, `percent`, `grams`, filament, `low`, and `comingOut` when the next plate changes material or needs another filament loaded), and common-print `plates` queued or printing |
| `POST /api/common/items?name=bin.3mf[&title=]` | The model file as the body (.3mf, .stl, .zip): a new common print, sliced for each material, nothing queued. The same file twice is refused |
| `POST /api/common/items/:id/files?name=lid.stl` | Another file for a common print; its pieces print with the rest |
| `PATCH /api/common/items/:id` | `{ title }` |
| `DELETE /api/common/items/:id` | Take a print off the list; pieces already queued or printed stay |
| `POST /api/common/print` | `{ itemId, printerId, filamentCode, count? (1-10) }`: that many in that filament, on plates pinned to the front of that printer's queue, ahead of every project |
| `DELETE /api/common/plates/:id` | Take a queued common-print plate back off, with its pieces |
| `GET /api/common/items/:id/when?count=1&material=pla-basic` | For each printer it fits: when it would start and finish if it went in now, and what it moves back |
| `GET /api/common/items/:id/picture.png?hex=101820` | Its picture, in that color |
| `POST /api/common/items/:id/project` | `{ slug }` (one of your projects) or `{ name, material? }` (a new one): its files go in as an import to look over. Answers `{ slug, name, setup, importId }` |
| `POST /api/p/:slug/parts/:elem/common` | `{ title? }`: a project's piece becomes something to print again. Refused for pieces from a model set |
| `GET /api/library/kits` | Every kit in every model set you may see: `pieces`, `grams`, `hours`, the `printers` all of it fits, how many times it's been `printed` and in which project last. Each item of a kit has a `role` (`body`, `dark`, `accent`): the same file can be in one kit in more than one |

## One project: `/api/p/:slug/…`

Reads work for anyone who can see the project; changes need **edit** (settings need **owner**).

| | |
|---|---|
| `GET project` | Name, `kind`, `public`, `material`, `materialName`, your `role`, printers, and `by`: the owner's first name when they show it on the public page (`showName` in `settings`). Signed out, or on a public project you aren't on, project reads leave out the shelf (`stock` has only what the project needs), notes on plates, holds and the owner's color list |
| `GET overview` | `material { id, name }`, progress, ETA (plates waiting for filament are counted after the rest, as if it had arrived; `needsFilament` says so), per-printer queued/printing/done (`n`, `seconds`, `grams`), grams and pieces by color (`byColour`) and by the filament they print in (`byFilament`: `pieces`, `done`, `grams`, `gramsDone`), parts too big to print |
| `GET road` | The plan as a line from now to the finish: `now`, `finish`, `needsFilament`, `pieces` of `of`, `done` (finished plates), `plates [{ id, seq, printerId, status, start, end, waits, pieces, filaments, parts, after? }]` (`after`: other projects' plates its printer does first, `[{ project, plates, why }]`, members only; `project` is null for one you can't see) and `runsOut [{ code, at }]` |
| `GET queues?limit=N&done=N` | `{ printers: [{ code, name, paused, unable, printing[], queued[], recent[], live }] }`; a plate has `seq`, `filament`, `filaments` (a multi-color plate's, in slot order, with `grams`), `pieces`, `hours`, `grams`, `preset`, `step`. `unable` says why the printer is left out (its nozzle can't take the filament) |
| `GET /files/p/:slug/stl/:elem.stl[?size=print]` | A part's STL as it was added; `size=print` gives it at the size it prints: the project's scale, `fitScale` and `fitZones` applied. Edit access |
| `GET parts` | Every part with size, quantity, preset, filament, fit, estimate, printed, `down` (the side on the bed) and `printer` (the one picked for it, or null) |
| `GET activity?kind=&before=&limit=` | What happened, newest first: `{ items: [{ key, kind (print, post, change), at, title, detail, by, plate, undone, undoable, ask, photos }], more }`. `kind` is `all`, `prints`, `posts` or `changes`; send `more` as `before` for the next page. `ask`: a finished plate nobody has checked. Visitors and viewers get only posts |
| `GET timeline?tz=` | `{ days: [{ day, plates, pieces, grams }] }`, counted by the days of `tz` (`America/New_York` unless you say) |
| `POST plan` `{ dryRun?, settings? }` | Plan the waiting plates again. With `dryRun` nothing is written: `before` and `after` `{ plates, grams, hours }` say what would change, and `settings` tries other planner settings first |
| `GET board` | The build steps: `sections[{ id, name, steps[{ id, name, note, parts[{ elem, qty, reached[] }], complete[] }] }]`, `stages`, `unassigned`. `reached` counts pieces per stage; `note` is empty for visitors |
| `PATCH board/steps/:id` | `{ name?, note? }` |
| `GET stock` | Per filament this project uses: `onHand` on its owner's shelf, this project's `needNext` and `needAll`, `needAllProjects`, `short` (counts every project's next plates) |
| `GET sources` | Models imported from elsewhere: `source { url, title, designer, license }`, `parts`, `committedAt` |
| `GET plates/:id` | One plate: its view, `layout`, `bed`, `exclude` (no-print zones, plus the prime tower's corner on a multi-color plate), `tower` (that corner, or null), `reach` (stretches of the bed as `[from, to]` mm from the left, one of which must hold every piece: narrower than the bed on a two-nozzle printer), `scale`, outlines for the layout editor |
| `GET plates/:id/preview.bin` | The plate in 3D, every piece where the layout puts it: `PRV2`, the library preview format (`src/shared/preview.ts`) with the plate's filament colors and a color per triangle. Add any `?v=` to skip the browser's hour of cache after a layout change |
| `GET plates/:id/picture.png` | The plate as a small see-through picture: its pieces in their filament colors; `?bed=1` puts them on the bed. Add any `?v=` to skip the browser's cache |
| `POST plates/:id/start` · `done` · `failed` | Check a plate off (the same undo window as the app) |
| `POST plates/:id/reprint` `{elem, count}` | Print `count` of a started plate's `elem` again (unusable pieces); they stay on the plate and the re-plan queues them with the part's current fit. `count: 0` takes it back |
| `POST plates/:id/check-in` `{outcome, failed?, at?, reason?}` | How a done plate went: `outcome` `good`, or `some` with `failed: [{elem, count}]`, which print again in one re-plan. `at` (which pieces, by their place in the plate's `layout`) and `reason` (`lifted`, `stringy`, `snapped`, `supports`, `other`) are kept with the plate. Answering again replaces the last answer: a part given with `count: 0` has its reprint taken back (with `good` too), one left out keeps it, and nothing re-plans when no count changes. Plates in `GET plates/:id` and `queues` (`recent`) carry `checkIn`: `pending` (done, unanswered, and the project's `checkIn` setting is on), `good`, `some` or null |
| `POST runs/:id/answer` `{answer}` | What another print of a finished plate's file was for, when no identical plate was waiting (`GET /api/today` asks, as a task of kind `again` with the run's id in `run.jobId`): `more` (the project needs that many more, and the copy counts), `replace` (the first came out bad: pieces waiting to print again are taken back) or `extra` |
| `POST plates/:id/printer` `{printerId, at?}` | Move a queued plate to another printer of the project, `next` in line there or `last`; its own printer reorders it. It's kept as it is from then on |
| `POST plates/:id/hold` `{until}` | Don't start a queued plate before `until` (48 hours ahead at most); `null` takes it back. A re-plan leaves it in place meanwhile |
| `GET plates/:id/spots` | Where each piece sits in `picture.png?bed=1`, for tapping one |
| `PUT project/printers` | (owner) `{ printerIds, paused?, focus? }`: the project's printers in order, which sit it out, and with `focus` (`[{ id, code: string \| null }]`) the filament each prints first until it's finished; printers `focus` leaves out keep theirs. A paused printer keeps its printed and printing plates; queued ones re-plan onto the others, and parts only it takes come back as `waiting`. A printer that has printed here can be paused, not removed |
| `PATCH parts/:elem` | `{ preset?, fitScale?, fitZones?, fitNote?, noBrim?, holeMm?, supports?, qty?, down?, printerId? }`. `qty` is how many to print in all: more join its last step, fewer come off the plates, never below what's printed (the Falcon never goes below its booklet). `down` is the side on the bed (`-z`, `+z`, `-x`, `+x`, `-y`, `+y`), and `printerId` the one printer to use (null for any that takes it). `fitZones` (or null to remove): up to 16 cylinders `{ axis: "x"\|"y"\|"z", at: [u, v], from, to, r, across }` in the STL's own axes at 1:1 mm (`at` = the axis's position in the other two axes, in order); vertices inside print `across` (0.5–1.5) as far from the axis, length kept, before `fitScale`. For shrinking only some features, such as a connector's male pins while its hole stays. `supports: true` prints that part with Bambu's tree supports (auto: the slicer places them under overhangs; Parsec doesn't judge overhangs itself). Supports and the brim change only the plate files, never the plan, so queued plates stay; a generic part's numbers are sliced again at the next re-plan. `GET plates/:id` gives each item's `supports` |
| `PATCH project` | (owner) `{ name?, public?, material? }`. A new material takes every part to the same color in it (by name, else the nearest; for a filament without Bambu's color list, a color of yours with the same name and hex), re-slices and re-plans; printed plates stay as they were. The Falcon stays PLA Basic |
| `PUT parts/:elem/palette` | `{ slot, code }`: one filament of a multi-color part (PARSEC-T-22.4); slot 1 is its main one. Re-plans |
| `POST plates/:id/send` | Slice and start a plate on a watched printer: `{ bedClear: true, tray: { unit, slot } \| "external", trays?, bedLeveling?, flowCali?, timelapse? }`. A multi-color plate needs `trays`, one AMS tray per filament in slot order (no external spool, no tray twice) |

A finished plate takes its grams off its owner's shelf: open spools of its filament first (least left first), then sealed
ones, oldest first. Undo gives them back. Nothing is charged until the shelf is set up (P-14).

### Materials

A project prints in one material: **PLA Basic** (`pla-basic`, the default), **PETG HF** (`petg-hf`), or since P-22 any
filament line Bambu Studio has profiles for (`GET /api/materials`; key = the line name as a slug, e.g.
`bambu-pla-matte`). Only PLA Basic and PETG HF come with Bambu's color list; for the rest, people add their own colors.
A multi-color part prints its palette from the same material. The material decides the
colors its parts can take, the slicer profiles (Bambu's stock `Bambu PETG HF @BBL <printer>` for PETG HF, on the
Textured PEI plate), the grams (PETG HF weighs 1.28 g/cm³ in Bambu's profile, PLA Basic 1.26) and the filament
settings in its plate 3MFs.

| PETG HF color | Code | | PETG HF color | Code |
|---|---|---|---|---|
| Black | 33102 | | Blue | 33600 |
| White | 33100 | | Lake Blue | 33601 |
| Gray | 33101 | | Green | 33500 |
| Dark Gray | 33103 | | Lime Green | 33501 |
| Orange | 33300 | | Forest Green | 33502 |
| Red | 33200 | | Yellow | 33400 |
| Peanut Brown | 33801 | | Cream | 33401 |

From Bambu Studio 2.09's `filaments_color_codes.json`. There is no PETG HF Light Gray or Silver.

### Adding models

1. **Upload.** One request, raw bytes, streamed to disk (up to 2 GB, within your quota):

   ```bash
   curl -fsS --data-binary @"Drawer bins.3mf" -H "Authorization: Bearer $PARSEC_TOKEN" \
     "https://parsec.dormice.ai/api/p/office-storage/source-files?name=Drawer%20bins.3mf"
   # → { "path": "Drawer bins.3mf", "duplicate": false, "size": 1830211 }
   ```

   `.3mf`, `.zip`, `.stl` and `.csv` (a manifest: see below). The same bytes twice are noticed
   (`duplicate: true`, the existing path). For very large files there's the resumable upload the app uses
   (`POST uploads`, `PUT uploads/:id?offset=`, `POST uploads/:id/complete`).

2. **Start an import.** `POST imports` with `{ paths: [...], source?: { url, title?, designer?, license? } }`. Every part is
   measured, laid on its largest flat face and queued for slicing on Nebula. A Bambu project 3MF's plates become sections.
   Nothing is planned yet: it's a draft.

3. **Review.** `GET imports/:id`: each part's size, quantity, section, filament, preset, which printers fit it, and its
   sliced grams and hours (`slicing: "slicing"` until done, usually a minute or two). Change a part with
   `PATCH imports/:id/parts/:elem` `{ name?, qty?, preset?: "strength"|"standard", filament? (a code of the project's material), down?, section?, supports?, noBrim? }`, or take
   parts out with `POST imports/:id/drop` `{ elems: [...] }`.

   Colors all at once: `PATCH imports/:id` `{ filaments: [{ code, colour?, elems?, slot? }], source? }`. `colour` is one of
   the file's own colors (`sourceColour`, or `null` for parts it gave none), so everything it had in that color follows,
   in parts with several colors too; `elems` names parts instead, with `slot` for one color of a painted part; neither
   means everything. `source` sets the credit, `null` takes it off.

   **Manifest CSV.** A header row, then one row per STL; columns by name, any order, comma or semicolon. `file` is
   required; the rest are optional: `name`, `qty`, `section`, `filament`, `preset` (`Strength` or `Standard`). The
   filament is a color **of the project's material**, by code or name, with or without the material:
   `33102`, `Black`, `PETG HF Black` in a PETG HF project. A code or name of the other material (`10101`,
   `PLA Basic Black`) becomes the same color in the project's material, with a warning; a color the material doesn't
   make is a warning and the part prints in the material's Black.

   ```csv
   file,name,qty,section,filament,preset
   shelf.stl,Shelf,2,Frame,33103,Strength
   latch.stl,Latch,8,Hardware,PETG HF Orange,Standard
   ```

   `GET imports/:id/plan` says what would happen if it went in now, and saves nothing: every plate (`plates`, `added`
   on those with new parts), when the project would be done (`finish`, and `now` without the draft), what filament the
   parts need against the shelf, and which parts are too big. `?outlines=1` adds piece outlines. `POST imports/:id/picture`
   `{ printerId, filaments, layout }` draws one of those plates as a PNG.
4. **Commit** with `POST imports/:id/commit`: the parts join the project and the plates are re-planned. Or
   `POST imports/:id/discard`.

### Gridfinity add-ons (`/api/libraries/:lib/…`)

Trays and inserts other people designed, uploaded into a Gridfinity library (its owner only). Each object's
footprint comes from the feet under it, and the grid planner places it like a bin (`bins[].file` in `POST plan`).

- `POST addons?name=tray.3mf[&source=…]`, the raw .stl, .3mf or .zip as the body (95 MB at most): every object is
  read, turned base-down if it was modeled upside down, and filed as `Custom/<W>x<D>/<name>.stl` (`Custom/Other/` when
  it isn't on the grid). A 3MF's title, designer and license go in `source`. Returns `{ files, notes }`, each file with
  `shape: { w, d, feet, flipped, height, units, how }`.

  ```sh
  curl -H "Authorization: Bearer $PARSEC_TOKEN" --data-binary @tray.3mf "https://parsec.dormice.ai/api/libraries/gridfinity/addons?name=tray.3mf"
  ```

- `PATCH addons/:id` `{ title?, w?, d?, source? }`: rename, or set the footprint by hand (`null` for none).
- `DELETE addons/:id`: not while a kit or a project uses it.

## MCP

`POST /mcp` speaks MCP (Streamable HTTP, stateless, JSON replies) with the same token:

```bash
claude mcp add --transport http parsec https://parsec.dormice.ai/mcp --header "Authorization: Bearer $PARSEC_TOKEN"
```

Tools call the routes above as you, so roles and the token's scope apply the same way. Read-only tokens see the read
tools only.

| Tool | Does |
|---|---|
| `list_projects`, `list_printers`, `list_filaments` | What there is (`list_filaments` takes `material`) |
| `create_project` | A new project (write); `material`: `pla-basic` or `petg-hf` |
| `project_summary` | Progress, finish date, hours and kg left per printer, kg by filament, stock against need |
| `queue` | What each printer is printing and what's next, and whether it's paused here |
| `pause_printer` | Pause a printer for one project, or resume it (owner, write) |
| `reprint_pieces` | Print some of a plate's pieces again (write) |
| `check_in_plate` | Say how a finished plate went; failed pieces print again (write) |
| `list_files`, `upload_command` | Uploaded files; the exact `curl` line to upload a local file (token from `$PARSEC_TOKEN`) |
| `start_import`, `review_import`, `edit_import_part`, `drop_import_parts`, `commit_import`, `discard_import` | The import flow above (writes need a write token) |
| `model_sources` | Where a project's models came from |

### MakerWorld

Parsec never downloads from MakerWorld itself, and nobody signs in as you. Give Claude the model's link: it reads the
public page for the title, designer and license; you download the 3MF (one click, signed in); Claude uploads it with
`upload_command`, starts the import with the page as its `source`, and shows you the review (parts, time, filament) before
it commits anything.

## Editions (PARSEC-T-23.1)

`GET /healthz` and `GET /api/auth/session` (signed in or not) include `edition` (`"self"` or `"hosted"`) and the
session `capabilities`: `{ lan, bambuCloud, relay, camera }`. Self-hosted has all four; hosted has only `relay`.
The session also says `defaultProject` (whether the root paths such as `/api/project` have a project behind them; a
new install or one whose first project was deleted has none) and, signed out, `showcase` (`{ slug, name }` of that
project when it's public, else `null`), which the sign-in page links to.
On hosted:

- every `/api/bambu…` route is a `404`;
- `PUT /api/printers/:id/lan` and `PUT /api/printers/:id/connection` with `lan` or `cloud` are a `403`
  (`connection` `none` still works, to switch off a printer left on LAN);
- the printer's storage (timelapses, sending over FTPS) and the camera aren't reached.

The error says how printers connect on hosted Parsec.

**Plans (PARSEC-T-23.2), hosted only.** The session has `plan`: `{ plan: "basic" | "farm", name, printers, live }`
(`printers` is how many may be live at once, `live` how many are); `null` when self-hosted. A printer goes by its
owner's plan. On Basic, anything that reaches a printer (`POST /api/printers/:id/command`, `POST /api/p/:slug/plates/:id/send`,
timelapses, the camera) is a `402` with `{ error, needs: "farm" }`, and so is switching a printer to a live connection
when the plan has no room. Admins set plans with `PATCH /api/admin/users/:id { plan?, printers? }` (`printers`: a
number, or `null` for the plan's own 10); it answers `{ plan, printers, switchedOff }`, the printers switched to not
watched to fit. On self-hosted that's a `400`.

**Many customers on one server (PARSEC-T-23.3), hosted only.** New project slugs end in six random hex characters
(`shelf-brackets-3fa9c1`); `GET /api/projects` lists only projects you're a member of (a public project is still open
to anyone with its link); there's no default project, so `/api/project`, the root-mounted project routes and
`/api/public/stats` are `404`. In both editions a custom color is usable only by its owner and the members of their
projects: an unknown or someone else's color code is a `400`.

## Relays (PARSEC-T-23.4)

A relay is a small program on the customer's own network (T-23.5) that holds their printers' access codes, talks to
the printers over the LAN, and keeps one outbound WebSocket to Parsec. Parsec never stores an access code for a relay
printer and never dials the customer's network. Relays work in both editions.

Signed in, browser only (API tokens are refused), `printers.manage`:

- `GET /api/relays`: yours, `[{ id, name, prefix, version, connected, createdAt, lastSeenAt, printers }]`; `printers`
  is what the relay reaches, `[{ serial, model, name, connected, error, printerId, printerName }]` (`connected` is
  `null` for a printer it wasn't asked to watch).
- `POST /api/relays/pairing`: a one-time code, `{ code: "ABCD-EFGH", expiresAt }`, good for 15 minutes, kept as a
  hash. Five may be waiting at once; ten relays at most.
- `PATCH /api/relays/:id { name }`, `DELETE /api/relays/:id` (its secret stops working, its socket closes with
  `4001`, and its printers go back to not watched: `{ ok, printers }`).
- `PUT /api/printers/:id/relay { relayId, serial, enabled? }`: watch this printer through that relay, as the printer
  it reaches with that serial; `enabled` (default `true`) switches the connection to `relay`, with the hosted plan
  check (`402` on Basic). A serial already attached to another Parsec printer is a `403`. Answers like
  `GET /api/printers/:id/lan`, which now has `relay: { relayId, relayName, serial, relayConnected, printerConnected }`.
  `DELETE /api/printers/:id/relay` detaches it. `PUT /api/printers/:id/connection` takes `relay` too.

Commands, sends, the queue, job history and alerts work the same for a relay printer as for a LAN one. The camera and
the printer's storage (timelapses, card sync) don't come through a relay yet.

What the relay calls, with no session:

- `POST /api/relay/pair { code, name?, version? }` → `{ relayId, name, token, ws, protocol }`. `token` (`prl_…`) is
  the relay's secret, shown once and stored as a hash. A wrong or used code is a `401`; wrong codes slow down per
  address like signing in (`429` with `Retry-After`).
- `GET <ws>` (`/api/relay/ws`) with `Authorization: Bearer prl_…`: the WebSocket. A relay's secret works nowhere else
  (any other route answers `401`). A second connection with the same secret replaces the first (`4002`).
- `GET /api/relay/files/:key` with the same header: a plate file Parsec asked this relay to upload, until the upload
  ends (or 30 minutes).

The protocol (version 1) is JSON text frames:

| From | `t` | Fields |
| --- | --- | --- |
| Parsec | `welcome` | `protocol`, `relayId`, `name`, `watch` (serials to watch) |
| Parsec | `watch` | `serials`: the list changed |
| Parsec | `command` | `id`, `serial`, `payloads`: MQTT messages to publish to `device/<serial>/request`, sequence ids set |
| Parsec | `upload` | `id`, `serial`, `name`, `url`, `size`, `sha256`: fetch `url` with the bearer, put it on the printer over FTPS as `/<name>` |
| relay | `hello` | `protocol`, `version`, `printers: [{ serial, model?, name? }]`: no addresses, no access codes |
| relay | `printers` | `printers`: what it reaches changed |
| relay | `state` | `serial`, `connected`, `error?`: its connection to one printer |
| relay | `report` | `serial`, `msg`: the printer's MQTT report as it arrived (ask for `pushall` and `get_version` on connecting) |
| relay | `progress` | `id`, `stage` (`fetching`, `uploading`, `starting`), `done?`, `total?` |
| relay | `result` | `id`, `ok`, `error?`: a command published, or an upload on the printer |

Parsec only takes `state` and `report` for printers in `watch`; anything else is dropped. A command with no `result`
within 15 s fails, an upload within 20 minutes. Parsec pings every 30 s and drops a relay that misses one.

## Accounts and the admin panel (PARSEC-P-18)

Browser only. `POST /api/auth/signup` takes `{ email, password, displayName?, note?, human }`, where `human` is a Cloudflare
Turnstile answer. With `invite` it makes an active account at once. Without one it answers `202 { status: "pending" }`
whether or not the email already has an account, and a new account waits for an admin. A pending or turned-off account's
right password gets a `403` with `status: "pending" | "disabled"`. `POST /api/auth/help` takes
`{ email, kind?: "password" | "phone", human? }` and tells the admins someone can't sign in; it answers
`202 { status: "asked" }` whether or not the address has an account.

| | |
|---|---|
| `GET /api/admin/users?status=` | Everyone (requests first): role, status, request note, last seen, projects, printers, tokens, 2FA |
| `POST /api/admin/users/:id/approve` | `{ role? }`: let a request in (the site's default role unless given; never admin) |
| `POST /api/admin/users/:id/decline` | Delete a request |
| `PATCH /api/admin/users/:id` | `{ role?, disabled? }`. Not your own account; Parsec always keeps one active admin |
| `POST /api/admin/users/:id/sign-out` | End every session |
| `GET /api/admin/users/export` | Everyone with an account, as CSV (the export is itself logged) |
| `GET /api/admin/signin-help`, `DELETE …/signin-help/:id` | People who asked for help signing in: `{ requests: [{ id, userId, name, email, kind, askedAt }] }`; close one |
| `GET`/`PUT /api/admin/settings` | `{ signupMode: "approval" \| "closed", defaultRole }`; `turnstile` says whether the human check is set up |
| `GET /api/admin/roles` | Each role's permissions |
| `GET /api/admin/audit?…` | The audit log, newest first: `{ entries, more, keepDays, total, oldest }` (`total` and `oldest` with the first page only). Filters: `before`, `limit`, `q`, `user`, `group`, `action`, `project`, `printer`, `from`, `to` |
| `GET /api/admin/audit/filters` | The people, action groups and projects the filters offer |
| `GET /api/admin/audit/export?format=csv\|json&…` | The matching entries, streamed (the export is itself logged) |
| `PUT /api/admin/audit/settings` | `{ keepDays: 30…3650 \| null }` (null keeps everything) |

### Enterprise admin (PARSEC-P-34…P-36, 1.17.0)

Every route needs a permission from `src/shared/access.ts`; the table in `src/auth/routes.ts` says which. Built-in
roles (Admin, Maker, Member, Viewer) can't be changed; custom roles can.

| | |
|---|---|
| `GET`/`POST /api/admin/roles`, `PUT`/`DELETE …/roles/:id` | Roles and the permission groups: `{ name, blurb, permissions }`. A role in use can't be deleted |
| `GET`/`POST /api/admin/groups`, `PATCH`/`DELETE …/groups/:id`, `PUT`/`DELETE …/groups/:id/members/:userId` | Groups: `{ name, note, roleId }`. A group's role adds to its members' own |
| `GET /api/admin/directory` | Everyone, every project and printer, by name (what Groups and Who can pick from) |
| `GET /api/admin/access?user=\|printer=\|project=` | Who can do what, and why (role, group, owner, member, share) |
| `POST /api/admin/users/:id/reset-link`, `DELETE …/totp`, `POST …/unlock` | Password reset link, turn two-step off, end a lockout |
| `GET …/users/:id/holdings`, `POST …/hand-over`, `DELETE /api/admin/users/:id`, `GET …/users/:id/export` | Offboarding: what they own, give it to someone (`{ to }`), delete (`{ confirm: email, deleteOwned? }`), their data as a zip |
| `GET /api/admin/invites`, `DELETE …/invites/:id` | Open site invite links |
| `GET`/`PUT /api/admin/security` | `{ require2fa: "off"\|"admins"\|"everyone", graceDays, passwordMin, idleMinutes, sessionMaxDays, tokenMaxDays, lockoutAfter, lockoutMinutes }` (null: no limit). `GET` adds `without` (people with no two-step sign-in) and `endlessTokens` |
| `GET /api/admin/sessions`, `DELETE …/sessions/:id`, `POST …/sessions/end-all` | Everyone's sessions (`totp`: signed in with a code) |
| `GET /api/admin/tokens`, `DELETE …/tokens/:id`, `POST …/tokens/revoke-all` | Everyone's API tokens |
| `GET /api/admin/alerts`, `POST …/alerts/seen`, `PUT …/alerts/settings` | Admin alerts (new requests, failed sign-ins, lockouts, admin grants, printer tokens, new printers) and which you mute. `person` and `token` say who or which token one is about. Requests aren't listed for someone who can answer them |
| `GET /api/admin/health` | Checks (database, disk, backups, slicing, errors, imports, printers) with `ok`/`warn`/`bad` |
| `GET /api/admin/storage` | What's taking up room: `room` (projects, library, history, pictures, backups, database), `biggest` projects, and what printer data costs per printer per day |
| `PUT /api/admin/maintenance` | `{ on, message? }`. While on, writes from anyone but admins get `503`; the session carries `maintenance` |
| `GET`/`POST /api/admin/backups`, `PUT …/backups/settings` | Backup status and recent runs; ask for one now; `{ everyHours, keepDays }` |

For yourself: `GET /api/me/sessions`, `DELETE /api/me/sessions/:id`, `POST /api/me/sessions/end-others`,
`PATCH /api/me { displayName?, printFrom?: "studio"|"app" }` (`printFrom`: whether the main button on a plate hands you its 3MF or starts it), `GET`/`PUT /api/me/alerts` (where
your messages go and `quiet` hours, in minutes after midnight, or null), `PATCH /api/me/alerts/devices/:id { channels?, label? }` (what
one phone or browser hears about), `GET /api/me/export` (account.json and each project you own). Projects:
`GET /api/p/:slug/project/export` (a `.parsec.zip`), `POST /api/projects/import` (the zip as the body; it comes in as a
new private project of yours, planned on your printers), `DELETE /api/p/:slug/project { confirm: name }`, and
`PUT`/`DELETE /api/p/:slug/groups/:groupId { role }`. Printers: `PUT /api/printers/:id/groups/:groupId { access }`.
`GET /api/groups` lists groups to share with.

A project's owner makes a drop-off link with `POST share-links { name, days? }` (without `days` it works until it's turned
off), changes when it ends with `PATCH share-links/:id { days | null }`, turns it off with `DELETE` and back on with
`PATCH { on: true }`. An ended link still answers `GET /api/share/:token` (`ended: true`) but takes nothing new; a link that
has ended or been turned off answers `410`, an unknown one `404`.

Drop-off links ask for the human check once per visit: `POST /api/share/:token/human { human }` returns a `pass` (4 hours,
that link only) for the `X-Parsec-Human` header on `POST …/uploads` and `POST …/sends`.


## Sharing projects and printers (PARSEC-P-19)

Browser only (a token gets `403`). People are found by their exact email; nobody can browse who has an account.

| | |
|---|---|
| `POST /api/p/:slug/members` | Owner: `{ email, role: "owner" \| "edit" \| "view" }` adds someone with an active account, or changes their role. `404` when nobody has that email (make an invite link instead) |
| `GET /api/people?q=` | Quick picks: people you share a project or printer with. An admin's `q` searches every active account |
| `GET /api/printers/:id/shares` | Your printer's shares: `{ shares: [{ id, email, displayName, access, since, projects }] }` |
| `PUT /api/printers/:id/shares` | `{ email \| userId, access: "watch" \| "use" \| "control" \| null }`. `null` stops sharing. Answers `{ shares, replanned }` |

Levels: **Watch** sees live status and the camera; **Use** adds the printer to their own projects; **Control** adds pause,
stop, temperatures and sending plates. A site Viewer only ever watches. The access code, LAN settings and alerts stay the
owner's. `GET /api/printers` and `/api/printers/live` list shared printers too, with `access` and `owner`.

A guest's projects queue after all of the owner's on a shared printer (dispatch rule 10). Everyone who sees a printer sees
the same queue; a project you can't see shows as "Someone else's project" with no slug. The printer's owner can open a
guest's project that prints on it and start, send or mark its plates on their own printer, but change nothing else.
Stopping a share, or going down to Watch, pauses the printer on that person's projects that have printed on it, takes it
off the rest, and re-plans them.
