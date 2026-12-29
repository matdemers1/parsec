# Parsec — plan of record (planning cycle, 2026-11-09)

A tracker for 3D-printing the brick-built Millennium Falcon (UCS 75192) at 250% on two Bambu printers, to hang as a chandelier. Lives at **parsec.dormice.ai**, runs on Nebula, files served from the `tank` pool. Foreman project **PARSEC** holds the requirements, phases and tasks; this file holds the reasoning and the numbers.

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Scale 250%**, stored as a project setting so every number recomputes if it changes | ~95 kg instead of ~151 kg at 300%; only 3 part types need splitting instead of 14 |
| D2 | **0.4 mm nozzle**, Bambu **0.20mm Strength** (6 walls, 25% infill) for structural parts, **0.20mm Standard** for cosmetic ones; per-part tag with override | Strength everywhere is heavier than it needs to be |
| D3 | The unit you check off is **a print plate**; finishing one credits every piece on it, and progress rolls up to parts, colours and the build | 7,505 pieces is too many to tick one by one |
| D4 | **One colour per plate.** Both printers have an AMS, used only to hold the next spools | No purge waste |
| D5 | Queue is **build order, batched by colour**: follow the booklet's print-before page, grouping nearby same-colour parts into full plates | Lets assembly start early without constant spool swaps |
| D6 | Colours come from **Bambu PLA Basic only**; the mapper merges LEGO colours into the fewest Basic filaments, and the owner confirms the mapping | Owner only runs Bambu filament |
| D7 | **Public read-only progress page, login to change anything.** Login per GL-001 (email + password + TOTP, plus Sign in with D3 Auth) and a split sign-in page per GL-007. One owner account, no sign-up for now | Friends can watch; only the owner edits |
| D8 | **Plates ship as ready-to-print 3MF** (scaled, arranged, preset set). Slicing on the server is not in v1 | Owner opens it in Bambu Studio and prints |
| D9 | **No printer integration in v1**; manual check-off. LAN/MQTT goes on the roadmap | Keep v1 small |
| D10 | **Copyright line:** the booklet PDF, its page images and the booklet-derived thumbnails (`print_order_thumbs/`) are only shown behind the login. The public side uses our own renders of the STLs and owner-uploaded photos, with no LEGO or Lucasfilm logos | Personal use of a booklet the owner has is fine; republishing it is not |
| D11 | Stack matches Teacup Fleet: TypeScript, Hono API, React/Vite SPA, PostgreSQL 16 (GL-002), cloudflared tunnel, docker compose under `/DATA/parsec`; files on a new `tank/parsec` dataset | Known pattern on Nebula |
| D12 | Overnight deploy is allowed to use **sudo on Nebula for this project only** (zfs create, docker compose, cloudflared), and must log every sudo command it runs in `docs/DEPLOY-LOG.md` | Owner granted it 2026-11-09 |
| D13 | After the files are on Nebula and checksums match, **delete `~/Downloads/Brick+Millennium+Falcon+Set`**. Keep the iCloud copy in `~/Documents/…/06_Brick_Millennium_Falcon_Set` | Owner's choice |
| D14 | **250% is final** (confirmed 2026-11-09), legs off. About 2.1 × 1.4 m and an estimated 38–43 cm tall without landing gear. It will hang from the two-story entryway ceiling or go on the office wall | Owner's choice |
| D15 | **Pieces are welded with heavy PLA glue**, not held by clutch. The assembly tracker gets two states per step: *dry-fit* (placed and checked against the booklet) and *glued* (permanent). Gluing is the point of no return, so the tracker nudges a dry-fit check first | A hung or wall-mounted model can't rely on stud grip; glue also makes Standard viable on more parts, since strength comes from the bond |

## Source files

- Canonical folder (iCloud, files are mostly *dataless* until read): `~/Documents/…/06_Brick_Millennium_Falcon_Set/`. It holds 669 STLs (3 not in the inventory), 669 thumbnails, `Instruction Booklet.pdf` (348 MB, 495 pages), `Print Plates 1.3mf` (an early test layout, nothing printed yet), and `Print Order.md`.
- `Print Order.md` already has the build-order schedule (part, element ID, colour, total quantity, print-before page and steps, and a confidence flag), the colour groups (Appendix A), rows to verify (B), parts with no STL (C) and the split list (D, computed for 300% and a 350 mm bed, so out of date). **Import it; don't redo the image matching.**
- `~/Downloads/Brick+Millennium+Falcon+Set` is a duplicate of the STLs plus the booklet (667 MB). It is missing `302401.stl` and `4211063.stl`; the Documents copy has them.

## Numbers (from `data/slicing/`, sliced 2026-11-09 with the Bambu Studio 02.08 CLI, X1C 0.4 profile, PLA Basic 1.26 g/cm³)

Each part was sliced alone, once per scale. Weight and time are per piece × quantity, model printing time only (no heating, levelling or plate swaps).

| Scale | Size | Strength | Standard | Printer-days (Strength) | 2 printers, 24/7 | Part types that need splitting |
|---|---|--:|--:|--:|--:|--:|
| 300% | 2.5 × 1.7 × 0.6 m | 150.6 kg | 89.1 kg | 192 | ~96 d | 14 (103 pcs) |
| **250%** | **2.1 × 1.4 × 0.5 m** | **95.4 kg** | **61.6 kg** | **142** | **~71 d** | **3 (16 pcs)** |
| 200% | 1.7 × 1.1 × 0.4 m | 54.3 kg | — | 97 | ~49 d | 2 |

The Strength/Standard mix (D2) lands somewhere between those two columns. Expect 1.5–2× the calendar time once failures and idle beds are counted.

**250% split list** (no orientation fits the H2S at 340 × 320 × 340 mm):

- `6191556` Light Bluish Gray ×8: 8 × 7 × 400 mm
- `6190258` White ×6: 507 × 18 × 72 mm
- `6172809` Light Bluish Gray ×2: 80 × 68 × 553 mm

Another 20 part types (130 pieces) are too big for the X1C (256 mm) but fit on the H2S, so the planner must send them there.

**Strength preset by colour at 250%:** Light Bluish Gray 47.9 kg · Dark Bluish Gray 17.5 · Black 8.1 · White 5.9 · Tan 5.1 · Dark Tan 4.2 · Dark Red 1.7 · Reddish Brown 1.3 · Blue 1.1 · Red 1.0 · Yellow 0.6 · everything else under 0.3 kg each (9 colours).

**Safety note for the chandelier:** around 60–95 kg hanging from a ceiling is a structural job. It needs joist or structural anchoring, not an electrical box, and probably a hidden internal frame. That is outside this software, but the site should state the running weight.

## Tooling notes

- `tools/slicing/` reproduces the numbers: `flatten.py` resolves Bambu's `inherits` chain into the flat JSON the CLI needs, `parts.py` measures every STL, and `full.py` slices them all (about 4 min per scale on the Mac).
- The CLI flags that work: `--scale`, `--arrange 1`, `--clone-objects`, `--slice 0`, `--load-settings "machine;process"`, `--load-filaments`. On macOS, **`--export-3mf` fails** ("Unable to open the file …tmp"). Parsec should write its own 3MF (zip + 3D model XML + Bambu project config) and treat the CLI as an optional way to check it.
- There is no system "Strength" preset for the H2S, only for the X1C and others. Plates for the H2S copy the Strength values (wall_loops 6, sparse_infill_density 25%) over the H2S Standard preset.

## Phases and exit demos

Foreman stores only the phase names, so the exit demos live here.

- **PARSEC-P-0 Foundation.** At https://parsec.dormice.ai a logged-out visitor sees the parts catalogue (STL renders, no booklet images) and 0 / 7,505 printed. The owner signs in by password + TOTP and can open the booklet and download any STL from `tank/parsec`. `docs/DEPLOY-LOG.md` lists every sudo command run.
- **PARSEC-P-1 Plates and queues.** On a phone, the owner opens the X1C queue and downloads plate 1 as a 3MF. It opens in Bambu Studio with the right printer, scale, preset and filament and nothing to fix. Marking it done moves the totals, colour bars and ETA; marking a plate failed puts it back at the front. The 3 split parts sit on a 'needs split' list, not in any queue.
- **PARSEC-P-2 Filament and timeline.** Finishing a plate drops stock by its grams, and a warning fires when the queued plates need more than is on hand. Logged out, the timeline shows progress, ETA, weight and a photo post. Parsec appears as a resident on dormice.ai.
- **PARSEC-P-3 Assembly.** Signed in, the owner opens step 27, sees its booklet page, marks it built, and sees how far the printed pieces cover. Signed out, step images return 403.
- **PARSEC-P-4 Stretch.** Either a step shows a 3D view with its new parts highlighted, or the spike's write-up explains why not.

Overnight goal: finish P-0 and P-1 end to end (deployed and demoed), then carry on into P-2 and P-3 if time allows. P-4 only on the owner's go.

### v2: any multi-part print project (added 2026-11-10)

Parsec grows from the Falcon tracker into a tracker for any big multi-part print. The first outside user is a friend printing a tabletop trench-run board for an X-Wing miniatures game (tens to hundreds of pieces). v1 is Falcon-shaped: no `project_id`, and `Printer = "x1c" | "h2s"`. So P-5 is the refactor, and nothing after it starts until P-5 is done. REQ-019..029, T-5.1..T-9.2.

- **PARSEC-P-5 Projects, sharing and printers as data.** The owner's project switcher shows the Falcon, with totals unchanged (7,505 pieces, same kg), next to a second, empty project. A friend accepts an invite, signs in (GL-001), and sees only the projects shared with them; on a view-only project they can't edit. Adding an A1 printer profile puts it in that project's queues and fit check. The root of parsec.dormice.ai still opens on the Falcon's public page.
- **PARSEC-P-6 STL folder import.** The friend drags the trench-run folder into the browser. The upload survives a page reload, and quantities come from `_xN` suffixes or a CSV. The review screen shows every part auto-oriented, with grams and hours sliced on Nebula, and any part that fits no printer is flagged. Committing produces plates and queues. The Linux CLI matches the Mac's grams within 3% on 20 Falcon parts, or the spike says why not.
- **PARSEC-P-7 Steps board and stages.** The friend creates sections ("trench segment 3", "tower B"), drags parts between them and reorders them on a phone, and the queue follows. They define print → supports off → prime → paint → placed and bulk-advance 12 pieces. The Falcon shows printed → dry-fit → glued with its v1 numbers intact.
- **PARSEC-P-8 Plate editor.** Open a plate, drag a part to another plate, pin both plates, and re-plan. Pinned, printed and printing plates are untouched, and the change in plates, grams and hours is shown before applying. The 3MF opens in Bambu Studio with the edited layout. The outline-nesting benchmark on the trench run reports its plate count against the bounding-box packer.
- **PARSEC-P-9 Stretch: printer watching.** A print finishing on the X1C marks its plate done without a tap, and a failed print prompts "mark failed?". Read-only MQTT only; manual check-off still works.

#### P-5 notes (built 2026-11-10)

- The v1 build is project 1, slug `freighter`, kind `falcon` (its booklet, Print Order.md and LEGO colour mapping stay
  Falcon-only). A test pins its plan: totals, needs-split and every plate's layout hash at 250% and 300% match what the
  v1 code computed (`test/fixtures/v1-plan.json`). Migration 003 is tested against a v1-shaped database.
- Printers are rows owned by a user; `printers.code` keeps `x1c`/`h2s`, so plate names and 3MF filenames don't change.
  A printer prints one plate at a time across all projects (start refuses if it's busy elsewhere).
- Stock moves got `project_id` as REQ-019 says. Physically a spool serves every project, so T-6.5 ("pick from the user's
  stock") will likely move stock to the user; open question for then.
- Templates for all 15 printers re-exported from Bambu Studio 2.09.01.70 (it updated overnight); the X1C and H2S
  plates slice to 164.8 g and 168.8 g against 170 g planned, and an X1C plate re-targeted at the A1 and P1S slices to the
  same 164.8 g. Dual-nozzle printers fail headless with "No valid nozzle found" (the CLI wants a nozzle count): not
  verified in the GUI yet.
- Booklet, STL and Print Order.md downloads need edit access to the project (REQ-005's "owner-only" now reads "the
  project's editors").

#### P-7 notes (built 2026-11-10)

- Model (migration 006): `sections` → `build_steps` → `step_parts` (how many of a part's pieces a step uses; the rest
  are *unassigned* and planned last). Stages per project (`stages`, the first always `print`), with hand counts in
  `stage_progress` (cumulative: reaching Painted means Primed too) and whole-step `step_marks`. The v1 booklet's 1,379
  steps became one section's steps with their booklet number, page and position kept; their dry-fit and glued times
  became marks on its Dry-fit and Glued stages, and each Print Order part's pieces sit in the step it first appears.
- Planner (T-7.3): pieces now carry a rank. v1 parts rank by booklet page exactly as before (the v1 plan test is
  unchanged); generic parts by step order, with a part split across steps printed at each step and printed pieces
  counted against the earliest step. Look-ahead counts steps for generic projects; new ones default to 3 (the booklet's
  40 pages would let one plate pull pieces from every step of a small build). Plates remember the step they're for.
- Board (`/steps`, generic projects): sections and steps sort by drag (grips), parts drag between steps (long-press on
  touch), several at once with Select, or via a "Move to…" picker that needs no dragging. Moving a part with more than
  one piece asks how many. Each change re-plans queued plates; printing and done plates are kept. Pinning arrives with
  P-8. The v1 board is read-only: the booklet fixes its order.
- Stages (T-7.4): editable pipeline (with a painting preset), per part-in-step counts with +N / All, bulk advance from
  Select, whole-step marks (skipping a hand-counted stage asks first, as gluing an un-dry-fit step always did). Home
  shows progress by stage; the v1 build counts Dry-fit and Glued in steps, everything else in pieces.

#### P-8 notes (built 2026-11-10)

- Footprints (T-8.1): the mesh on its resting side, projected and rasterised in 0.05 mm cells, grown one cell, holes
  filled, outer loops traced and simplified (≤ 96 points). Centred on the oriented bounding box, which is where the 3MF
  puts the mesh, so the editor's drawing and the file agree. All 669 Falcon parts: 10 s once (cached), 19 points on
  average; their outlines fill 93% of their boxes. A first version used cells of 1/160 of the part's length: on long
  plates that rounded outward by 2–3 mm at 250%, and the editor flagged 123 of 392 planner plates as touching. At
  0.05 mm none are flagged. The plan's fit check still uses boxes (changing it would change the v1 plan);
  the editor and the nester use outlines.
- Editor (T-8.2): any angle (the 3MF writes quarter turns exactly as before, other angles as cos/sin). Hand layouts
  must keep pieces 1 mm apart and on the bed, clear of the purge zone; closer than the planner's gap is a warning.
  Checked against Bambu Studio 2.09: an edited plate (one pin turned 30°) slices with all 52 pins (148.16 g =
  52 × 2.85 g); the same file with that pin moved off the bed slices without exactly that pin (145.31 g), so Bambu
  uses the coordinates as written.
- Pins (T-8.3): plates.pinned (editing pins), parts.pinned (keeps any queued plate holding it). Re-plan keeps pinned
  plates in place and counts their hours; "Re-plan…" runs a dry run first.
- Nesting (T-8.4): raster nest, exact cell coverage grown by ⌈spacing/2 ÷ 0.5 mm⌉ cells, so pieces are provably at
  least the spacing apart; bottom-left placement over four quarter turns. Benchmark (same settings, `parsec nest-bench`):
  the Falcon 384 plates outlined vs 396 boxed (12 fewer, 3%), 23 s vs 1.7 s to plan; a trench-run-like set of L corners,
  round tower bases, ramps and walls (150 pieces) 6 plates vs 7, 88 ms vs 20 ms. The real trench-run files aren't
  here yet; the dev trench-run (three box parts) is 3 vs 3. Outline nesting stays opt-in: 23 s is too slow for every
  re-plan the Falcon's pages trigger, so the owner decides.

#### P-9 notes (built 2026-11-10)

- What's known without the printers (Bambu's own protocol notes and community clients): MQTT over TLS on 8883, user
  `bblp`, password = LAN access code; reports on `device/<serial>/report` with `print.gcode_state` (IDLE, PREPARE,
  RUNNING, PAUSE, FINISH, FAILED), `subtask_name` (the sent file's name), `mc_percent`, `mc_remaining_time`, layers and
  `print_error`, often as partial updates. Since the January 2025 authorization firmware, third-party MQTT needs LAN
  Only mode plus Developer Mode, which cuts the printer off from Bambu Cloud and Handy. That's the owner's call.
- Built: migration 011 (printer_lan with the sealed code and pinned certificate; printer_status), the watcher (merges
  partial reports, applies them in order per printer), Account settings, live status and the "did it fail?" question on
  Queues and Home. Starts and finishes go through the same plate actions (and undo) as a tap, with no user on the event.
  A finish for a plate Parsec never saw start is ignored (a re-plan can reuse its number). Failed or stopped: asked,
  never decided. Plate files for projects other than the Falcon now carry the project slug, so a job names one plate.
- Tested against a stand-in printer (aedes over TLS, self-signed, checking `bblp` and the code), in CI and in the
  browser: start, partial progress, finish, failure question, read-only (only `pushall` requests), wrong code, changed
  certificate. Not yet tried against the real X1C and H2S: T-9.1 waits for the owner to turn on LAN Only + Developer
  Mode and enter the codes. Unknowns to check then: whether Nebula's Docker network reaches the printers, and the exact
  `subtask_name` Bambu Studio sends for a plate opened from Parsec's 3MF.

#### P-10 notes (started 2026-11-10)

- **Exit demo:** the owner opens VAULT → Drawers → S3 and sees thumbnails, sizes and fits. They download S3 Module 2F
  and a zip of the S3 2F drawer kit; signed out, every library URL is refused. They pick "S3 drawer, 2F, grid roof" ×3
  and "L5 sustainer, sealed" ×1. The VAULT project gets a section per container with the right counts in the
  designer's colours, supports where named, L parts on the H2S only, plates sliced on Nebula, and a hardware list.
- **Decisions (2026-11-10):** the owner and invited project members may see and download (license permitting); kits
  for every size; the designer's colours (light grey 10104 bodies, dark grey boxes and handles, orange springs,
  latches and stoppers); TPU tyres and wheels skipped.
- **Library (T-10.1, T-10.2), live:** VAULT is at /tank/parsec/library/vault-ussa (747 files; ZFS stores the 23 GB in
  9.2 GB). It's indexed by the vault-ussa name profile: 160 modules, matching the manual's "160 module variants". The
  index took 85 s and the 733 thumbnails 117 s, run in the `tools` container (3 GB). The app's 768 MB was OOM-killed
  reading the biggest meshes (340 MB, 4M triangles).
- **Kit printing (T-10.3), live:** parts are read from the library and never copied; they're kept as modelled
  (fixed_down) and carry per-object supports in the 3MF (enable_support: the S1F front slices at 25.3 g, or 30.6 g
  with supports). Big parts go through readStlIndexed (4.1M triangles: 127 MB, 0.7 s) and write3mfFile (a 34 MB 3MF,
  under 260 MB of memory). Bambu Studio 2.09 slices the streamed plates: the L5 sustainer plate came to 564.5 g,
  12 h 26 m. Bambu needs about 4.4 GB for the biggest module, so the slicer got 3 GB and one job at a time; parts over
  2M triangles (37 files, all big modules and boxes) are estimated from volume, with default rates measured on VAULT
  slices until the project has its own. A 1.99M-triangle part sliced on Nebula in 18 s.
- **3D preview (T-10.4), live:** the indexer writes a light copy of each mesh (a "PRV1" binary: positions quantised
  to 16 bits, 32-bit triangles) beside its thumbnail. Quadric vertex clustering keeps box edges sharp where plain
  averaging rounded them. Budget 60k triangles: the 7.2M-triangle XL5² module comes to 56k (779 KB) in 2.7 s, within
  a 1 GB heap. Served behind the same access as the files (private cache). The viewer is plain WebGL with a 10 mm
  grid; it widens its view on tall phone screens so a part still fits side to side. On Nebula all 733 previews took
  589 s in the `tools` container (422 MB in all; the largest is 1 MB, 69k triangles).
- **Kit groups (T-10.6), 2026-11-10:** the owner wants one big storage project for the print office with many presets,
  printing one preset, then the next. kit_prints became groups (migration 015: status waiting|printing, started_at).
  attachNeeds leaves waiting groups' pieces out and gives each started group a batch number in start order; the
  planner sorts by batch and never puts two batches on one plate. The kit page can make the project too.
- **Gridfinity (P-11), 2026-11-10:** the owner asked for Gridfinity bins as another library and picked generating
  them (over collecting pre-made models), with all four: drawer fills, a standard catalog, any size on demand and
  baseplates. gridfinity-rebuilt-openscad is MIT (Kenneth Hodson); Gridfinity itself is MIT (Zack Freedman). The
  OpenSCAD dev build's Manifold backend renders a bin in 0.1–0.4 s. VAULT drawer grids: S 3 cells across, M 5, L 6
  (38 mm spare), depth = cells front to back; boxes 37.5 / 85.5 / 181.5 mm take 4 / 11 / 24-unit bins with the lip.
- **Grid planner (T-11.5), 2026-11-10:** the owner wants Gridfinity planning outside VAULT drawers too: pick a
  baseplate W × D, one height for every bin, and draw/drag bins onto it. The Kits tab became "VAULT kits" and a
  "Grid planner" tab sits beside it. A plan is saved as a kit (recipe `gridfinity-plan`) with the plan as its options;
  PUT only replaces options when sent, so editing the file list keeps the plan. Pointer handlers read the drag and the
  plan from refs: fast drags outran renders and left moves half-done.
- **Sidebar, 2026-11-10:** the top bar ran out of room (8 project pages, the switcher, Library, Account, Sign out;
  project names cut short). Layout.tsx now follows the shared AppShell rules (D-021) in Parsec's own look: a 240 px
  sidebar at 1024 px and wider, narrowing to a 64 px strip of icons (kept in localStorage), and a drawer behind a menu
  button below that. Project switcher on top, the project's pages, then Workshop (Library, All projects), then you.
- **API and MCP (P-12), 2026-11-10:** the owner wants to hand Claude a MakerWorld link and have it queued. No official
  MakerWorld API was found and downloads need the owner signed in, so Parsec never fetches from MakerWorld: the owner
  downloads, Claude uploads with a token. Tokens (migration 016) are SHA-256 hashed like sessions, scoped read/write,
  and a guard keeps every token off sign-in, tokens, invites, members and LAN codes. The MCP endpoint is hand-rolled
  JSON-RPC (stateless, no SSE) whose tools call the app's own routes with the caller's credentials, so access rules
  live in one place. `imports.source` keeps credit; `parts.import_id` is cleared on commit, so sources are per import.
- **Materials (P-13, T-13.1), 2026-11-11:** the owner's printer console (119 parts beside the H2S and X1C, hot purge in
  its chutes) needs PETG HF, so a project now has a material: PLA Basic (default; every existing project, the Falcon
  for good) or PETG HF (migration 017: projects.material, filaments.material, slice_jobs.material). Colours are
  Bambu Studio 2.09's PETG HF list (14, codes 33xxx; no Light Gray or Silver). `tools/profiles/flatten.py` also
  flattens each printer's stock `Bambu PETG HF @BBL …` profile and `make-templates.sh` exports
  `project-<printer>-<preset>-petg-hf.json` for all 15 printers (dual-nozzle ones included); PLA files are
  byte-identical. Bambu's profile has PETG HF at 1.28 g/cm³ (not 1.27) and a 0.95 flow ratio against PLA's 0.98, so a
  part comes out ~1.5% *lighter* in PETG HF: a 73 cm³ console strut, Standard, sliced 34.68 g PETG HF vs 35.21 g PLA
  on the Mac and 34.68 / 35.22 g on Nebula, on both H2S and X1C. Volume-only estimates scale by density. Switching a
  project's material takes each part to the same colour by name, else the nearest (PLA Light Gray → PETG HF Gray),
  drops its slices and re-plans; jobs sliced for the old material are thrown away. A manifest names colours of the
  project's material; the other material's codes or names are translated with a warning. Kit colour roles stay PLA
  Basic and are translated the same way when a kit prints into a PETG HF project.
- **For T-10.3:** nothing in the live app may read a whole VAULT mesh. Part renders, outlines and estimates have to come
  from the index (thumbnails exist already; outlines should be computed there too). Slicing a 4M-triangle part in the
  2 GB slicer container is untested.

### P-14: the filament shelf (planned 2026-11-12)

The owner runs several projects at once off one shelf of spools and wants Parsec to keep it, ideally by scanning.
Today stock is per project (REQ-019, P-2): a count, plus spools added, minus done plates' grams, per filament code. Three
projects drawing from one shelf means three counts of the same spools, and none of them right. The open question kept
since P-5 and T-6.5 ("the user's stock") is answered: stock moves to the user.

**Exit demo.** On a phone, the owner scans the barcode on a new box of PETG HF Black: the first time Parsec asks what it
is (filament, net grams), every later box of it is one scan. A QR label for the spool comes off the label printer and
goes on the spool. Scanning that QR opens the spool: load it on the X1C. A plate finishing on the X1C takes its grams
off that spool. The Falcon and the console project both show need against the same shelf, and the shortfall warning
counts every project's queue, not just its own.

**Model.**
- `spools` (owner): filament code, net grams, a weigh-in (grams + when, optional tare), status sealed | open | loaded |
  empty, where it is (shelf, or a printer and slot), the box barcode it came from, the AMS `tray_uuid` once seen, a
  short id for its QR (`/s/<id>`). Remaining = last weigh-in (or net) − done plates' grams charged to it since.
- `barcodes` (owner): raw barcode text → filament code + net grams, learned on first scan. Nothing assumes what
  Bambu's box barcode holds: no public source says (a forum post expects an EAN; refill labels may not even name the
  colour), so Parsec stores the raw text and asks once.
- A done plate is charged to the spool loaded on its printer for that filament; with none loaded, to the open spool of
  that code with the least left, else unassigned grams against the code. Undo puts them back, as now (derived, never
  decremented).
- A project's Stock page reads its owner's shelf. Members see on hand and need; only the shelf's owner changes it.
- Migration: existing `stock_moves` become one starting count per filament. Projects may have counted the same spools,
  so summing would double them: the owner confirms a starting count per filament, prefilled with the largest
  per-project figure.

**Scanning.** iPhone Safari has no `BarcodeDetector`, so the scanner bundles a WASM decoder (ZXing, no CDN) and uses
the native API where present. The same field takes typed input, so a USB or Bluetooth scanner (keyboard wedge) works
too. Camera needs HTTPS, which the site has. Phones can't read the spool's RFID tag: Bambu tags are MIFARE Classic,
which iPhones and Web NFC don't read.

**AMS (after T-9.1).** The LAN report carries each AMS slot's `tray_info_idx` (filament profile), colour, `remain` %
and, for a tagged Bambu spool, a non-zero `tray_uuid` and `tray_weight`; empty or generic slots report zeros and
`remain` −1. Parsec can match `tray_uuid` to a spool (or create one), mark it loaded in that slot, and take `remain`
as a weigh-in. Read-only, like the rest of the watcher.

**Tasks.** T-14.1 shared shelf (spools, weigh-ins, Workshop → Filament page, projects read it, migration); T-14.2 scan
to add (camera + wedge, learned barcodes); T-14.3 spool QR labels (print, scan to open, load/weigh/empty); T-14.4 usage
per spool (charge done plates to the loaded spool, low-spool warnings across projects, MCP `filament_shelf` and
`add_spool`); T-14.5 AMS sync (blocked on T-9.1).

**T-14.1 built (2026-11-12).** Migration 019: `spools`, `spool_charges` (plate, spool or none, grams) and
`users.shelf_started_at`. A spool's left is its last weigh-in minus charges since. Marking a plate done charges it
(open spools least-left first, then sealed oldest first, which opens them; any rest to no spool); undo deletes the
charges. Nothing is charged until the shelf is set up, and the starting count already has every earlier plate taken
off, so no history is replayed. The shelf owner of a project is its first owner. `POST /stock` answers 410.
Spools aren't loaded on printers yet (T-14.4), so a plate can't yet say which spool it really came from.

**T-14.2 built (2026-11-12).** Migration 020: `barcodes` (owner, text, format, filament, grams) and `spools.barcode`.
The Filament shelf page has "Scan a box": the camera (a frame every 250 ms), a photo (`capture="environment"`), or the
text field, which a USB/Bluetooth keyboard-wedge scanner types into and ends with Enter. Detection uses the browser's
`BarcodeDetector` where it has one (Chrome; macOS Chrome too) and otherwise zxing-wasm 3.1.6 (MIT), lazy-loaded: a 37 kB
chunk plus its 947 kB WASM, served from Parsec's own assets (its default `locateFile` points at jsDelivr; overridden).
Every scan shows its raw text and symbology. Checked in the dev app with a generated EAN-13 through both detectors;
the camera itself only works on a real device (the Browser pane blocks it).

**First real scan (2026-11-12, the owner's iPad).** The box label is a plain retail **UPC-A, 850076167394**, printed
above `SKU: A00-D00-1.75-1000-SPLFREE-US2` (1.75 mm, 1000 g, refill with no spool). So the barcode is a per-product
retail code, which is what learn-once needs; ZXing reads it as EAN-13 0850076167394, the same key after normalising.
The scan itself failed on the live site: Parsec's own CSP (`secureHeaders` in `src/server.ts`; the Vite dev server
never sends it) had `script-src 'self'`, which blocks compiling WebAssembly on Safari. It now adds `'wasm-unsafe-eval'`
(WASM only, JS eval still off; tested), and a reader that throws three frames running says so instead of scanning
forever. Checked with the built app under that header and the native detector switched off.

**Open for the owner.** Which label printer and
tape width the QR labels are for. Whether filament not bought from Bambu (no barcode mapping, no RFID) needs anything
beyond "add a spool by hand".

### Reprints and the axle fit (2026-11-13)

- The Falcon's Technic axles on X1C #0004 (2 × axle 4, 3 × axle 6) printed at full size; the pins' 95%-across fit had
  left axles out. The owner asked for them scaled like the pins: migration 022 gives all eight plain axles (2, 3, 4, 5,
  6, 7 and 12 long) the same fit, length kept. Axles with stop and hybrids still have none.
- **Reprint** (migration 021): on a started plate's page, *Reprint…* per part marks some pieces unusable. They stay on
  the plate (it's still what was printed and what the shelf was charged for) and count as not printed, so the re-plan
  queues that many again with the part's current fit. Also `POST plates/:id/reprint`, the `reprint_pieces` MCP tool and
  `parsec reprint <printer> <seq> <elem> <count>`. The five axles were marked this way and sit on X1C #0009.
- **Hole allowance** (migration 023, `parts.hole_mm`): the pins with an axle hole (4211865 with stop bush, 4140801,
  4140806) are shrunk 95% across for their pin end, and their axle hole is modelled at exactly the axle's size, so the
  95% axles would have no clearance in them. The fix grows only the holes: Parsec writes the allowance into each 3MF
  as Bambu's per-object `xy_hole_compensation`, mm per side at print size. Sliced with Bambu Studio on the Mac, +0.3
  widens the hole's wall path by 0.6 mm and leaves the outside alone; it acts on closed holes, not the slotted middle
  of the bush, where the hole is split between the two halves. Those three are at +0.3 until the owner's fit test
  (`~/Personal Projects/falcon-pin-fit-test/axle-hole-fit-test.3mf`: +0, 0.2, 0.3, 0.4 and two 95% axle 3s) says
  otherwise. Set per part under Parts → Fit… → Holes, or `PATCH parts/:elem {holeMm}`; it changes only the 3MFs.
- **Axle holes cut wider** (migration 024, `axlehole.ts`): the first fit test showed the compensation stopping a third
  of the way up 4211865's axle end, where a slot opens the hole to the outside, and the hole going back to its modelled
  size: a ridge the axle can't pass. Now, for a part with a hole allowance, Parsec looks for Technic axle holes in the
  mesh (a plus-shaped loop with air in the middle, along x, y or z), follows each as far as it stays a hole, slot and
  all (a cross that is a hole for under a quarter of its width is a pocket, not an axle hole, and is skipped), grows
  the cross by the allowance and adds it to the object as a Bambu negative part (out through an open face).
  Bambu cuts it from every layer alike, and the pin end's round bore is left alone. A part with no axle hole (or a
  library part) still gets `xy_hole_compensation`. Bambu matches a part's settings to its component by object id, so
  each `<part id>` is now the component's `objectid` (with id 2 the cutter printed as solid plastic). Sliced on the
  Mac: the hole's inner corners sit 0.07 mm further out per 0.05 mm of allowance at every layer from the bottom face to
  the bore. The owner found +0.2 good, so the three are at +0.2; the second test
  (`axle-hole-fit-test-2.3mf`: +0.10, 0.15, 0.20 and two axles, 1 h 15 m, 25 g) checks a snugger fit.
- **Leftover pieces removable** (2026-11-13): the owner deleted a wrong kit group's steps (1-high Gridfinity bins in
  Office Print), then the group; the steps' pieces had gone to Unassigned, so removing the group subtracted nothing and
  the bins stayed queued with no way to take them out. Removing a group now takes out what its kit put in, from its
  steps or Unassigned, never below what other steps use; and tapping an Unassigned part on the Steps board removes
  those pieces (`DELETE /board/unassigned/:elem`; not ones printing or printed). Either way, a part left with no
  pieces and on no plate leaves the project after the re-plan. Office Print's leftovers (L1610, L1611) were cleared
  by hand first.
- **Failed slices stay failed** (migration 025, 2026-11-13): a failed slice was queued again by the next re-plan, and
  every drained slice queue re-plans, so the Printer Console's two step skins failed, re-planned the whole project and
  re-queued every few seconds from 2026-11-11 (about 150,000 failed jobs; its queued plates were rebuilt each time).
  `ensureSlices` now counts a failed job as there; `forgetSlices` (a new orientation, fit, brim or holes) clears it so
  the part slices afresh, and Settings' retry still works. The cause of the failure: `largestFaceDown` counted every
  face pointing a way, inside or out, so a skin with a lip tied its two sides and was laid on the lip, where Bambu
  found a floating cantilever. It counts the part's outside faces only now. Migration 025 lays the two skins on their
  flat faces (sliced on the Mac: about 145 g and 3 h 40 m each on the H2S) and clears the answered failed jobs.

- **Gridfinity add-ons (T-11.6, migration 026), 2026-11-13:** the owner wants other people's Gridfinity trays (a
  MakerWorld tray for Bambu's finishing kit, 5×4) in the library and the planner. No AI: a slice 0.3 mm above the base
  cuts one rounded square per cell (35.6 mm on the standard foot), so the feet give the cells it covers; with no feet,
  a size within 1.5 mm of whole cells (less 0.5 mm) still counts. Feet only on top means it was modelled upside down,
  and it's turned over. A 3MF's object is taken as it sits on the plate (the build item's rotation), named by the
  3MF's Title, with its Designer and License kept as `library_files.source`. The footprint is the folder
  (`Custom/5x4/`), like a generated file's name, so an index from scratch keeps it. Only the library's owner uploads;
  in the planner add-ons keep their own height (a check says how it compares with the bins). The finishing-kit tray's
  48 MB of model XML reads in 0.6 s within a 200 MB heap; uploads with over 200 MB of model are refused.

- **P-20 Stats and printer history (migration 042), 2026-12-11:** the owner asked for every data point the printers
  give, kept, and checked against Parsec's own records. Printers keep their own history only on a storage card: R2D2
  (X1C) has one with print files from February 2026 and timelapses back to November 2024; Gonk (H2S) has none, so its
  history starts when Parsec began watching (2026-12-05).
  - **What's kept.** Every MQTT message is written raw to `printer-history/<id>/raw/<day>.ndjson`, gzipped after the
    day ends. Access codes, camera keys and link signatures are taken out first (`src/domain/rawScrub.ts`, 1.27.2). Readings go to `printer_samples` (every 10 s while printing, every minute otherwise) and changes to
    `printer_log`: state, stage, HMS errors, trays, spools, speed, lights, door, firmware, hour counter, care
    counters. `printer_jobs` also gets the task id, file, layers and progress, and a summary once a job ends (warm-up,
    pauses, swaps, temperatures, Wi-Fi, AMS).
  - **The card.** `syncCard` lists the card every 20 minutes over FTPS, using MDTM for exact times. It copies print
    files, timelapses and their thumbnails, up to 250 MB a run. Camera recordings are listed but not copied. Files
    deleted from the card keep their copies.
  - **Rebuilding old jobs.** Old jobs are rebuilt from the copies (`reconcileJobs`): a timelapse's name is the start
    time on the printer's clock (UTC+8 here, worked out from the recordings), and the file's write time is the end.
    A print file written before watching began counts as at least one print. Watched jobs pick up their file's slicer
    estimate, weight, filaments and cost.
  - **The page.** `/stats` adds headline numbers, printer cards (with the printers' own lifetime hour counter, which
    the printers do report as `print_time`), a calendar and weekly or monthly hours, and estimates against what
    happened. It also covers start and finish hours, how long the bed waits, filament by colour beside the spools
    Parsec charged, how prints ended, HMS errors, readings over time, records, the checks against Parsec's plates,
    and every print with a detail drawer.
  - **CLI:** `history sync <id> [MB]`, `history rebuild [id]`, `history summarize [jobId]`.
  - **Not done:** Bambu Cloud task history (Gonk before 5 Dec) would need the owner's own cloud token.

### P-21: Bambu Cloud connections, a cloud trial week, and a second printer owner (planned 2026-12-13)

**Why.** Two things. R2D2 (X1C) has been flaky since it went LAN Only on 2026-12-06. Every failure traced so far was the
SD card, and the 2026-12-13 format fixed the FTP server, but the owner wants to run both printers through Bambu Cloud for
about a week and compare. And a friend with two A1s wants to use Parsec. His printers are on his own network, which
nebula can't reach, so for him "sign in with Bambu" is the only connection that needs nothing set up at his house.

**Exit demo.** The friend signs up, gets approved as a Maker, signs in to his Bambu account inside Parsec (email,
password, the code Bambu emails him), and both A1s appear with live status. He starts a Parsec plate from Bambu Handy,
and Parsec marks it printing and then done and charges his filament. R2D2 and Gonk run on the cloud connection for a
week. Admin → Diagnostics then shows each printer's connections, drops and errors for the cloud week next to the LAN
week before it, plus every problem the friend reported, with the server events behind each one. Switching a printer
back to LAN is one setting in Parsec plus the printer's own LAN Only and Developer Mode switches.

#### What the cloud gives and what it takes away

Bambu's authorization firmware (2025 onwards) refuses unsigned print starts and controls (motion, temperatures, fans,
AMS) over both cloud and LAN. Developer Mode, which only exists inside LAN Only, is the one way round it. So a printer
on the cloud connection is **watch-only** in Parsec:

| Feature | LAN + Developer Mode (today) | Cloud |
|---|---|---|
| Live status, AMS, HMS errors, alerts, stats, history | yes | yes: the same report JSON over Bambu's broker |
| Controls (pause, stop, temperatures, light…) | yes | no (unsigned commands refused; `refusal()` already explains it) |
| Send a plate from Parsec | yes (FTPS + `project_file`) | no: download the plate and print it from Bambu Studio or Handy |
| Camera | yes (RTSP :322 via go2rtc) | no: cloud video is Bambu's own P2P service. LAN RTSP is unknown, see T-21.1 |
| Card sync, timelapses | yes (FTPS :990) | unknown, see T-21.1 |
| Print history from Bambu | no | yes: `user-service/my/tasks`, which also fills Gonk's gap before 2026-12-05 and covers the friend's A1s |

Bambu Connect's `bambu-connect://import-file?path=…&name=…&version=1.0.0` link needs an absolute path on the user's
own computer, so a web page can't hand it a plate. The cloud send path is "download the 3MF, open it in Studio or
Handy, send". The watcher already matches jobs by file name (`parsec-<slug>-<CODE>-NNNN`), so that should be enough
for Parsec to track the job. T-21.1 checks it.

The cloud API is unofficial and reverse-engineered (OpenBambuAPI, ha-bambulab, the openHAB binding). Bambu has broken
third-party clients before, and ha-bambulab needed 2.4.0 to reconnect. So every Bambu-specific call lives in one
module, backed by recorded fixtures, so that a change on Bambu's side is fixed in one place.

#### Tasks

- **T-21.1 Spike: what still works in cloud mode (day 1 of the trial, on R2D2 and Gonk).** Write the answers here.
  - Does LAN MQTT on 8883 with the access code still give reports? (Sources disagree, especially for the H2 series.)
  - Which commands are refused, and with what error?
  - Do FTPS :990 and RTSP :322 still answer? (The X1C has a "LAN mode liveview" setting.)
  - When a Parsec 3MF is printed from Studio and from Handy, is `subtask_name` still `parsec-…-NNNN`?
  - Does the cloud report carry everything `parseTelemetry` reads (AMS `tray_uuid`/`remain`, `print_time`, storage)?
  - How long does the access token last, and does refreshing it work?

  If LAN reads still work, the owner's printers can keep the LAN watcher for status and use the cloud only for history.
  The trial would then test the printers' cloud mode rather than Parsec's cloud connection.
  Tooling: `parsec probe lan <printerId>` and `parsec probe cloud <printerId>` (run in the container) log what each
  path answers.

- **T-21.2 Logging and diagnostics (first: it also records a LAN baseline before anything switches).**
  - Structured JSON logs (pino) replace `console.*`, with levels and the existing `[watch]`/`[camera]`/`[card]` tags
    as `component`. Redaction paths cover `password`, `code`, `accessToken`, `refreshToken`, `access_code`,
    `authorization` and `cookie`, and a test asserts that a sign-in with a known password never prints it.
  - Request ids: middleware sets `X-Request-Id` and logs method, route, user, status and ms. Error toasts show
    "Problem ID ab12cd" so the friend can quote it.
  - `diag_events` table (migration 043): `at`, `level`, `kind`, `user_id`, `printer_id`, `bambu_account_id`,
    `request_id`, `detail` jsonb. It is kept 30 days (nightly prune), indexed by user, printer and kind. Kinds include
    `conn.up`/`conn.down`/`conn.error` (with reason and transport), `bambu.signin.*`, `bambu.token.*`, `send.*`,
    `command.refused`, `client.error`, `api.5xx`. Today only the latest `printer_status.error` survives. With this,
    "flaky" becomes a number: drops per day, minutes connected, time since the last report.
  - LAN baseline: back-fill `conn.*` from `printer_log` `disconnected` rows and the raw ndjson gaps for the 7 days
    before the switch.
  - Client errors: a React error boundary plus `window.onerror`/`unhandledrejection` → `POST /api/diag/client`. It is
    throttled per user, capped at 8 KB, and carries route, build, user agent and the last failed request ids.
  - **Report a problem** (header menu, every signed-in user): a note plus, attached automatically, that user's last 50
    diag events and client errors and the page they were on. It is saved as a `problem_reports` row, and the owner
    gets a Bark and Web Push alert.
  - Admin → **Diagnostics** tab: an event stream filtered by user, printer, kind and level; problem reports
    (open/closed, with their events); and a connection-health table per printer (transport, uptime % over 24 h and
    7 days, drops, last report).
  - Optional and needing the owner's OK (homelab change): ship the container's JSON logs to Loki on nebula (:3101).
    The in-app tables are the primary record either way.

  **T-21.2 built (2026-12-13, branch `cloud`, not deployed).** `src/obs/` holds the pino logger (`createLog`, `logger(component)`,
  `bridgeConsole()` turning the old `[tag]` console lines into JSON), `redact.ts` (secret keys, URL credentials, bearer tokens,
  JWTs, `pst_` tokens), `context.ts` (AsyncLocalStorage request id + user) and `http.ts` (`requestContext`, `requestUser`,
  `serverError`). Migration 043 adds `diag_events` and `problem_reports`; `src/domain/diag.ts` writes events, throttles
  repeats, prunes after 30 days and works out uptime from `printer_log`. The watcher records conn.up/down/error (errors
  at most once per printer per 10 min), sends record send.failed, commands record command.refused/failed. The web app adds
  Problem IDs to 5xx/offline errors, catches page crashes and browser errors, has Report a problem in the sidebar and an
  Admin → Diagnostics tab (summary, connections with "up, quiet" after 15 min without a report, reports, events).
  `LOG_LEVEL=debug` adds successful reads to the access log; `LOG_FORMAT=text` prints readable lines in a dev terminal.

- **T-21.3 Bambu account sign-in (migration 044).**
  - `bambu_accounts`: `user_id`, `region` (global|cn), `bambu_uid` (`u_…`, from the token), a masked email for
    display, sealed `access_token` and `refresh_token` (`encryptSecret`), `expires_at`, `status`
    (linked | needs_signin | error), `last_error`, `last_refresh_at`. One per user for now.
  - `src/bambu/cloud.ts` holds login, the emailed code, app-based 2FA (`tfaKey`), refresh, `iot-service/api/user/bind`
    and `user-service/my/tasks`, with hosts per region (api.bambulab.com / .cn).
  - Flow: `POST /api/bambu/signin {email, password, region}` returns a token, `needs_code` (Parsec asks Bambu to email
    it) or `needs_2fa`. Then `POST /api/bambu/signin/code {code}` finishes it. The password is held for that one
    request only: never stored, never logged. Attempts are rate-limited per user and IP.
  - ~~A refresh job runs hourly and refreshes when under 7 days are left.~~ Bambu's refresh endpoint answers 401 now
    (OpenBambuAPI; ha-bambulab doesn't refresh either), so instead a check job asks Bambu every 6 hours whether the
    token still works. A refusal sets `needs_signin` and alerts the account's user; a week before the ~90-day expiry
    it alerts them once to sign in again.
  - Unlinking deletes the tokens. The printers stay, with their history, with connection `none`.
  - Audit (`audit()`): `bambu.linked`, `bambu.unlinked`, `bambu.signin_failed`, `bambu.refresh_failed`. Also start
    auditing what isn't today: printer add/remove and LAN settings saved/removed.
  - Like LAN codes: API tokens can't reach `/api/bambu/*` (`TOKEN_OFF_LIMITS`), and no route ever returns a token.
  - If Bambu blocks scripted sign-in (Cloudflare and the like have hit other clients), the fallback is an owner-only
    "paste a token" form. It is built only if needed.

  **T-21.3 built and deployed (2026-12-13).** Migration 044 `bambu_accounts` (+ the `diag_events`
  foreign key). `src/bambu/cloud.ts` is the only Bambu client: password sign-in, emailed code (`sendemail/code`,
  `type: codeLogin`), authenticator code on bambulab.com (`/api/csrf` cookie, then `/api/sign-in/tfa`; token in the
  `token` cookie), uid from `design-user-service/my/preference` (JWT `username` as fallback), `iot-service/api/user/bind`
  devices and `user-service/my/tasks`. Parsec identifies itself as `parsec-print-planner` rather than posing as another
  client. `src/domain/bambuAccounts.ts` holds the step between password and code (15 min, in memory), saves sealed
  tokens, unlinks, and runs the 6-hourly check. Routes `/api/bambu` (`GET`, `POST signin`, `signin/code`,
  `signin/resend`, `signin/cancel`, `check`, `GET devices`, `DELETE`) need `printers.manage`, refuse API tokens, and
  use the sign-in throttle (keys prefixed `bambu:`); Bambu's firewall and rate limits don't count against the person.
  Admins unlink with `DELETE /api/admin/users/:id/bambu`. Printer add/remove and LAN saves/removals are now audited.
  Settings → Bambu account signs in, takes the code, falls back from the authenticator step to an emailed code, and
  lists the account's printers (not yet addable: T-21.4). Tested against a stand-in Bambu (test/bambu.test.ts); not
  yet tried against the real Bambu, which needs the owner's own sign-in.

- **T-21.4 Connections: one pipeline, two transports.**
  - Migration 046 (045 went to T-18.6 password resets): `printers.connection` is `none | lan | cloud`. `printer_cloud` holds `printer_id`, `bambu_account_id`, `serial`
    (dev_id), Bambu's device name and model, and `online`. `printer_lan` is untouched, so both configs are kept and a
    switch is instant.
  - `watcher.ts` is split into transports feeding the same `onReport(printerId, msg)`, which runs raw archive →
    `mergeReport` → `parseTelemetry` → `applyReport` → `record` (all unchanged):
    - The LAN transport is today's code.
    - The cloud transport opens one MQTT connection per Bambu account: `us.mqtt.bambulab.com:8883` (cn for China),
      user `u_<uid>`, password = the access token, normal CA checks (no TOFU). It subscribes to
      `device/<serial>/report` for each printer on that account, sends `pushall` once on connect, and reconnects after
      a token refresh.
  - Reconnects back off exponentially with jitter (15 s → 5 min) for both transports. Today's fixed 15 s retry would
    hammer Bambu's broker and risk getting the account flagged.
  - `printerConnection(id)` returns `{kind, can: {telemetry, commands, send, camera, card}}` and replaces the nine
    `printer_lan.enabled` checks (`printerLive`, `api.ts` 274/1368, `workspace`, `stats`, `camera`, `printerFiles`,
    `printerArchive`).
  - The commands, send, camera and card-sync routes refuse with the reason when `can` says no. That covers LAN without
    Developer Mode too (`commandsSigned`). `lanError`'s hard-coded LAN advice becomes connection-aware.
  - Cloud task history is polled every 10 minutes into `printer_jobs`, which back-fills jobs and cover images.
    `history rebuild` learns from it.
  - Adding printers: after sign-in, the device list shows the account's printers (model mapped to
    `seed/printer-library.json`: A1, A1 mini, P1S, X1C, H2S…). For each one the user can **attach** it to an existing
    Parsec printer with the same serial (R2D2 and Gonk keep their history) or **add** it as new. The bind response
    includes each printer's LAN access code: Parsec never stores it.
  - Tests: an aedes stand-in for the cloud broker (username/password auth, several serials on one connection), and
    recorded HTTP fixtures for sign-in (token, emailed code, 2FA, wrong password, expired refresh).

  **T-21.4 built (2026-12-13), deployed 2026-12-13 with T-21.3 and T-21.5.** Migration 046: `printers.connection`
  (none/lan/cloud, back-filled to `lan` where LAN watching was on), `printer_cloud`, `printer_jobs.source` gains
  `cloud` plus a `cloud` jsonb, `bambu_accounts.tasks_synced_at`. `printer_lan.enabled` is kept equal to
  `connection = 'lan'`, so the LAN-only features (camera, files, card sync, controls, sends) kept their checks
  unchanged instead of all nine being rewritten; only the "is it watched" checks (live page, queues, workspace,
  stats, diagnostics) now read `connection`. Saving the LAN form with watching on switches a printer to LAN.
  - `watcher.ts`: a `Feed` per printer (merge → alerts → `applyReport` → `record`, unchanged) fed by a LAN
    connection per printer or one cloud connection per Bambu account (`u_<uid>` / token, system CAs). The cloud
    marks a printer connected on its first report, not on the broker connecting. A refused cloud login stops
    retrying, marks the account `needs_signin` and notifies its owner. Reconnects back off from 15 s with ±20 %
    jitter: to 5 min for the cloud, to **60 s for the LAN** (a deviation: a local printer back from a reboot
    shouldn't wait 5 minutes).
  - `PUT /api/printers/:id/connection` switches (audited, browser-only); commands and sends on a cloud printer
    answer 409 with why. `src/domain/cloudPrinters.ts`: the account's devices with Parsec's model
    (product name, then Bambu's model code), **attach** (only to the printer whose LAN serial matches; Bambu is
    asked first, so only a printer really on the account can be attached), **add**, **detach**; unlinking the
    account switches its printers to none. Every 10 minutes: Bambu's device list (online/offline, as diag events
    and the printer's status line) and print history (last 50 tasks): a task joins the watcher's job by task id or
    a start within 10 minutes, a finished one Parsec never saw becomes a `cloud` job, running ones are left to the
    watcher.
  - Settings → Bambu account lists the account's printers with Switch to the cloud / Add to Parsec / Unlink.
  - Not done: downloading cover images (the links expire; kept for reference only), `history rebuild` learning
    from cloud jobs. Untested against the real Bambu: the cloud broker's password being the access token is
    community knowledge (ha-bambulab), not something Parsec has seen work yet.

- **T-21.5 Screens for either connection.** Dark and light, dark by default, neutral grey, phone layouts.
  - Printers → **Add printer**: "Sign in with Bambu" (recommended for anyone whose printers aren't on Parsec's
    network) or "Local network (LAN Only + Developer Mode)". The Bambu path signs in, or reuses the linked account,
    then shows the device picker (online dot, model, attach or add).
  - Printer cards and the printer page: a connection badge (Cloud · LAN · Not connected), a health dot, and "last
    report 8 s ago". Features the connection can't do stay visible but disabled, with one line on why. For example:
    "Controls need LAN with Developer Mode. On the cloud, Bambu only lets its own apps control the printer."
  - Send dialog on a cloud printer: **Print it from Bambu**. Download the plate 3MF (file name kept, which is how
    Parsec spots the job), then numbered steps for Studio and Handy. "Started it myself" stays as the fallback.
  - Printer settings → **Connection**: switch Cloud ↔ LAN, with the printer-side switches spelled out for each
    direction. A Connection tab shows the `conn.*` history and uptime.
  - Account → **Bambu account**: status, masked email, region, last refresh, Sign in again, Unlink.

  **T-21.5 built and deployed (2026-12-13).** `web/src/components/printerConnection.tsx`:
  - `ConnectionBadge` on every printer card and printer page: Cloud / LAN / Not watched, a health dot and "last
    report 8 s ago" (it replaces the old "Last heard from at" line).
  - Cloud printers: no camera on the card, a stand-in on the printer page saying why; controls stay visible but
    disabled with one line on why (`cantControl`); Timelapses (card storage) only on LAN.
  - Send on a cloud printer becomes **Print**: a dialog to download the plate 3MF (its name is how the watcher spots
    the job), steps for Bambu Studio and Handy, and "I started it myself". The plate page's Send panel does the same.
  - Manage printers: a connection chip per printer and a **Connection** panel (LAN / Bambu cloud / Not watched,
    the printer-side switches for each direction, the LAN form under LAN, this week's uptime and `conn.*` /
    `cloud.*` events from `GET /api/printers/:id/connection/history`). **Add a printer** asks how: from your Bambu
    account (the Bambu card, embedded) or by model.
  - Checked in the preview in dark, light and at phone width against a sample cloud printer.

- **T-21.6 User management for a second printer owner.**
  - The friend comes in by invite (`signup.invited`) as a **Maker**, which already covers his own printers, projects,
    shelf and tokens. His projects are private by default. Dispatch rule 10 (guests after the printer owner) only
    applies to shared printers, and nothing is shared unless one of them shares it.
  - Admin → People gains Bambu link status, printers and their connections, last seen (`users.last_seen_at`) and open
    problem reports for each user. Admins can unlink a user's Bambu account (audited) but never see the tokens.
  - Disabling a user stops their cloud watcher and refresh job.
  - No "view as" impersonation. The owner debugs from Diagnostics instead. The friend should be told that as admin
    the owner can see his diagnostic events (printer status, errors, project names), but never his Bambu password or
    tokens.
  - Honest caveat for the friend: his Bambu password passes through Parsec's server once, on its way to Bambu over
    HTTPS. It is the same trust he'd give Home Assistant's Bambu integration.

  **T-21.6 built (2026-12-13, branch `cloud`).** No migration.
  - `listUsers` adds `bambu` (status, masked email, region, linked, expiry, last error; never tokens),
    `printerList` (each printer's connection, connected, last report) and `openReports`. Admin → People shows them
    under each person: printer chips with a health dot, the Bambu pill with **Unlink** (the existing audited
    `DELETE /api/admin/users/:id/bambu`), "N open reports" and **Their events** (`/admin/diagnostics?user=…`,
    which Diagnostics → Events now reads).
  - A turned-off account's cloud printers aren't watched: the watcher's `cloudAccounts`, `checkAccounts` and
    `syncCloud` only take active users, and turning an account off or on re-syncs the watcher at once. Its Bambu
    link stays, so turning it back on resumes watching. Last seen stays from sessions (there's no
    `users.last_seen_at`).
  - The Bambu sign-in form tells people what admins can see (status, errors, project names; never the password
    or sign-in) and that admins can unlink it. The invite path for a Maker was already there.

  **T-21.8 built (2026-12-13, branch `cloud`).** No migration. Bambu's sign-in sometimes answers HTTP 418 with a
  GeeTest v4 robot check (`captchaId`, `apiServers`, `staticServers`). a friend's ten quick wrong passwords set it off
  for the whole server, so it refused the owner's first try and the emailed code too. The hour-long server-wide
  pause (reverted here) was the wrong answer: the check is meant for a person to solve.
  - On 418, Parsec returns the challenge to the browser (`{ next: "captcha", captcha }`, HTTP 200, not a failure,
    not counted towards the slow-down). `web/src/lib/geetest.ts` loads GeeTest's own `gt4.js`; the person solves
    it and the result (`lot_number`, `captcha_output`, `pass_token`, `gen_time`) is forwarded on the next
    `/user/login`. Works on both the password and the emailed-code steps.
  - **Unverified contract:** Bambu doesn't document how a solved captcha rides along with the login. `withCaptcha`
    in `cloud.ts` sends GeeTest's snake_case fields at the top level, the one line to change if Bambu wants them
    elsewhere. The full 418 body and the retry's answer are logged (`bambu.signin.captcha`), so the owner's first
    real sign-in confirms or corrects the shape.
  - CSP gains `static.geetest.com` and `*.geetest.com`/`*.geevisit.com`/`*.gsensebot.com`. Parsec never solves
    the check; a person does.
  - **Outcome (2026-12-13): the pass-through is a dead end.** The in-browser GeeTest renders a real puzzle and the
    owner solves it, but Bambu re-challenges the solved token. Root cause: nobody passes Bambu's login captcha —
    the maintained client (greghesp/ha-bambulab `bambu_cloud.py`) uses `curl_cffi impersonate='chrome'` (browser
    TLS fingerprint) to *avoid* triggering it, which Parsec's Node `fetch` can't do. Bambu flags the connection,
    not just the missing token, so the check fires on ~every server sign-in and a server-submitted valid token
    still looks like a bot. The pass-through code is left in as a rarely-working last resort. → **T-21.9.**

  **T-21.9 built (2026-12-13, on `main`).** No migration. The reliable way to link, since the login captcha can't
  be passed from a server. `POST /api/bambu/signin/token` takes `{ token, email, region }`, verifies the token with
  Bambu (`userId()` → the preference endpoint), then seals and stores it with `saveAccount()` like any sign-in.
  `linkWithToken()` strips a leading `Bearer `, validates once (passing the known uid through so there's no second
  round-trip), and turns a refused token into a clear "copy it again" error; a bad token counts towards the
  per-person slow-down. UI: a `Segmented` "Sign in here | Paste a token" switch, a token form that walks the person
  through copying the `token` cookie from bambulab.com (where Bambu's captcha works natively), and a "paste a token
  instead" link that shows when the robot check keeps blocking. API tokens stay refused on `/api/bambu`.

- **T-21.7 The trial week.**
  1. Deploy T-21.2 and record the LAN baseline.
  2. Deploy T-21.3 to T-21.5. Don't switch the printers before this, or Parsec loses them until it ships.
  3. The owner turns off Developer Mode and LAN Only on R2D2 and Gonk, checks they're bound to his Bambu account in
     Handy, signs in to Bambu in Parsec, and attaches both by serial. Then run T-21.1.
  4. Invite the friend. He links his account and adds both A1s, and prints one Parsec plate from Handy.
  5. Check Diagnostics and problem reports daily. Fixes ship as they're found.
  6. After about 7 days, compare cloud with LAN per printer (drops per day, minutes without a report, send failures).
     The owner picks each of his printers' connection. The friend stays on cloud.

**Order.** T-21.2 → T-21.3 → T-21.4 → T-21.5 → T-21.6, then T-21.7. Build on branch `cloud` in a worktree
(~/workspace/dormice/parsec-cloud). Back up the DB before each migration, as usual.

**Open for the owner.**
- Is the friend's account (and the owner's) on Bambu's global region? Assumed yes.
- Should the friend be a Maker? Assumed yes.
- Ship logs to Loki: yes or no?
- Should R2D2 and Gonk keep the LAN watcher for status if T-21.1 shows LAN reads still work in cloud mode?

### P-22: any filament, your own colours, nozzles per printer, and multi-colour prints (built 2026-12-18)

**Why.** The gap list against other print tools (2026-12-18) put filaments and nozzles first. Parsec printed only PLA
Basic and PETG HF from the seed profiles, on 0.4 mm nozzles, and dropped the colours of painted MakerWorld models. The
owner chose: every filament Bambu Studio has a profile for, plus your own colour names, hex and price per kg (no
custom preset import); and imported multi-colour models, where a plate prints one set of filaments, its palette.

**Built (branch `filaments`).**
- **T-22.1 Profiles from the slicer.** The slicer service (`slicer/server.py`) gained `GET /catalog`, every machine and
  nozzle with the filament lines it has profiles for, and `POST /template`, the project settings Bambu Studio saves for
  a machine, process and filaments. Parsec keeps the catalogue in `DATA_DIR/bambu-catalogue.json` and each template in
  `DATA_DIR/templates/`, keyed by the catalogue version; the seed's PLA Basic and PETG HF 0.4 mm templates still cover
  the old projects, so their 3MFs don't change. Without the service the seed's catalogue applies.
- **T-22.2 Any filament, your own colours.** A project's material is any catalogue line (key: the line name as a slug,
  e.g. `bambu-pla-matte`; `pla-basic` and `petg-hf` stay). Bambu's colour list exists only for those two; for others,
  people add colours (name, hex, optional $/kg) on the project's Materials page, seen by them and the projects they're
  in. Switching a project's material carries its colours across by name and hex. A colour's price goes into the 3MF's
  `filament_cost`, so the printer history and Stats read it back.
- **T-22.3 Nozzles per printer.** Size (what Bambu Studio has profiles for, usually 0.2/0.4/0.6/0.8) and material
  (stainless, hardened, tungsten carbide) per printer, with "use what it reports" from telemetry. Slices are keyed by
  model and nozzle (`x1c@0.6`); a printer whose nozzle can't take the filament (CF/GF lines want hardened steel), or
  with no profile for it, is left out of the plan with the reason on Queues.
- **T-22.4 Multi-colour imports.** A Bambu 3MF's painted triangles (`paint_color`, or PrusaSlicer's
  `slic3rpe:mmu_segmentation`) and multi-part objects keep their colours: the part gets a palette (slot 1 = its main
  filament) and a `.paint.json` sidecar; each source colour matches a colour within reach or becomes one of yours.
  Pieces too detailed for the triangle budget print in their main colour, with a note.
- **T-22.5 Multi-colour plates.** The planner groups by palette, so a plate holds pieces with the same set of
  filaments. Slices record grams per filament; plates show and charge the shelf per filament; the plate 3MF writes
  each filament, the paint per triangle and the purge matrix for N filaments; sending picks one AMS tray per filament
  (no external spool, no tray twice).

**Checked.** Tests for each part (paint codec, catalogue fallback, templates, nozzle rules, planner, send mapping, an
import → slice → plan → 3MF run). Locally with Bambu Studio 02.09: a painted 2-colour model in PLA Matte on a 0.6 mm
X1C sliced per piece (5.97 g + 0.58 g) and as a 5-piece plate (25.3 g + 1.2 g, with the filament change in the
G-code). That run found the purge-matrix size bug the fake slicer in tests couldn't (`fitSlots`).

**Not checked.** Sending a multi-colour plate to a real printer (the tray mapping is tested against the MQTT payload,
not a printer); the send dialog with live trays (needs a watched printer); thumbnails still draw one colour.

- **T-22.6 Two nozzles, two AMS units.** Found with a user's 8-colour, 2-AMS test file on an H2D (built 2026-12-18):
  - Bambu Studio's CLI wants `extruder_nozzle_count`/`extruder_nozzle_stats` on a two-nozzle template ("No valid
    nozzle found"); `fitSlots` fills them. The purge matrix is N×N on two nozzles too.
  - The filament → nozzle map is plate metadata in `model_settings.config` (`filament_map_mode` Manual,
    `filament_maps` "1 2 …", 1 = left), not `filament_map` in the project settings, which the CLI ignores.
  - Telemetry reads which nozzle each AMS feeds (`info` bits 8–11: 0 right, 1 left); a send builds the map from the
    trays picked (`nozzleMapFor`), so each filament prints from the nozzle its AMS is on.
  - Bambu's default prime tower (x 15) is outside the right nozzle's reach on an H2D (error -102, "G-code in unprintable
    area"). `towerSpot` puts it at the back left inside both nozzles' reach; the planner, the layout editor and the
    single-piece slices keep that corner free on multi-colour plates.
  - Two slicer runs sharing a working folder mixed their outputs (a 2.7-tonne slice): each run now has its own folder,
    and `saneSlice` refuses impossible numbers.
  - A part's colour split comes from the slice of its own preset and printer, not whichever was read last.
- **T-22.7 Plates in 3D, in colour.** The plate preview (`platePreview.ts`) carries the plate's filaments and a slot per
  triangle (`PRV2`), from each part's palette and paint; each colour is thinned on its own so small painted details
  keep their colour. The plate page opens on it, on the printer's bed with its no-print zones and the tower's corner;
  Layout is the editor.

**Checked (T-22.6, T-22.7).** The 8-colour file in an H2D project with the real CLI 02.09: Map (7 colours) and Frame
(2) slice per piece in Standard and Strength and as plates; with a two-AMS nozzle map the G-code has
`filament_map = 1,1,1,1,2,2,2`, Manual. The 3D view, dark and light. Not checked: a real H2D, and whether the H2D also
wants `ams_mapping2` beyond the tray ids (Bambu Studio sends both; Parsec does too).

### P-23: hosted Parsec at parsecprint.com, with tiers and a relay for printers (planned 2026-12-18)

**Why.** The owner wants to sell a hosted Parsec at parsecprint.com and keep the code AGPL with the self-hosted edition
complete and free. Research (2026-12-18) found that Bambu has no public API, says starting prints through its cloud
is not for third-party software, and in 2026 blocked cloud traffic that pretended to be its own apps. So the hosted
edition never signs in to Bambu and never holds Bambu tokens. Its printers connect through a small relay on the
customer's network that speaks LAN + Developer Mode, the way SimplyPrint and Printago already do.

**Decisions (owner, 2026-12-18).**
- Two editions from one codebase, picked per install by `PARSEC_EDITION` (`self`, the default, or `hosted`).
  Self-hosted keeps everything: direct LAN, Bambu Cloud sign-in, every printer control, and the relay too.
- Hosted refuses direct LAN and Bambu Cloud on the server, not just in the UI: the Bambu account routes are off, a
  printer can't be switched to LAN or cloud, and the watcher opens no LAN or cloud connections.
- Hosted tiers: **Basic** is planning (projects, imports, plates, slicing for grams and hours, 3D plates, filament
  shelf, Gridfinity, sharing) with planning printers set up by hand; plates are downloaded and printed from Bambu
  Studio or Handy, then ticked off. **Farm** adds printers through the relay: live status, sending plates, commands,
  history and card sync. Prices to settle; the research suggests about $5–6 a month for Basic and $29 a month for 10
  printers (+$3 each) for Farm.
- Tier checks live in the public code and apply only on hosted. Self-hosted is never gated.

**Tasks.**
- **T-23.1 Edition switch.** `PARSEC_EDITION`, a capability list (`lan`, `bambuCloud`, `relay`, `camera`) on
  `/healthz` and the session, server-side refusals, the watcher, card sync, cloud sync and camera not started on
  hosted, and the web app hiding what's off with a line saying how printers connect there. **Built 2026-12-18**
  (`src/edition.ts`, 1.7.0). Checked: `test/edition.test.ts` (refusals, the session, a watcher that dials nothing on
  hosted and does on self-hosted, FTPS refused), the full suite, and both editions side by side in the browser.
  Relay printers are still to come, so a hosted install today plans and slices only.
- **T-23.2 Plans and entitlements.** A plan per account on hosted (`basic`, `farm`; printer allowance), checked on
  every printer-control route and MCP tool, with the web app showing what a plan includes. No billing yet.
  **Built 2026-12-18** (`src/domain/plans.ts`, migration 050, 1.8.0). `users.plan` (default `basic`) and
  `users.plan_printers` (null: Farm's 10). A printer goes by its owner's plan, so someone it's shared with at Control
  uses the owner's Farm. Commands, sends, the printer's storage and camera call `requireLivePrinter` (a 402 naming
  Farm on Basic); switching a printer to a live connection calls `requireLiveRoom` (Farm, with room in the
  allowance). An admin sets plans in Admin → People; a lower allowance or Basic switches the newest live printers to
  not watched, in the audit log. MCP reaches printers only through these routes, so it's covered. Self-hosted has no
  plans: every check passes and the admin panel refuses one. Checked: `test/plans.test.ts`, the full suite, Settings
  → Plan and the admin controls in the browser (dark and light).
- **T-23.3 Many customers on one server.** Today Parsec is one install per household: one site admin, global
  settings, project and library slugs unique across the install. Hosted needs each account's data kept apart (slugs
  per owner, settings per account, an operator role instead of a site admin). Its own phase if it grows.
  **Built 2026-12-18** (1.9.0) after an audit of everything one account could see of another's. Settings were already
  per account (power rate, hands-on hours, alerts, plan); projects, printers, libraries, stats and the shelf were
  already scoped. Fixed everywhere, self-hosted included: custom colours are their owner's (and their projects'
  members') only (`colourScope` in `src/domain/materials.ts`: the public colour list, AMS matching, a material's default
  colour, drop-off pages and every lookup by code); a public queue names another project busy on the printer only to
  people who can open it; sharing a printer by account id works only for someone you already know. Hosted only: every
  new project slug gets a random six-character ending (no collisions, nothing guessable, no "-2" revealing a taken
  name), `/api/projects` lists only your own projects, there's no default project at the root (`/api/project`,
  `/api/public/stats`), and the v1 build isn't seeded. Checked: `test/tenants.test.ts`, the full suite, both editions
  in the browser.
  Left for later: an operator role separate from Admin (the admin is the operator until billing), open self-serve
  sign-up (with billing, T-23.6), library slugs unique across the install (only the CLI makes libraries), kit makers'
  emails shown to the library's members, and that adding someone by email says whether they have an account.
- **T-23.4 Relay protocol, server side.** A `relay` printer connection. A relay pairs with a one-time code (like API
  tokens) and keeps one outbound WebSocket to the server: printer reports up, commands down, and file jobs (the relay
  fetches the plate 3MF over HTTPS and uploads it to the printer over FTPS). Access codes stay on the relay; the
  server never stores them. The watcher's report handling (`applyReport`, history, alerts) is shared, so the queue,
  history and send dialog don't change.
  **Built 2026-12-18** (1.10.0, migration 051). `src/domain/relay.ts`: pairing codes (8 characters, 15 minutes, kept
  as hashes) traded at `POST /api/relay/pair` for the relay's secret (`prl_…`, a hash too); `relayHub`, the live
  sockets (`ws`, one per relay, pinged every 30 s), with `command` and `upload` that wait for the relay's `result`; a
  plate file waits at `/api/relay/files/:key` for that relay only. The watcher treats a relay printer as one more feed
  (`transport: "relay"`): reports run through `applyReport`, history and alerts unchanged, and `command` and
  `uploadToPrinter` route through the relay when the printer is on one. Relays work on both editions; on hosted a
  printer through one needs Farm (`requireLiveRoom`). Settings → Relays pairs and lists them; a printer's connection
  settings pick one. Fixed on the way: a second printer of the same model ("a1-2") never matched its jobs to plates,
  because `jobRef` dropped the dash from its code. Checked: `test/relay.test.ts` (a fake relay pairs, streams reports
  that start and finish a plate, takes commands, and fetches and "uploads" a send; offline, replaced and removed
  relays; hosted plans), the full suite, and the screens with a fake relay in the browser (dark and light).
  Left for later: the camera (T-23.7) and the printer's storage (timelapses, card sync) through a relay, and its
  progress shown on a send.
- **T-23.5 The relay app.** A small Node program from this repo, reusing the LAN code (MQTT, FTPS, telemetry): finds
  printers on the network, holds their access codes, reconnects on its own. Docker image for arm64 and amd64, a
  Raspberry Pi install script, later a Home Assistant add-on. Setup says plainly that Developer Mode takes the
  printer off Bambu Cloud and Handy. Test first on the X1C whether read-only status works without Developer Mode.
  **Built 2026-12-18** (1.11.0). The LAN code moved to `src/lan/bambu.ts` (no database, no config) and the watcher
  uses it from there. `src/relay/`: pairs with a code (`/api/relay/pair`), keeps the WebSocket open (reconnects with
  backoff; stops for good when it's removed in Parsec or replaced by another copy), connects only to the printers
  Parsec says to watch and passes their reports on, publishes commands, fetches a send from Parsec (only ever from the
  Parsec it paired with, checking size and SHA-256) and puts it on the printer over FTPS. Certificates pinned like the
  watcher; addresses taken out of every error it sends. Finds printers by their UDP 2021 announcements (checked on
  the owner's network: the H2S and X1C both heard, model and LAN-only mode read right). Setup page on port 8796 (pair,
  found printers, add by address, status; no login, Origin and Host checks) and a CLI that calls it. One-file bundle,
  Docker image for arm64/amd64 (`relay/Dockerfile`, both built locally), `relay/install.sh` for a Pi,
  `.github/workflows/relay.yml` publishes on a `relay-v*` tag. Checked: `test/relayApp.test.ts` (hosted Parsec on
  Farm, the real relay and setup page, a stand-in printer: pair, discover, add, watch, a plate started and finished
  by reports, a command, a send stored and started, a printer dropping off, removal) and the image run against the
  dev server. **Not yet checked (needs the owner):** a real Pi with a real printer and a real print (the done-when),
  the first image publish, and the X1C read-only test without Developer Mode. Home Assistant add-on: later.
- **T-23.6 Billing.** A merchant of record (Paddle or Stripe Managed Payments) for plans, trials and invoices.
- **T-23.7 Camera through the relay.** Later.

**Before selling (from the research, not code).** A contributor licence agreement before outside code is merged; a
trademark clearance for the name (Unity holds PARSEC in software classes); insurance and terms for a service that
controls printers.

## Out of scope for v1 (roadmap)

Watching the printers over LAN (MQTT), slicing on the server, sign-up for other users, a failure/reprint log beyond a basic "mark failed, put it back in the queue", automatic splitting of parts, and 3D renders of where each part goes (last stretch, after the assembly tracker).

## What the overnight build found (2026-11-09/10)

Built and live: P-0 through P-3. P-4 waits for the owner's go.

- **The STLs use LDraw axes: +Y is up (studs up).** The original slices took each STL as it came, so most parts were
  sliced lying on their side. Parsec prints studs up (as `Print Plates 1.3mf` already did), or on whichever side
  gives at least twice the bed contact (round pins stand up; Technic beams lie flat). Re-slicing every part that way
  (`tools/profiles/reslice.ts` → `seed/oriented_250.json`) gives **~120 kg Strength / ~86 kg Standard, ~115 kg with
  the per-part preset mix**, against 95 / 62 on its side. Big flat tops and bottoms get solid layers. These are the
  numbers the site uses; the old on-its-side ones stay in `seed/` and still sum to the table above (tested). Plan for
  roughly 130 one-kilogram spools, not 100.
- **Plate hours are conservative.** They add up per-piece slice times; a whole plate slices ~35% faster when it is many
  small parts (X1C #1: 8.6 h sliced vs 13.9 h planned). Grams agree within 3%. The ETA learns a busy share from real
  finish times once four plates are done.
- **`--export-3mf` works.** It takes a bare filename and joins it onto `--outputdir`; a full path is what produced
  "Unable to open the file …tmp". Parsec still writes its own 3MFs, but its `project_settings.config` comes from
  templates the CLI exported per printer × preset (`tools/profiles/make-templates.sh`). A plate opened in the Bambu
  Studio GUI shows the right printer, PLA Basic and preset, with nothing to fix.
- **Fit:** 3 part types need splitting at 250% (as planned), 14 at 300%. 17 part types (114 pieces) are H2S-only, not
  20, because a part may lie on any side. The X1C bed defaults to 250 mm tall, its profile's printable height.
- **Presets** come from geometry (studs, Technic proportions, pins, tile height, a top-down height map for slopes):
  ~4,950 pieces Strength, ~2,550 Standard. Every part card shows the rule; the owner can flip any part.
- **Colours:** 12 PLA Basic filaments. Light Bluish Gray → Silver (ΔE 2.1, ~55 kg), Dark Bluish Gray → Dark Gray,
  Tan → Gold, Dark Tan → Gray, Reddish Brown → Cocoa Brown. Small colours fold into those (Pink and Medium Azure land
  on Silver), so review the Colours page before buying.
- **Booklet:** step numbers are 32-pt text; all 1,379 map to pages 48–488. Pages are rendered whole (no per-step crops).
- **CI** runs on GitHub-hosted runners: Nebula's runners are registered on the D3Cloud-io org and can't serve a
  personal repo.
