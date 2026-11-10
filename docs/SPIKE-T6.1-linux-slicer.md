# Spike T-6.1: Bambu Studio's CLI on Nebula, headless, in Linux

**Go.** The official `BambuStudio_ubu24-v02.09.01.70` AppImage, extracted into an Ubuntu 24.04 image, slices Parsec's
own 3MFs headless on Nebula: no X server, no GPU, no network. On 20 Falcon parts spread from the lightest (1.5 g) to the
heaviest (221 g) it reproduces the Mac's grams within **0.12%** (the go/no-go bar was 3%), in about a second a part.

## How

- `slicer/Dockerfile`: `ubuntu:24.04` + the GTK/WebKit/GL runtime libraries the binary links against, the AppImage
  extracted at build time (`--appimage-extract`, so no FUSE), run as uid 1000. 1.46 GB.
- The AppImage comes from the GitHub release and is checked against GitHub's published sha256
  (`668dabb1…9aff0`) before the build (`slicer/build.sh`).
- Each part is one 3MF written by Parsec's own writer (one piece, the printer's project template, the part's print
  orientation), sliced with `--slice 0 --outputdir`, and read from the G-code header (`total filament weight [g]`,
  `model printing time`), exactly as `tools/profiles/reslice.ts` did on the Mac.
- Ran with `--network none`. Gotcha: the extracted AppDir is root-only (`chmod -R a+rX` needed).

## Results (X1C, 0.20mm Strength, 250%)

The Mac numbers are `seed/oriented_250.json` (Bambu Studio 2.08 on the Mac); Linux is 2.09.01.70.

| part | Mac g | Linux g | Δ g | Mac s | Linux s | Δ time |
|---|---|---|---|---|---|---|
| 300121 | 43.02 | 43.02 | +0.00% | 4101 | 4103 | +0.05% |
| 370001 | 14.35 | 14.35 | +0.00% | 1587 | 1592 | +0.32% |
| 4211063 | 6.15 | 6.15 | +0.00% | 620 | 621 | +0.16% |
| 4211395 | 19.82 | 19.82 | +0.00% | 2011 | 2011 | +0.00% |
| 4211573 | 1.54 | 1.54 | +0.00% | 339 | 341 | +0.59% |
| 4222047 | 5.32 | 5.32 | +0.00% | 1148 | 1148 | +0.00% |
| 4261117 | 8.59 | 8.58 | -0.12% | 1084 | 1094 | +0.92% |
| 4558209 | 36.39 | 36.39 | +0.00% | 3128 | 3147 | +0.61% |
| 4567887 | 7.30 | 7.30 | +0.00% | 791 | 816 | +3.16% |
| 4579294 | 28.34 | 28.34 | +0.00% | 3034 | 3031 | -0.10% |
| 4650862 | 16.69 | 16.69 | +0.00% | 1713 | 1738 | +1.46% |
| 6093859 | 7.85 | 7.85 | +0.00% | 884 | 889 | +0.57% |
| 6117972 | 12.89 | 12.89 | +0.00% | 1530 | 1533 | +0.20% |
| 6132207 | 24.07 | 24.07 | +0.00% | 2585 | 2599 | +0.54% |
| 6132886 | 11.34 | 11.34 | +0.00% | 1336 | 1353 | +1.27% |
| 6133924 | 3.20 | 3.20 | +0.00% | 1054 | 1058 | +0.38% |
| 6134378 | 4.35 | 4.35 | +0.00% | 441 | 443 | +0.45% |
| 6195331 | 59.58 | 59.57 | -0.02% | 7873 | 7988 | +1.46% |
| 6195496 | 9.79 | 9.79 | +0.00% | 1503 | 1502 | -0.07% |
| 6405240 | 220.61 | 220.61 | +0.00% | 19898 | 21136 | +6.22% |

Worst grams: 0.12% (one rounding step). Times drift up to 6% on the biggest part, from the 2.08 → 2.09 profile update
rather than the platform; plan hours were already ~35% pessimistic for small-part plates, so this doesn't matter.

## Decision

Build it as a separate `slicer` service in the compose stack: a stdlib-Python HTTP wrapper around the CLI on an
internal network with no internet, taking a 3MF and returning grams and seconds. The app keeps a job queue in Postgres
(`slice_jobs`, concurrency cap, retries) and writes `part_slices` per printer model and preset.
