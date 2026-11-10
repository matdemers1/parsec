# Spike PARSEC-T-4.1: step-by-step placement data for 75192

Date: 2026-11-09. Question: is there a 3D model of set 75192 with build steps that Parsec may use, and how much of
our catalogue (669 part types, 7,505 pieces, 1,379 steps) does it cover?

## Short answer

**Not today.** No source found has all three things T-4.2 needs: per-step data, a licence that lets Parsec use it,
and close to full coverage. One source to check is down until Wednesday 11 November.

| Source | Steps? | Coverage | Licence | Usable? |
|---|---|---|---|---|
| LDraw Official Model Repository | — | **no 75192** (it has 10179, the 2007 Falcon) | CC BY 2.0 / 4.0 | no |
| LDraw forum, Miguel's LDD `.lxf` (2017) | **none** (`<BuildingInstructions>` is empty) | 7,540 bricks, 374 designs; by shape **632 / 669 part types (94%)**, **6,993 / 7,505 pieces (93%)**; author says set-specific new parts are missing and it is "90 to 95 % OK" | **not stated** | no: no steps, no licence |
| LDraw forum, Jaco van der Molen's LDraw model | yes, with submodels | stopped at step 550 of 1,379 (2017); shared privately in 2020 | not stated | no: unfinished, not public |
| BrickLink Studio gallery #72151 "stud.io version" | unknown; author says they "followed the instructions almost to a T" | ~7,000+ parts, rear thrusters changed | BrickLink user content, no open licence seen | **check Wed** |
| BrickLink Studio gallery #171424 "Falcon + UCS Engine MOD" | listed as "all steps to build it" | modified set | as above | check Wed (it's a mod, not the set) |
| Mecabricks 75192-1 | viewer only, steps not offered | "pretty much all pieces" | user content | no |

How the LDD numbers were measured: the file was read as data only. Its design IDs were compared with our element
IDs through Rebrickable's public `elements.csv` (element → part number → design). Shape only: colours were not
compared, so true coverage is at most this.

## What the 3D viewer would need

1. A model whose `STEP`s follow the booklet (ideally 1,379 of them, or submodel steps that flatten to that order).
2. Permission to use it: an open licence, or the author's OK, for a private owner-only page.
3. A part map: LDraw part number + colour → our element ID (Rebrickable's element table covers all 669 of ours), and
   the LDraw → STL transform. Our STLs are LDraw-axed (+Y up after a Y flip, 1 LDU = 0.4 mm), so the transform is a
   fixed axis flip and scale. This still has to be checked against a real LDraw part.

## Recommendation

- **Wait for BrickLink (back at 09:00 PST, Wed 11 Nov), then check #72151.** If it has steps and its author is
  happy for it to be used, the owner downloads it while signed in to BrickLink and exports it from Studio as LDraw
  (`File → Export As → LDraw`). Parsec would then import that `.ldr` (owner upload, never committed to the repo) and
  T-4.2 goes ahead.
- **If not, close P-4 as no-go.** A licence-clean alternative that needs no 3D data: **"parts for this step"**. Rerun
  the earlier booklet image matching per step instead of per first appearance, then show each step's parts as
  Parsec's own renders with quantities. Size M. It isn't 3D, but it answers "which printed pieces do I pick up now".

Nothing downloaded during the spike went into the repo. The `.lxf` and Rebrickable tables stayed in a scratch folder
and were deleted afterwards.
