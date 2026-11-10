# Millennium Falcon — 3D Print Order

Print schedule for the brick-built Millennium Falcon (LEGO® set **75192**, UCS). 
Parts are listed in the order the instruction booklet first calls for them. **When a part appears for the first time, print every copy the whole build needs** — the quantity column is the total from the parts inventory at the back of the booklet (pages 492–495), not the quantity for that step.

- **669 distinct parts**, **7,505 pieces** total
- Booklet: `Instruction Booklet.pdf` — build starts on page 48, ends at step 1379
- Every row links the STL file already sitting in this folder

---

## Filament summary

Every colour in the build, with how much plastic it needs. Volumes are the actual solid volume of the STL meshes in this folder, multiplied by the quantity the build calls for.

**Printing at 300% scale.** Volume goes with the *cube* of scale, so the solid volume below is **27×** the 1:1 amount — though what you actually buy is less than that, for reasons set out under the table.

| Colour | Parts | Pieces | Solid volume | PLA if solid | **PLA as sliced** | 1 kg spools | First needed |
|---|--:|--:|--:|--:|--:|--:|---|
| **Light Bluish Gray** | 239 | 3,147 | 102,190 cm³ | 126.72 kg | **51.42 kg** | 60 | p.48 |
| **Dark Bluish Gray** | 166 | 1,820 | 37,974 cm³ | 47.09 kg | **19.20 kg** | 23 | p.48 |
| **Black** | 80 | 772 | 18,983 cm³ | 23.54 kg | **10.33 kg** | 12 | p.48 |
| **White** | 41 | 285 | 12,929 cm³ | 16.03 kg | **6.81 kg** | 8 | p.50 |
| **Tan** | 29 | 315 | 11,195 cm³ | 13.88 kg | **5.47 kg** | 7 | p.49 |
| **Dark Tan** | 25 | 473 | 9,062 cm³ | 11.24 kg | **4.45 kg** | 6 | p.56 |
| **Dark Red** | 27 | 170 | 3,650 cm³ | 4.53 kg | **1.81 kg** | 3 | p.93 |
| **Reddish Brown** | 9 | 70 | 2,734 cm³ | 3.39 kg | **1.35 kg** | 2 | p.49 |
| **Blue** | 12 | 219 | 2,378 cm³ | 2.95 kg | **1.48 kg** | 2 | p.49 |
| **Red** | 14 | 94 | 2,243 cm³ | 2.78 kg | **1.24 kg** | 2 | p.48 |
| **Yellow** | 14 | 81 | 1,237 cm³ | 1.53 kg | **0.65 kg** | 1 | p.70 |
| **Green** | 1 | 8 | 715 cm³ | 0.89 kg | **0.35 kg** | 1 | p.229 |
| **Medium Nougat** | 2 | 21 | 297 cm³ | 0.37 kg | **0.14 kg** | 1 | p.320 |
| **Dark Blue** | 2 | 7 | 275 cm³ | 0.34 kg | **0.13 kg** | 1 | p.118 |
| **Orange** | 3 | 8 | 155 cm³ | 0.19 kg | **0.08 kg** | 1 | p.110 |
| **Medium Azure** | 1 | 6 | 71 cm³ | 0.09 kg | **0.04 kg** | 1 | p.187 |
| **Olive Green** | 1 | 4 | 48 cm³ | 0.06 kg | **0.02 kg** | 1 | p.451 |
| **Bright Light Blue** | 1 | 1 | 37 cm³ | 0.05 kg | **0.02 kg** | 1 | p.433 |
| **Dark Green** | 1 | 2 | 7.2 cm³ | 9 g | **4 g** | 1 | p.194 |
| **Pink** | 1 | 2 | 6.9 cm³ | 9 g | **4 g** | 1 | p.208 |
| **Total** | **669** | **7,505** | **206,191 cm³** | **255.7 kg** | **105.0 kg** | **135** | — |

### Reading these numbers

- **Volume** is exact — it is the mesh volume of the STL files scaled by 300%, so it already accounts for the hollow undersides of bricks and plates.
- **PLA if solid** is that volume at 1.24 g/cm³ with no infill saving — the upper bound.
- **PLA as sliced** is the realistic figure for **your setup**: a 0.2 mm nozzle, 3 perimeters (0.63 mm shell) over every surface, 15% infill in whatever interior is left. This is what drives the spool count.

At 300% the difference is large — **105 kg rather than 256 kg, about 41% of solid.** A 0.2 mm nozzle lays down a thin shell, so more of each part stays hollow than a wider nozzle would leave. Sensitivity:

| Slicer settings | PLA needed | Share of solid |
|---|--:|--:|
| 2 perimeters, 15% infill | 82.9 kg | 32% |
| 2 perimeters, 25% infill | 103.2 kg | 40% |
| 2 perimeters, 40% infill | 133.7 kg | 52% |
| 3 perimeters, 15% infill | 105.0 kg | 41% |
| 3 perimeters, 25% infill | 122.7 kg | 48% |
| 3 perimeters, 40% infill | 149.3 kg | 58% |
| 4 perimeters, 15% infill | 127.1 kg | 50% |
| 4 perimeters, 25% infill | 142.3 kg | 56% |
| 4 perimeters, 40% infill | 164.9 kg | 65% |

**At 1:1 none of this would matter** — LEGO walls are about 1.2 mm, so perimeters from each side already meet in the middle and parts come out essentially solid whatever infill you set. At 300% those walls are 3.6 mm, wide enough that a real interior exists for infill to hollow out. That is why scaling up costs less than the raw 27× suggests.

- **Do not chase this too far.** These are structural parts whose whole job is clutch grip. With a 0.2 mm nozzle a perimeter is only 0.21 mm, so three of them is a 0.63 mm wall on a 3.6 mm feature — thin. Four perimeters is worth the extra filament on anything load-bearing.
- **Other materials:** multiply the volume column by 1.04 for ABS or 1.27 for PETG instead of 1.24, i.e. ABS ≈ 88 kg and PETG ≈ 108 kg as sliced.
- **Spools to buy** rounds the as-sliced figure up to whole 1 kg spools with 15% added for brim, supports, purge/prime towers, colour-change waste and reprints — none of which are in the volume column. Every colour gets at least one spool even when it needs only a few grams.
- The two greys are two thirds of the build. Order each in a single batch if you can — dye-lot variation between spools is subtle on one part and obvious across a hull panel.

---

## Printing at 300% — what it actually means

Scaling up is not a slider you can move for free. Three things change, in rough order of how much they will hurt:

### 1. Material

The meshes come to **206,191 cm³ solid**. Sliced for a 0.2 mm nozzle — three perimeters, 15% infill — that is **about 105 kg of PLA**, roughly 135 one-kilo spools once each colour is rounded up separately — against 9.5 kg for the same build at 1:1. Solid, it would be 256 kg; see the filament summary for how the slicer settings move that.

### 2. Bed size

Assumed hardware: a **Bambu X1C** (256 × 256 × 256 mm) and a second, larger H-series machine taken as **350 × 320 × 325 mm**. Correct me if that second build volume is wrong and I will redo the split lists.

At 300% the longest part in the set is **664 mm** — longer than either machine, by a lot.

| | Parts that don't fit | Pieces |
|---|--:|--:|
| X1C (256 mm) | 41 | 238 |
| H-series (350 mm) | 14 | 103 |

So **27 parts** can be pushed onto the bigger machine, and **14 parts (103 pieces)** fit on neither and must be split and joined regardless. [Appendix D](#appendix-d--parts-that-need-splitting) lists all of them, flagged by which machine they clear. Diagonal placement buys roughly 40% on a square bed and will rescue some of the borderline cases, but nothing near the top of that list.

### 3. Time — this is the real problem

A 0.2 mm nozzle is the binding constraint, not the bed and not the filament. Sustained volumetric flow is roughly 3 mm³/s against 15 for a 0.4 and 25 for a 0.6, and the layer count doubles or triples on top of that.

| Nozzle | Perims | PLA | Extrusion-only | Realistic | Across 2 printers |
|---|--:|--:|--:|--:|--:|
| **0.2 mm** | 3 | 105 kg | 327 days | 523 days | **261 days** |
| 0.4 mm | 3 | 171 kg | 106 days | 143 days | **72 days** |
| 0.6 mm | 2 | 169 kg | 63 days | 79 days | **39 days** |

*Realistic* adds an overhead multiplier for travel, acceleration limits, layer changes and seams — larger for fine nozzles, which spend more time not extruding. It still assumes zero failures and instant bed clearing.

**Read that 0.2 mm row carefully: it is roughly nine months of two printers running continuously, against about ten weeks with a 0.6 mm nozzle.**

### The 0.2 mm nozzle is working against you here

Detail is relative to part size. At 300%, a 0.2 mm nozzle resolves features 3× finer *relative to the model* than a 0.2 mm nozzle does at 1:1 — the equivalent of a 0.07 mm nozzle on the original set. Nobody prints that.

The nozzle that gives the same relative fidelity as 0.2 mm at 1:1 is **0.6 mm at 300%**. Scaling up already bought you the detail; the fine nozzle is buying it a second time and charging four months of printer time for it.

Every feature is 3× larger too: a stud is 14.4 mm across and a wall is 3.6 mm thick. A 0.6 mm nozzle clears both with room to spare.

The honest trade, if you want to keep the 0.2 mm nozzle: it uses **less filament**, because the thin shell leaves more of each part hollow. You would be spending roughly four extra months of printer time to save around 60 kg of PLA. That is a real choice — just not an obviously good one.

### Also worth knowing

- **The finished model is furniture.** The 1:1 set is about 84 × 56 × 21 cm, so at 300% you are looking at roughly **2.5 × 1.7 × 0.6 m** — about 8 feet long. Decide where it goes before you start.
- **Clutch power does not scale linearly.** Stud geometry scales fine, but grip comes from interference fit and material stiffness, which do not. Print a 2×4 brick and a plate at 300% and test the fit before committing to spools — expect to tune horizontal expansion.
- **Weight becomes structural.** 105 kg of plastic resting on landing gear scaled from a 1.4 kg model will creep over time. The 1:1 set already sags at the mandibles; here the interior Technic frame carries load the design never anticipated.
- **Per-piece averages:** the median part is about 20 cm³ at 300% solid, and the largest single part is 446 cm³.

---

## How to use this

Work down the table in order. Each row tells you the last page at which a part must already be printed. Print the **full quantity** then — you will not be asked to print it again.

If you would rather batch by filament colour than strictly by build order, see [Appendix A](#appendix-a--by-colour) — it groups the same parts by colour so you can run whole plates of one filament at a time. Just make sure everything in a colour group is done before the **earliest** page listed for that group.

### Confidence flags

| Flag | Meaning | Count |
|---|---|---|
| — | Confident — part image matched the inventory image cleanly | 606 |
| ⚠ | Probable — matched, but less cleanly. Verify against the booklet page | 44 |
| ⚠⚠ | Uncertain — best guess only. **Check the booklet before relying on the page number** | 19 |

The page number is what carries the flag, not the part or the quantity. Quantities and STL filenames come straight from the booklet's own inventory text and are exact in every row.

---

## Print order

| # | Print before | Part | Element | Colour | Qty | STL | ⚑ |
|--:|---|:--:|---|---|--:|---|:--:|
| 1 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/4121715.png" width="46"> | `4121715` | Black | **269** | [4121715.stl](4121715.stl) |  |
| 2 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/4211865.png" width="46"> | `4211865` | Light Bluish Gray | **75** | [4211865.stl](4211865.stl) |  |
| 3 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/6170702.png" width="46"> | `6170702` | Black | **34** | [6170702.stl](6170702.stl) |  |
| 4 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/4257526.png" width="46"> | `4257526` | Dark Bluish Gray | **20** | [4257526.stl](4257526.stl) |  |
| 5 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/4107558.png" width="46"> | `4107558` | Black | **14** | [4107558.stl](4107558.stl) |  |
| 6 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/370626.png" width="46"> | `370626` | Black | **8** | [370626.stl](370626.stl) |  |
| 7 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/370221.png" width="46"> | `370221` | Red | **2** | [370221.stl](370221.stl) |  |
| 8 | **p.48** <br><sub>steps 1–5</sub> | <img src="print_order_thumbs/4499858.png" width="46"> | `4499858` | Dark Bluish Gray | **1** | [4499858.stl](4499858.stl) |  |
| 9 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4118790.png" width="46"> | `4118790` | Tan | **67** | [4118790.stl](4118790.stl) |  |
| 10 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4211445.png" width="46"> | `4211445` | Light Bluish Gray | **31** | [4211445.stl](4211445.stl) |  |
| 11 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4143005.png" width="46"> | `4143005` | Blue | **29** | [4143005.stl](4143005.stl) | ⚠ |
| 12 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4216695.png" width="46"> | `4216695` | Reddish Brown | **23** | [4216695.stl](4216695.stl) |  |
| 13 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4599498.png" width="46"> | `4599498` | Light Bluish Gray | **14** | [4599498.stl](4599498.stl) |  |
| 14 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/244526.png" width="46"> | `244526` | Black | **6** | [244526.stl](244526.stl) |  |
| 15 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4243797.png" width="46"> | `4243797` | Light Bluish Gray | **6** | [4243797.stl](4243797.stl) |  |
| 16 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/4509911.png" width="46"> | `4509911` | Dark Bluish Gray | **5** | [4509911.stl](4509911.stl) |  |
| 17 | **p.49** <br><sub>steps 6–9</sub> | <img src="print_order_thumbs/370526.png" width="46"> | `370526` | Black | **4** | [370526.stl](370526.stl) |  |
| 18 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/4211442.png" width="46"> | `4211442` | Light Bluish Gray | **18** | [4211442.stl](4211442.stl) |  |
| 19 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/4211815.png" width="46"> | `4211815` | Light Bluish Gray | **11** | [4211815.stl](4211815.stl) |  |
| 20 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/4210998.png" width="46"> | `4210998` | Dark Bluish Gray | **8** | [4210998.stl](4210998.stl) |  |
| 21 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/4603472.png" width="46"> | `4603472` | Dark Bluish Gray | **4** | [4603472.stl](4603472.stl) |  |
| 22 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/6013938.png" width="46"> | `6013938` | White | **3** | [6013938.stl](6013938.stl) |  |
| 23 | **p.50** <br><sub>steps 10–14</sub> | <img src="print_order_thumbs/4289538.png" width="46"> | `4289538` | Black | **3** | [4289538.stl](4289538.stl) | ⚠ |
| 24 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4211395.png" width="46"> | `4211395` | Light Bluish Gray | **63** | [4211395.stl](4211395.stl) |  |
| 25 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4114324.png" width="46"> | `4114324` | Tan | **57** | [4114324.stl](4114324.stl) |  |
| 26 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4210917.png" width="46"> | `4210917` | Dark Bluish Gray | **27** | [4210917.stl](4210917.stl) |  |
| 27 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4267994.png" width="46"> | `4267994` | Reddish Brown | **23** | [4267994.stl](4267994.stl) |  |
| 28 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4211860.png" width="46"> | `4211860` | Light Bluish Gray | **16** | [4211860.stl](4211860.stl) |  |
| 29 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4211100.png" width="46"> | `4211100` | Dark Bluish Gray | **9** | [4211100.stl](4211100.stl) |  |
| 30 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/245001.png" width="46"> | `245001` | White | **4** | [245001.stl](245001.stl) |  |
| 31 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4143409.png" width="46"> | `4143409` | Tan | **4** | [4143409.stl](4143409.stl) |  |
| 32 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/389426.png" width="46"> | `389426` | Black | **4** | [389426.stl](389426.stl) |  |
| 33 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/6176242.png" width="46"> | `6176242` | Light Bluish Gray | **4** | [6176242.stl](6176242.stl) |  |
| 34 | **p.51** <br><sub>step 15</sub> | <img src="print_order_thumbs/4211639.png" width="46"> | `4211639` | Light Bluish Gray | **4** | [4211639.stl](4211639.stl) |  |
| 35 | **p.53** <br><sub>steps 17–21</sub> | <img src="print_order_thumbs/4568734.png" width="46"> | `4568734` | Dark Bluish Gray | **13** | [4568734.stl](4568734.stl) |  |
| 36 | **p.56** <br><sub>step 25</sub> | <img src="print_order_thumbs/4507047.png" width="46"> | `4507047` | Dark Tan | **10** | [4507047.stl](4507047.stl) |  |
| 37 | **p.56** <br><sub>step 25</sub> | <img src="print_order_thumbs/4211498.png" width="46"> | `4211498` | Light Bluish Gray | **6** | [4211498.stl](4211498.stl) |  |
| 38 | **p.57** <br><sub>step 26</sub> | <img src="print_order_thumbs/4211024.png" width="46"> | `4211024` | Dark Bluish Gray | **19** | [4211024.stl](4211024.stl) |  |
| 39 | **p.57** <br><sub>step 26</sub> | <img src="print_order_thumbs/4185273.png" width="46"> | `4185273` | Tan | **16** | [4185273.stl](4185273.stl) |  |
| 40 | **p.57** <br><sub>step 26</sub> | <img src="print_order_thumbs/3200126.png" width="46"> | `3200126` | Black | **14** | [3200126.stl](3200126.stl) |  |
| 41 | **p.57** <br><sub>step 26</sub> | <img src="print_order_thumbs/4210720.png" width="46"> | `4210720` | Dark Bluish Gray | **2** | [4210720.stl](4210720.stl) |  |
| 42 | **p.58** <br><sub>step 27</sub> | <img src="print_order_thumbs/4528604.png" width="46"> | `4528604` | Dark Tan | **243** | [4528604.stl](4528604.stl) |  |
| 43 | **p.58** <br><sub>step 27</sub> | <img src="print_order_thumbs/4211063.png" width="46"> | `4211063` | Dark Bluish Gray | **22** | [4211063.stl](4211063.stl) |  |
| 44 | **p.58** <br><sub>step 27</sub> | <img src="print_order_thumbs/4211008.png" width="46"> | `4211008` | Dark Bluish Gray | **4** | [4211008.stl](4211008.stl) |  |
| 45 | **p.58** <br><sub>step 27</sub> | <img src="print_order_thumbs/4508553.png" width="46"> | `4508553` | Black | **1** | [4508553.stl](4508553.stl) |  |
| 46 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/4514553.png" width="46"> | `4514553` | Blue | **139** | [4514553.stl](4514553.stl) |  |
| 47 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/6055630.png" width="46"> | `6055630` | Black | **43** | [6055630.stl](6055630.stl) |  |
| 48 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/4153718.png" width="46"> | `4153718` | Red | **26** | [4153718.stl](4153718.stl) |  |
| 49 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/4211090.png" width="46"> | `4211090` | Dark Bluish Gray | **19** | [4211090.stl](4211090.stl) |  |
| 50 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/4565433.png" width="46"> | `4565433` | Light Bluish Gray | **12** | [4565433.stl](4565433.stl) |  |
| 51 | **p.60** <br><sub>step 29</sub> | <img src="print_order_thumbs/4558168.png" width="46"> | `4558168` | White | **1** | [4558168.stl](4558168.stl) | ⚠ |
| 52 | **p.61** <br><sub>step 30</sub> | <img src="print_order_thumbs/6092956.png" width="46"> | `6092956` | Light Bluish Gray | **3** | [6092956.stl](6092956.stl) |  |
| 53 | **p.62** <br><sub>step 31</sub> | <img src="print_order_thumbs/4114001.png" width="46"> | `4114001` | Tan | **17** | [4114001.stl](4114001.stl) |  |
| 54 | **p.63** <br><sub>steps 32–35</sub> | <img src="print_order_thumbs/4188143.png" width="46"> | `4188143` | Black | **8** | [4188143.stl](4188143.stl) |  |
| 55 | **p.63** <br><sub>steps 32–35</sub> | <img src="print_order_thumbs/4210796.png" width="46"> | `4210796` | Dark Bluish Gray | **8** | [4210796.stl](4210796.stl) |  |
| 56 | **p.63** <br><sub>steps 32–35</sub> | <img src="print_order_thumbs/4514845.png" width="46"> | `4514845` | Black | **1** | [4514845.stl](4514845.stl) |  |
| 57 | **p.64** <br><sub>steps 36–39</sub> | <img src="print_order_thumbs/4211438.png" width="46"> | `4211438` | Light Bluish Gray | **60** | [4211438.stl](4211438.stl) |  |
| 58 | **p.70** <br><sub>step 49</sub> | <img src="print_order_thumbs/4144025.png" width="46"> | `4144025` | Black | **12** | [4144025.stl](4144025.stl) |  |
| 59 | **p.70** <br><sub>step 49</sub> | <img src="print_order_thumbs/371024.png" width="46"> | `371024` | Yellow | **6** | [371024.stl](371024.stl) |  |
| 60 | **p.71** <br><sub>steps 50–53</sub> | <img src="print_order_thumbs/6037666.png" width="46"> | `6037666` | Dark Bluish Gray | **1** | [6037666.stl](6037666.stl) |  |
| 61 | **p.81** <br><sub>step 74</sub> | <img src="print_order_thumbs/4211214.png" width="46"> | `4211214` | Reddish Brown | **10** | [4211214.stl](4211214.stl) |  |
| 62 | **p.81** <br><sub>step 74</sub> | <img src="print_order_thumbs/6055883.png" width="46"> | `6055883` | White | **8** | [6055883.stl](6055883.stl) |  |
| 63 | **p.81** <br><sub>step 74</sub> | <img src="print_order_thumbs/4225700.png" width="46"> | `4225700` | Reddish Brown | **1** | [4225700.stl](4225700.stl) |  |
| 64 | **p.84** <br><sub>step 77</sub> | <img src="print_order_thumbs/4211406.png" width="46"> | `4211406` | Light Bluish Gray | **11** | [4211406.stl](4211406.stl) |  |
| 65 | **p.84** <br><sub>step 77</sub> | <img src="print_order_thumbs/4222019.png" width="46"> | `4222019` | Light Bluish Gray | **10** | [4222019.stl](4222019.stl) |  |
| 66 | **p.87** <br><sub>steps 88–90</sub> | <img src="print_order_thumbs/4211052.png" width="46"> | `4211052` | Dark Bluish Gray | **25** | [4211052.stl](4211052.stl) |  |
| 67 | **p.87** <br><sub>steps 88–90</sub> | <img src="print_order_thumbs/4210751.png" width="46"> | `4210751` | Dark Bluish Gray | **8** | [4210751.stl](4210751.stl) |  |
| 68 | **p.88** <br><sub>steps 91–92</sub> | <img src="print_order_thumbs/6356180.png" width="46"> | `6356180` | White | **8** | [6356180.STL](6356180.STL) |  |
| 69 | **p.88** <br><sub>steps 91–92</sub> | <img src="print_order_thumbs/6173126.png" width="46"> | `6173126` | Red | **6** | [6173126.stl](6173126.stl) | ⚠ |
| 70 | **p.88** <br><sub>steps 91–92</sub> | <img src="print_order_thumbs/4144024.png" width="46"> | `4144024` | Black | **2** | [4144024.stl](4144024.stl) | ⚠ |
| 71 | **p.89** <br><sub>steps 93–96</sub> | <img src="print_order_thumbs/428226.png" width="46"> | `428226` | Black | **4** | [428226.stl](428226.stl) |  |
| 72 | **p.89** <br><sub>steps 93–96</sub> | <img src="print_order_thumbs/4509884.png" width="46"> | `4509884` | Dark Bluish Gray | **1** | [4509884.stl](4509884.stl) |  |
| 73 | **p.93** <br><sub>steps 104–107</sub> | <img src="print_order_thumbs/4539076.png" width="46"> | `4539076` | Dark Red | **10** | [4539076.stl](4539076.stl) |  |
| 74 | **p.94** <br><sub>steps 108–111</sub> | <img src="print_order_thumbs/4114026.png" width="46"> | `4114026` | Tan | **19** | [4114026.stl](4114026.stl) |  |
| 75 | **p.96** <br><sub>steps 115–119</sub> | <img src="print_order_thumbs/4211462.png" width="46"> | `4211462` | Light Bluish Gray | **8** | [4211462.stl](4211462.stl) |  |
| 76 | **p.102** <br><sub>step 128</sub> | <img src="print_order_thumbs/4211356.png" width="46"> | `4211356` | Light Bluish Gray | **47** | [4211356.stl](4211356.stl) |  |
| 77 | **p.102** <br><sub>step 128</sub> | <img src="print_order_thumbs/4558169.png" width="46"> | `4558169` | Light Bluish Gray | **31** | [4558169.stl](4558169.stl) |  |
| 78 | **p.102** <br><sub>step 128</sub> | <img src="print_order_thumbs/4211651.png" width="46"> | `4211651` | Light Bluish Gray | **4** | [4211651.stl](4211651.stl) |  |
| 79 | **p.103** <br><sub>step 129</sub> | <img src="print_order_thumbs/4185177.png" width="46"> | `4185177` | Tan | **6** | [4185177.stl](4185177.stl) |  |
| 80 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211396.png" width="46"> | `4211396` | Light Bluish Gray | **105** | [4211396.stl](4211396.stl) |  |
| 81 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/6092572.png" width="46"> | `6092572` | Dark Bluish Gray | **75** | [6092572.stl](6092572.stl) |  |
| 82 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4210631.png" width="46"> | `4210631` | Dark Bluish Gray | **69** | [4210631.stl](4210631.stl) |  |
| 83 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4210719.png" width="46"> | `4210719` | Dark Bluish Gray | **63** | [4210719.stl](4210719.stl) |  |
| 84 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/6092591.png" width="46"> | `6092591` | Dark Tan | **32** | [6092591.stl](6092591.stl) |  |
| 85 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211441.png" width="46"> | `4211441` | Light Bluish Gray | **22** | [4211441.stl](4211441.stl) |  |
| 86 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211094.png" width="46"> | `4211094` | Dark Bluish Gray | **20** | [4211094.stl](4211094.stl) |  |
| 87 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4666449.png" width="46"> | `4666449` | Light Bluish Gray | **18** | [4666449.stl](4666449.stl) |  |
| 88 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211397.png" width="46"> | `4211397` | Light Bluish Gray | **17** | [4211397.stl](4211397.stl) |  |
| 89 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211134.png" width="46"> | `4211134` | Dark Bluish Gray | **15** | [4211134.stl](4211134.stl) |  |
| 90 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4211694.png" width="46"> | `4211694` | Light Bluish Gray | **14** | [4211694.stl](4211694.stl) |  |
| 91 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4263176.png" width="46"> | `4263176` | Dark Bluish Gray | **12** | [4263176.stl](4263176.stl) |  |
| 92 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/6126083.png" width="46"> | `6126083` | Dark Bluish Gray | **5** | [6126083.stl](6126083.stl) |  |
| 93 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/6047417.png" width="46"> | `6047417` | Dark Bluish Gray | **5** | [6047417.stl](6047417.stl) |  |
| 94 | **p.105** <br><sub>steps 131–136</sub> | <img src="print_order_thumbs/4243831.png" width="46"> | `4243831` | Dark Bluish Gray | **2** | [4243831.stl](4243831.stl) |  |
| 95 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4504378.png" width="46"> | `4504378` | Dark Bluish Gray | **56** | [4504378.stl](4504378.stl) |  |
| 96 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4211065.png" width="46"> | `4211065` | Dark Bluish Gray | **36** | [4211065.stl](4211065.stl) |  |
| 97 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/6130007.png" width="46"> | `6130007` | Yellow | **28** | [6130007.stl](6130007.stl) |  |
| 98 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4211042.png" width="46"> | `4211042` | Dark Bluish Gray | **24** | [4211042.stl](4211042.stl) |  |
| 99 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4210695.png" width="46"> | `4210695` | Dark Bluish Gray | **17** | [4210695.stl](4210695.stl) |  |
| 100 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4219913.png" width="46"> | `4219913` | Light Bluish Gray | **16** | [4219913.stl](4219913.stl) |  |
| 101 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4516546.png" width="46"> | `4516546` | Dark Bluish Gray | **15** | [4516546.stl](4516546.stl) |  |
| 102 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4550251.png" width="46"> | `4550251` | Light Bluish Gray | **14** | [4550251.stl](4550251.stl) |  |
| 103 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4515351.png" width="46"> | `4515351` | Light Bluish Gray | **10** | [4515351.stl](4515351.stl) |  |
| 104 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/370826.png" width="46"> | `370826` | Black | **7** | [370826.stl](370826.stl) |  |
| 105 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/4211487.png" width="46"> | `4211487` | Light Bluish Gray | **7** | [4211487.stl](4211487.stl) |  |
| 106 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/303424.png" width="46"> | `303424` | Yellow | **4** | [303424.stl](303424.stl) |  |
| 107 | **p.106** <br><sub>steps 137–144</sub> | <img src="print_order_thumbs/6092649.png" width="46"> | `6092649` | Dark Bluish Gray | **3** | [6092649.stl](6092649.stl) |  |
| 108 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4211573.png" width="46"> | `4211573` | Dark Bluish Gray | **50** | [4211573.stl](4211573.stl) |  |
| 109 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/6173127.png" width="46"> | `6173127` | Light Bluish Gray | **35** | [6173127.stl](6173127.stl) |  |
| 110 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4650645.png" width="46"> | `4650645` | Light Bluish Gray | **34** | [4650645.stl](4650645.stl) |  |
| 111 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4211444.png" width="46"> | `4211444` | Light Bluish Gray | **31** | [4211444.stl](4211444.stl) |  |
| 112 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/6081987.png" width="46"> | `6081987` | Dark Bluish Gray | **18** | [6081987.stl](6081987.stl) |  |
| 113 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4211805.png" width="46"> | `4211805` | Light Bluish Gray | **7** | [4211805.stl](4211805.stl) |  |
| 114 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4211366.png" width="46"> | `4211366` | Light Bluish Gray | **6** | [4211366.stl](4211366.stl) |  |
| 115 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4522934.png" width="46"> | `4522934` | Light Bluish Gray | **4** | [4522934.stl](4522934.stl) |  |
| 116 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/4514846.png" width="46"> | `4514846` | Light Bluish Gray | **4** | [4514846.stl](4514846.stl) |  |
| 117 | **p.107** <br><sub>steps 145–149</sub> | <img src="print_order_thumbs/6195323.png" width="46"> | `6195323` | Light Bluish Gray | **2** | [6195323.stl](6195323.stl) |  |
| 118 | **p.109** <br><sub>step 151</sub> | <img src="print_order_thumbs/4211549.png" width="46"> | `4211549` | Light Bluish Gray | **27** | [4211549.stl](4211549.stl) |  |
| 119 | **p.109** <br><sub>step 151</sub> | <img src="print_order_thumbs/6102449.png" width="46"> | `6102449` | Light Bluish Gray | **4** | [6102449.stl](6102449.stl) |  |
| 120 | **p.109** <br><sub>step 151</sub> | <img src="print_order_thumbs/4113916.png" width="46"> | `4113916` | Tan | **2** | [4113916.stl](4113916.stl) |  |
| 121 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/6172383.png" width="46"> | `6172383` | Black | **7** | [6172383.stl](6172383.stl) |  |
| 122 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/6151688.png" width="46"> | `6151688` | Light Bluish Gray | **6** | [6151688.stl](6151688.stl) |  |
| 123 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/4213574.png" width="46"> | `4213574` | Dark Bluish Gray | **4** | [4213574.stl](4213574.stl) |  |
| 124 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/4504382.png" width="46"> | `4504382` | Black | **2** | [4504382.stl](4504382.stl) |  |
| 125 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/242026.png" width="46"> | `242026` | Black | **2** | [242026.stl](242026.stl) |  |
| 126 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/6195329.png" width="46"> | `6195329` | White | **2** | [6195329.stl](6195329.stl) |  |
| 127 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/4210700.png" width="46"> | `4210700` | Dark Bluish Gray | **2** | [4210700.stl](4210700.stl) |  |
| 128 | **p.110** <br><sub>step 152</sub> | <img src="print_order_thumbs/4157103.png" width="46"> | `4157103` | Orange | **2** | [4157103.stl](4157103.stl) | ⚠ |
| 129 | **p.111** <br><sub>step 153</sub> | <img src="print_order_thumbs/6146225.png" width="46"> | `6146225` | Dark Bluish Gray | **8** | [6146225.stl](6146225.stl) |  |
| 130 | **p.111** <br><sub>step 153</sub> | <img src="print_order_thumbs/6047220.png" width="46"> | `6047220` | White | **2** | [6047220.stl](6047220.stl) | ⚠ |
| 131 | **p.112** <br><sub>step 154</sub> | <img src="print_order_thumbs/4211748.png" width="46"> | `4211748` | Light Bluish Gray | **6** | [4211748.stl](4211748.stl) |  |
| 132 | **p.112** <br><sub>step 154</sub> | <img src="print_order_thumbs/6058091.png" width="46"> | `6058091` | Tan | **2** | [6058091.stl](6058091.stl) |  |
| 133 | **p.112** <br><sub>step 154</sub> | <img src="print_order_thumbs/243201.png" width="46"> | `243201` | White | **1** | [243201.stl](243201.stl) |  |
| 134 | **p.113** <br><sub>step 155</sub> | <img src="print_order_thumbs/4211413.png" width="46"> | `4211413` | Light Bluish Gray | **39** | [4211413.stl](4211413.stl) |  |
| 135 | **p.113** <br><sub>step 155</sub> | <img src="print_order_thumbs/6126082.png" width="46"> | `6126082` | Light Bluish Gray | **12** | [6126082.stl](6126082.stl) |  |
| 136 | **p.113** <br><sub>step 155</sub> | <img src="print_order_thumbs/4218696.png" width="46"> | `4218696` | Dark Bluish Gray | **4** | [4218696.stl](4218696.stl) |  |
| 137 | **p.114** <br><sub>step 156</sub> | <img src="print_order_thumbs/4650260.png" width="46"> | `4650260` | Light Bluish Gray | **30** | [4650260.stl](4650260.stl) |  |
| 138 | **p.114** <br><sub>step 156</sub> | <img src="print_order_thumbs/4548180.png" width="46"> | `4548180` | Black | **6** | [4548180.stl](4548180.stl) |  |
| 139 | **p.115** <br><sub>steps 157–162</sub> | <img src="print_order_thumbs/4211350.png" width="46"> | `4211350` | Light Bluish Gray | **20** | [4211350.stl](4211350.stl) |  |
| 140 | **p.115** <br><sub>steps 157–162</sub> | <img src="print_order_thumbs/4560184.png" width="46"> | `4560184` | Dark Bluish Gray | **7** | [4560184.stl](4560184.stl) |  |
| 141 | **p.115** <br><sub>steps 157–162</sub> | <img src="print_order_thumbs/4211640.png" width="46"> | `4211640` | Light Bluish Gray | **4** | [4211640.stl](4211640.stl) |  |
| 142 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211001.png" width="46"> | `4211001` | Dark Bluish Gray | **72** | [4211001.stl](4211001.stl) |  |
| 143 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211837.png" width="46"> | `4211837` | Light Bluish Gray | **62** | [4211837.stl](4211837.stl) |  |
| 144 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/6093527.png" width="46"> | `6093527` | Light Bluish Gray | **58** | [6093527.stl](6093527.stl) |  |
| 145 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4579294.png" width="46"> | `4579294` | Light Bluish Gray | **32** | [4579294.stl](4579294.stl) |  |
| 146 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/6035540.png" width="46"> | `6035540` | Dark Tan | **26** | [6035540.stl](6035540.stl) |  |
| 147 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211404.png" width="46"> | `4211404` | Light Bluish Gray | **15** | [4211404.stl](4211404.stl) |  |
| 148 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211520.png" width="46"> | `4211520` | Light Bluish Gray | **15** | [4211520.stl](4211520.stl) |  |
| 149 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4543086.png" width="46"> | `4543086` | Dark Bluish Gray | **13** | [4543086.stl](4543086.stl) |  |
| 150 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4598769.png" width="46"> | `4598769` | Dark Bluish Gray | **10** | [4598769.stl](4598769.stl) |  |
| 151 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4160560.png" width="46"> | `4160560` | Light Bluish Gray | **9** | [4160560.stl](4160560.stl) |  |
| 152 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4556158.png" width="46"> | `4556158` | Black | **6** | [4556158.stl](4556158.stl) | ⚠⚠ |
| 153 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211408.png" width="46"> | `4211408` | Light Bluish Gray | **6** | [4211408.stl](4211408.stl) |  |
| 154 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211522.png" width="46"> | `4211522` | Light Bluish Gray | **5** | [4211522.stl](4211522.stl) |  |
| 155 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211733.png" width="46"> | `4211733` | Light Bluish Gray | **4** | [4211733.stl](4211733.stl) |  |
| 156 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4293831.png" width="46"> | `4293831` | Light Bluish Gray | **2** | [4293831.stl](4293831.stl) |  |
| 157 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4211402.png" width="46"> | `4211402` | Light Bluish Gray | **2** | [4211402.stl](4211402.stl) |  |
| 158 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/4616711.png" width="46"> | `4616711` | Dark Tan | **1** | [4616711.stl](4616711.stl) |  |
| 159 | **p.116** <br><sub>steps 163–166</sub> | <img src="print_order_thumbs/6045718.png" width="46"> | `6045718` | Light Bluish Gray | **1** | [6045718.stl](6045718.stl) |  |
| 160 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/6079461.png" width="46"> | `6079461` | Light Bluish Gray | **37** | [6079461.stl](6079461.stl) |  |
| 161 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4211425.png" width="46"> | `4211425` | Light Bluish Gray | **35** | [4211425.stl](4211425.stl) |  |
| 162 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4211838.png" width="46"> | `4211838` | Light Bluish Gray | **30** | [4211838.stl](4211838.stl) |  |
| 163 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4560183.png" width="46"> | `4560183` | Light Bluish Gray | **22** | [4560183.stl](4560183.stl) |  |
| 164 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4107081.png" width="46"> | `4107081` | Dark Bluish Gray | **6** | [4107081.stl](4107081.stl) |  |
| 165 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4539102.png" width="46"> | `4539102` | Dark Red | **4** | [4539102.stl](4539102.stl) | ⚠ |
| 166 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/6206250.png" width="46"> | `6206250` | Dark Red | **4** | [6206250.stl](6206250.stl) | ⚠ |
| 167 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/6005331.png" width="46"> | `6005331` | Dark Bluish Gray | **3** | [6005331.stl](6005331.stl) |  |
| 168 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4211836.png" width="46"> | `4211836` | Light Bluish Gray | **2** | [4211836.stl](4211836.stl) |  |
| 169 | **p.117** <br><sub>steps 167–170</sub> | <img src="print_order_thumbs/4198367.png" width="46"> | `4198367` | Black | **1** | [4198367.stl](4198367.stl) |  |
| 170 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/4211713.png" width="46"> | `4211713` | Light Bluish Gray | **12** | [4211713.stl](4211713.stl) |  |
| 171 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6123815.png" width="46"> | `6123815` | Light Bluish Gray | **5** | [6123815.stl](6123815.stl) |  |
| 172 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6132157.png" width="46"> | `6132157` | Dark Blue | **5** | [6132157.stl](6132157.stl) |  |
| 173 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/4495933.png" width="46"> | `4495933` | Red | **4** | [4495933.stl](4495933.stl) |  |
| 174 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6055519.png" width="46"> | `6055519` | Light Bluish Gray | **4** | [6055519.stl](6055519.stl) |  |
| 175 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6135014.png" width="46"> | `6135014` | Dark Bluish Gray | **2** | [6135014.stl](6135014.stl) | ⚠⚠ |
| 176 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6093525.png" width="46"> | `6093525` | Black | **1** | [6093525.stl](6093525.stl) |  |
| 177 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/6001494.png" width="46"> | `6001494` | Black | **1** | [6001494.stl](6001494.stl) |  |
| 178 | **p.118** <br><sub>steps 171–173</sub> | <img src="print_order_thumbs/4140801.png" width="46"> | `4140801` | Black | **1** | [4140801.stl](4140801.stl) |  |
| 179 | **p.120** <br><sub>steps 175–179</sub> | <img src="print_order_thumbs/6015347.png" width="46"> | `6015347` | Light Bluish Gray | **13** | [6015347.stl](6015347.stl) |  |
| 180 | **p.120** <br><sub>steps 175–179</sub> | <img src="print_order_thumbs/4211407.png" width="46"> | `4211407` | Light Bluish Gray | **6** | [4211407.stl](4211407.stl) |  |
| 181 | **p.120** <br><sub>steps 175–179</sub> | <img src="print_order_thumbs/6031821.png" width="46"> | `6031821` | Dark Bluish Gray | **1** | [6031821.stl](6031821.stl) |  |
| 182 | **p.120** <br><sub>steps 175–179</sub> | <img src="print_order_thumbs/4211405.png" width="46"> | `4211405` | Light Bluish Gray | **1** | [4211405.stl](4211405.stl) |  |
| 183 | **p.120** <br><sub>steps 175–179</sub> | <img src="print_order_thumbs/4211400.png" width="46"> | `4211400` | Light Bluish Gray | **1** | [4211400.stl](4211400.stl) |  |
| 184 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4541618.png" width="46"> | `4541618` | Dark Bluish Gray | **22** | [4541618.stl](4541618.stl) |  |
| 185 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4211399.png" width="46"> | `4211399` | Light Bluish Gray | **15** | [4211399.stl](4211399.stl) |  |
| 186 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/6071299.png" width="46"> | `6071299` | Light Bluish Gray | **15** | [6071299.stl](6071299.stl) |  |
| 187 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4211394.png" width="46"> | `4211394` | Light Bluish Gray | **15** | [4211394.stl](4211394.stl) |  |
| 188 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4218749.png" width="46"> | `4218749` | Tan | **7** | [4218749.stl](4218749.stl) |  |
| 189 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4162443.png" width="46"> | `4162443` | Black | **6** | [4162443.stl](4162443.stl) |  |
| 190 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4211122.png" width="46"> | `4211122` | Dark Bluish Gray | **5** | [4211122.stl](4211122.stl) |  |
| 191 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4585429.png" width="46"> | `4585429` | Light Bluish Gray | **4** | [4585429.stl](4585429.stl) |  |
| 192 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4211494.png" width="46"> | `4211494` | Light Bluish Gray | **4** | [4211494.stl](4211494.stl) |  |
| 193 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4211129.png" width="46"> | `4211129` | Dark Bluish Gray | **4** | [4211129.stl](4211129.stl) |  |
| 194 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/306926.png" width="46"> | `306926` | Black | **3** | [306926.stl](306926.stl) |  |
| 195 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/300126.png" width="46"> | `300126` | Black | **3** | [300126.stl](300126.stl) |  |
| 196 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/4560182.png" width="46"> | `4560182` | Black | **1** | [4560182.stl](4560182.stl) |  |
| 197 | **p.121** <br><sub>steps 180–182</sub> | <img src="print_order_thumbs/301026.png" width="46"> | `301026` | Black | **1** | [301026.stl](301026.stl) |  |
| 198 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4211398.png" width="46"> | `4211398` | Light Bluish Gray | **73** | [4211398.stl](4211398.stl) |  |
| 199 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4211044.png" width="46"> | `4211044` | Dark Bluish Gray | **38** | [4211044.stl](4211044.stl) | ⚠ |
| 200 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4624086.png" width="46"> | `4624086` | Tan | **29** | [4624086.stl](4624086.stl) |  |
| 201 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4211383.png" width="46"> | `4211383` | Light Bluish Gray | **26** | [4211383.stl](4211383.stl) |  |
| 202 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/6015344.png" width="46"> | `6015344` | Light Bluish Gray | **16** | [6015344.stl](6015344.stl) | ⚠ |
| 203 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4211055.png" width="46"> | `4211055` | Dark Bluish Gray | **15** | [4211055.stl](4211055.stl) |  |
| 204 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4210635.png" width="46"> | `4210635` | Dark Bluish Gray | **13** | [4210635.stl](4210635.stl) |  |
| 205 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4611702.png" width="46"> | `4611702` | Light Bluish Gray | **8** | [4611702.stl](4611702.stl) |  |
| 206 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4527174.png" width="46"> | `4527174` | Light Bluish Gray | **3** | [4527174.stl](4527174.stl) |  |
| 207 | **p.122** <br><sub>steps 183–186</sub> | <img src="print_order_thumbs/4129996.png" width="46"> | `4129996` | Tan | **1** | [4129996.stl](4129996.stl) |  |
| 208 | **p.123** <br><sub>steps 187–188</sub> | <img src="print_order_thumbs/4211414.png" width="46"> | `4211414` | Light Bluish Gray | **69** | [4211414.stl](4211414.stl) |  |
| 209 | **p.123** <br><sub>steps 187–188</sub> | <img src="print_order_thumbs/4619636.png" width="46"> | `4619636` | Dark Bluish Gray | **32** | [4619636.stl](4619636.stl) |  |
| 210 | **p.123** <br><sub>steps 187–188</sub> | <img src="print_order_thumbs/4568637.png" width="46"> | `4568637` | Light Bluish Gray | **20** | [4568637.stl](4568637.stl) |  |
| 211 | **p.123** <br><sub>steps 187–188</sub> | <img src="print_order_thumbs/4211440.png" width="46"> | `4211440` | Light Bluish Gray | **16** | [4211440.stl](4211440.stl) | ⚠ |
| 212 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/4211415.png" width="46"> | `4211415` | Light Bluish Gray | **53** | [4211415.stl](4211415.stl) | ⚠ |
| 213 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/6066097.png" width="46"> | `6066097` | Light Bluish Gray | **22** | [6066097.stl](6066097.stl) |  |
| 214 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/4633691.png" width="46"> | `4633691` | White | **21** | [4633691.stl](4633691.stl) | ⚠ |
| 215 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/6132886.png" width="46"> | `6132886` | Light Bluish Gray | **10** | [6132886.stl](6132886.stl) |  |
| 216 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/307001.png" width="46"> | `307001` | White | **1** | [307001.stl](307001.stl) | ⚠⚠ |
| 217 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/300501.png" width="46"> | `300501` | White | **1** | [300501.stl](300501.stl) | ⚠ |
| 218 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/368026.png" width="46"> | `368026` | Black | **1** | [368026.stl](368026.stl) | ⚠ |
| 219 | **p.124** <br><sub>steps 189–191</sub> | <img src="print_order_thumbs/4540203.png" width="46"> | `4540203` | Light Bluish Gray | **1** | [4540203.stl](4540203.stl) | ⚠ |
| 220 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/6003379.png" width="46"> | `6003379` | Dark Tan | **3** | [6003379.stl](6003379.stl) |  |
| 221 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/302426.png" width="46"> | `302426` | Black | **2** | [302426.stl](302426.stl) |  |
| 222 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/6102774.png" width="46"> | `6102774` | Dark Bluish Gray | **2** | [6102774.stl](6102774.stl) |  |
| 223 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/6047276.png" width="46"> | `6047276` | Black | **1** | [6047276.stl](6047276.stl) |  |
| 224 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/4140588.png" width="46"> | `4140588` | Black | **1** | [4140588.stl](4140588.stl) |  |
| 225 | **p.125** <br><sub>steps 192–193</sub> | <img src="print_order_thumbs/4581225.png" width="46"> | `4581225` | Dark Bluish Gray | **1** | [4581225.stl](4581225.stl) |  |
| 226 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4529240.png" width="46"> | `4529240` | Dark Bluish Gray | **20** | [4529240.stl](4529240.stl) |  |
| 227 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4657366.png" width="46"> | `4657366` | Light Bluish Gray | **9** | [4657366.stl](4657366.stl) |  |
| 228 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4211637.png" width="46"> | `4211637` | Light Bluish Gray | **8** | [4211637.stl](4211637.stl) |  |
| 229 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4215513.png" width="46"> | `4215513` | Light Bluish Gray | **5** | [4215513.stl](4215513.stl) |  |
| 230 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/6008715.png" width="46"> | `6008715` | Dark Bluish Gray | **3** | [6008715.stl](6008715.stl) |  |
| 231 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4597901.png" width="46"> | `4597901` | Light Bluish Gray | **2** | [4597901.stl](4597901.stl) |  |
| 232 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/4630107.png" width="46"> | `4630107` | Light Bluish Gray | **1** | [4630107.stl](4630107.stl) |  |
| 233 | **p.126** <br><sub>steps 194–196</sub> | <img src="print_order_thumbs/6181755.png" width="46"> | `6181755` | Light Bluish Gray | **1** | [6181755.stl](6181755.stl) |  |
| 234 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/403226.png" width="46"> | `403226` | Black | **5** | [403226.stl](403226.stl) |  |
| 235 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/4211526.png" width="46"> | `4211526` | Light Bluish Gray | **5** | [4211526.stl](4211526.stl) |  |
| 236 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/4211475.png" width="46"> | `4211475` | Light Bluish Gray | **4** | [4211475.stl](4211475.stl) |  |
| 237 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/4210788.png" width="46"> | `4210788` | Dark Bluish Gray | **4** | [4210788.stl](4210788.stl) |  |
| 238 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/403224.png" width="46"> | `403224` | Yellow | **2** | [403224.stl](403224.stl) |  |
| 239 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/403221.png" width="46"> | `403221` | Red | **2** | [403221.stl](403221.stl) |  |
| 240 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/6179186.png" width="46"> | `6179186` | Light Bluish Gray | **2** | [6179186.stl](6179186.stl) |  |
| 241 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/6078985.png" width="46"> | `6078985` | Light Bluish Gray | **2** | [6078985.stl](6078985.stl) |  |
| 242 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/6052200.png" width="46"> | `6052200` | Light Bluish Gray | **2** | [6052200.stl](6052200.stl) |  |
| 243 | **p.127** <br><sub>step 197</sub> | <img src="print_order_thumbs/4290149.png" width="46"> | `4290149` | Dark Bluish Gray | **1** | [4290149.stl](4290149.stl) |  |
| 244 | **p.128** <br><sub>steps 198–200</sub> | <img src="print_order_thumbs/4142865.png" width="46"> | `4142865` | Dark Red | **11** | [4142865.stl](4142865.stl) |  |
| 245 | **p.128** <br><sub>steps 198–200</sub> | <img src="print_order_thumbs/6196108.png" width="46"> | `6196108` | Black | **1** | [6196108.stl](6196108.stl) |  |
| 246 | **p.130** <br><sub>steps 202–204</sub> | <img src="print_order_thumbs/4256828.png" width="46"> | `4256828` | White | **50** | [4256828.stl](4256828.stl) |  |
| 247 | **p.130** <br><sub>steps 202–204</sub> | <img src="print_order_thumbs/4166618.png" width="46"> | `4166618` | Light Bluish Gray | **9** | [4166618.stl](4166618.stl) |  |
| 248 | **p.130** <br><sub>steps 202–204</sub> | <img src="print_order_thumbs/4211401.png" width="46"> | `4211401` | Light Bluish Gray | **8** | [4211401.stl](4211401.stl) |  |
| 249 | **p.130** <br><sub>steps 202–204</sub> | <img src="print_order_thumbs/4211474.png" width="46"> | `4211474` | Light Bluish Gray | **3** | [4211474.stl](4211474.stl) |  |
| 250 | **p.130** <br><sub>steps 202–204</sub> | <img src="print_order_thumbs/4509897.png" width="46"> | `4509897` | Tan | **1** | [4509897.stl](4509897.stl) |  |
| 251 | **p.131** <br><sub>steps 205–207</sub> | <img src="print_order_thumbs/4211481.png" width="46"> | `4211481` | Light Bluish Gray | **21** | [4211481.stl](4211481.stl) |  |
| 252 | **p.131** <br><sub>steps 205–207</sub> | <img src="print_order_thumbs/4211773.png" width="46"> | `4211773` | Light Bluish Gray | **12** | [4211773.stl](4211773.stl) |  |
| 253 | **p.131** <br><sub>steps 205–207</sub> | <img src="print_order_thumbs/4216250.png" width="46"> | `4216250` | Light Bluish Gray | **10** | [4216250.stl](4216250.stl) |  |
| 254 | **p.131** <br><sub>steps 205–207</sub> | <img src="print_order_thumbs/4509914.png" width="46"> | `4509914` | Light Bluish Gray | **6** | [4509914.stl](4509914.stl) |  |
| 255 | **p.131** <br><sub>steps 205–207</sub> | <img src="print_order_thumbs/4211409.png" width="46"> | `4211409` | Light Bluish Gray | **4** | [4211409.stl](4211409.stl) |  |
| 256 | **p.132** <br><sub>steps 208–210</sub> | <img src="print_order_thumbs/4211732.png" width="46"> | `4211732` | Light Bluish Gray | **22** | [4211732.stl](4211732.stl) |  |
| 257 | **p.132** <br><sub>steps 208–210</sub> | <img src="print_order_thumbs/4211735.png" width="46"> | `4211735` | Light Bluish Gray | **16** | [4211735.stl](4211735.stl) |  |
| 258 | **p.132** <br><sub>steps 208–210</sub> | <img src="print_order_thumbs/4211616.png" width="46"> | `4211616` | Light Bluish Gray | **13** | [4211616.stl](4211616.stl) |  |
| 259 | **p.132** <br><sub>steps 208–210</sub> | <img src="print_order_thumbs/4211881.png" width="46"> | `4211881` | Light Bluish Gray | **3** | [4211881.stl](4211881.stl) |  |
| 260 | **p.132** <br><sub>steps 208–210</sub> | <img src="print_order_thumbs/6013497.png" width="46"> | `6013497` | Light Bluish Gray | **2** | [6013497.stl](6013497.stl) |  |
| 261 | **p.133** <br><sub>step 211</sub> | <img src="print_order_thumbs/6144138.png" width="46"> | `6144138` | Light Bluish Gray | **9** | [6144138.stl](6144138.stl) |  |
| 262 | **p.136** <br><sub>steps 224–229</sub> | <img src="print_order_thumbs/4211114.png" width="46"> | `4211114` | White | **3** | [4211114.stl](4211114.stl) |  |
| 263 | **p.138** <br><sub>step 232</sub> | <img src="print_order_thumbs/6019724.png" width="46"> | `6019724` | Tan | **3** | [6019724.stl](6019724.stl) |  |
| 264 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6000606.png" width="46"> | `6000606` | Dark Bluish Gray | **25** | [6000606.stl](6000606.stl) |  |
| 265 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6071229.png" width="46"> | `6071229` | Light Bluish Gray | **15** | [6071229.stl](6071229.stl) |  |
| 266 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6093859.png" width="46"> | `6093859` | Light Bluish Gray | **12** | [6093859.stl](6093859.stl) |  |
| 267 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6117967.png" width="46"> | `6117967` | Light Bluish Gray | **5** | [6117967.stl](6117967.stl) |  |
| 268 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6028811.png" width="46"> | `6028811` | Light Bluish Gray | **3** | [6028811.stl](6028811.stl) |  |
| 269 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/302101.png" width="46"> | `302101` | White | **1** | [302101.stl](302101.stl) |  |
| 270 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6121725.png" width="46"> | `6121725` | Black | **1** | [6121725.stl](6121725.stl) | ⚠⚠ |
| 271 | **p.139** <br><sub>step 233</sub> | <img src="print_order_thumbs/6051511.png" width="46"> | `6051511` | White | **1** | [6051511.stl](6051511.stl) | ⚠⚠ |
| 272 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/241226.png" width="46"> | `241226` | Black | **102** | [241226.stl](241226.stl) |  |
| 273 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4521921.png" width="46"> | `4521921` | Light Bluish Gray | **46** | [4521921.stl](4521921.stl) |  |
| 274 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4251149.png" width="46"> | `4251149` | Light Bluish Gray | **20** | [4251149.stl](4251149.stl) |  |
| 275 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/6066102.png" width="46"> | `6066102` | Black | **16** | [6066102.stl](6066102.stl) |  |
| 276 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4211067.png" width="46"> | `4211067` | Dark Bluish Gray | **13** | [4211067.stl](4211067.stl) |  |
| 277 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4211039.png" width="46"> | `4211039` | Dark Bluish Gray | **5** | [4211039.stl](4211039.stl) |  |
| 278 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4211081.png" width="46"> | `4211081` | Dark Bluish Gray | **5** | [4211081.stl](4211081.stl) |  |
| 279 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4521512.png" width="46"> | `4521512` | Dark Bluish Gray | **2** | [4521512.stl](4521512.stl) |  |
| 280 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4210984.png" width="46"> | `4210984` | Dark Bluish Gray | **2** | [4210984.stl](4210984.stl) |  |
| 281 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4210967.png" width="46"> | `4210967` | Dark Bluish Gray | **2** | [4210967.stl](4210967.stl) |  |
| 282 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4566028.png" width="46"> | `4566028` | Dark Bluish Gray | **1** | [4566028.stl](4566028.stl) |  |
| 283 | **p.140** <br><sub>steps 234–240</sub> | <img src="print_order_thumbs/4261117.png" width="46"> | `4261117` | Dark Bluish Gray | **1** | [4261117.stl](4261117.stl) |  |
| 284 | **p.142** <br><sub>steps 242–247</sub> | <img src="print_order_thumbs/4540386.png" width="46"> | `4540386` | Dark Bluish Gray | **13** | [4540386.stl](4540386.stl) |  |
| 285 | **p.142** <br><sub>steps 242–247</sub> | <img src="print_order_thumbs/4210900.png" width="46"> | `4210900` | Dark Bluish Gray | **5** | [4210900.stl](4210900.stl) |  |
| 286 | **p.142** <br><sub>steps 242–247</sub> | <img src="print_order_thumbs/4210782.png" width="46"> | `4210782` | Dark Bluish Gray | **3** | [4210782.stl](4210782.stl) |  |
| 287 | **p.142** <br><sub>steps 242–247</sub> | <img src="print_order_thumbs/6063616.png" width="46"> | `6063616` | Dark Bluish Gray | **1** | [6063616.stl](6063616.stl) |  |
| 288 | **p.142** <br><sub>steps 242–247</sub> | <img src="print_order_thumbs/4290150.png" width="46"> | `4290150` | Dark Bluish Gray | **1** | [4290150.stl](4290150.stl) |  |
| 289 | **p.145** <br><sub>step 249</sub> | <img src="print_order_thumbs/6071226.png" width="46"> | `6071226` | Dark Bluish Gray | **139** | [6071226.stl](6071226.stl) |  |
| 290 | **p.145** <br><sub>step 249</sub> | <img src="print_order_thumbs/6116608.png" width="46"> | `6116608` | Light Bluish Gray | **6** | [6116608.stl](6116608.stl) |  |
| 291 | **p.145** <br><sub>step 249</sub> | <img src="print_order_thumbs/4275673.png" width="46"> | `4275673` | Light Bluish Gray | **1** | [4275673.stl](4275673.stl) |  |
| 292 | **p.147** <br><sub>steps 254–257</sub> | <img src="print_order_thumbs/4211428.png" width="46"> | `4211428` | Light Bluish Gray | **9** | [4211428.stl](4211428.stl) |  |
| 293 | **p.147** <br><sub>steps 254–257</sub> | <img src="print_order_thumbs/300326.png" width="46"> | `300326` | Black | **3** | [300326.stl](300326.stl) |  |
| 294 | **p.148** <br><sub>steps 258–261</sub> | <img src="print_order_thumbs/6177078.png" width="46"> | `6177078` | Light Bluish Gray | **13** | [6177078.stl](6177078.stl) |  |
| 295 | **p.148** <br><sub>steps 258–261</sub> | <img src="print_order_thumbs/362326.png" width="46"> | `362326` | Black | **11** | [362326.stl](362326.stl) |  |
| 296 | **p.148** <br><sub>steps 258–261</sub> | <img src="print_order_thumbs/6146220.png" width="46"> | `6146220` | Black | **2** | [6146220.stl](6146220.stl) |  |
| 297 | **p.148** <br><sub>steps 258–261</sub> | <img src="print_order_thumbs/4205760.png" width="46"> | `4205760` | Black | **1** | [4205760.stl](4205760.stl) | ⚠⚠ |
| 298 | **p.149** <br><sub>steps 262–263</sub> | <img src="print_order_thumbs/4211135.png" width="46"> | `4211135` | Dark Bluish Gray | **40** | [4211135.stl](4211135.stl) |  |
| 299 | **p.149** <br><sub>steps 262–263</sub> | <img src="print_order_thumbs/4210676.png" width="46"> | `4210676` | Dark Bluish Gray | **20** | [4210676.stl](4210676.stl) |  |
| 300 | **p.149** <br><sub>steps 262–263</sub> | <img src="print_order_thumbs/4267874.png" width="46"> | `4267874` | Dark Tan | **14** | [4267874.stl](4267874.stl) |  |
| 301 | **p.150** <br><sub>steps 264–266</sub> | <img src="print_order_thumbs/4211503.png" width="46"> | `4211503` | Light Bluish Gray | **29** | [4211503.stl](4211503.stl) |  |
| 302 | **p.150** <br><sub>steps 264–266</sub> | <img src="print_order_thumbs/6152814.png" width="46"> | `6152814` | Dark Bluish Gray | **4** | [6152814.stl](6152814.stl) |  |
| 303 | **p.150** <br><sub>steps 264–266</sub> | <img src="print_order_thumbs/4217436.png" width="46"> | `4217436` | White | **2** | [4217436.stl](4217436.stl) |  |
| 304 | **p.150** <br><sub>steps 264–266</sub> | <img src="print_order_thumbs/6126075.png" width="46"> | `6126075` | Dark Tan | **1** | [6126075.stl](6126075.stl) |  |
| 305 | **p.150** <br><sub>steps 264–266</sub> | <img src="print_order_thumbs/4593679.png" width="46"> | `4593679` | Light Bluish Gray | **1** | [4593679.stl](4593679.stl) |  |
| 306 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/6092111.png" width="46"> | `6092111` | Light Bluish Gray | **36** | [6092111.stl](6092111.stl) |  |
| 307 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/4210660.png" width="46"> | `4210660` | Dark Bluish Gray | **14** | [4210660.stl](4210660.stl) |  |
| 308 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/4223247.png" width="46"> | `4223247` | Black | **4** | [4223247.stl](4223247.stl) |  |
| 309 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/4211389.png" width="46"> | `4211389` | Light Bluish Gray | **4** | [4211389.stl](4211389.stl) |  |
| 310 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/4211664.png" width="46"> | `4211664` | Light Bluish Gray | **2** | [4211664.stl](4211664.stl) |  |
| 311 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/4528323.png" width="46"> | `4528323` | Dark Bluish Gray | **2** | [4528323.stl](4528323.stl) |  |
| 312 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/6119118.png" width="46"> | `6119118` | Dark Bluish Gray | **2** | [6119118.stl](6119118.stl) |  |
| 313 | **p.151** <br><sub>steps 267–274</sub> | <img src="print_order_thumbs/6195330.png" width="46"> | `6195330` | Light Bluish Gray | **1** | [6195330.stl](6195330.stl) |  |
| 314 | **p.152** <br><sub>steps 275–276</sub> | <img src="print_order_thumbs/6088585.png" width="46"> | `6088585` | Light Bluish Gray | **5** | [6088585.stl](6088585.stl) |  |
| 315 | **p.152** <br><sub>steps 275–276</sub> | <img src="print_order_thumbs/459926.png" width="46"> | `459926` | Black | **4** | [459926.stl](459926.stl) |  |
| 316 | **p.152** <br><sub>steps 275–276</sub> | <img src="print_order_thumbs/4541191.png" width="46"> | `4541191` | Dark Bluish Gray | **2** | [4541191.stl](4541191.stl) |  |
| 317 | **p.152** <br><sub>steps 275–276</sub> | <img src="print_order_thumbs/303726.png" width="46"> | `303726` | Black | **1** | [303726.stl](303726.stl) |  |
| 318 | **p.153** <br><sub>steps 277–278</sub> | <img src="print_order_thumbs/6089119.png" width="46"> | `6089119` | Black | **21** | [6089119.stl](6089119.stl) |  |
| 319 | **p.153** <br><sub>steps 277–278</sub> | <img src="print_order_thumbs/4667578.png" width="46"> | `4667578` | Light Bluish Gray | **2** | [4667578.stl](4667578.stl) |  |
| 320 | **p.153** <br><sub>steps 277–278</sub> | <img src="print_order_thumbs/4210651.png" width="46"> | `4210651` | Dark Bluish Gray | **2** | [4210651.stl](4210651.stl) |  |
| 321 | **p.153** <br><sub>steps 277–278</sub> | <img src="print_order_thumbs/4495931.png" width="46"> | `4495931` | Dark Bluish Gray | **2** | [4495931.stl](4495931.stl) |  |
| 322 | **p.153** <br><sub>steps 277–278</sub> | <img src="print_order_thumbs/4511007.png" width="46"> | `4511007` | Light Bluish Gray | **1** | [4511007.stl](4511007.stl) |  |
| 323 | **p.154** <br><sub>steps 279–280</sub> | <img src="print_order_thumbs/4211508.png" width="46"> | `4211508` | Light Bluish Gray | **6** | [4211508.stl](4211508.stl) |  |
| 324 | **p.159** <br><sub>step 285</sub> | <img src="print_order_thumbs/6191556.png" width="46"> | `6191556` | Light Bluish Gray | **8** | [6191556.stl](6191556.stl) |  |
| 325 | **p.159** <br><sub>step 285</sub> | <img src="print_order_thumbs/6112684.png" width="46"> | `6112684` | Light Bluish Gray | **1** | [6112684.stl](6112684.stl) |  |
| 326 | **p.163** <br><sub>steps 293–296</sub> | <img src="print_order_thumbs/4211617.png" width="46"> | `4211617` | Light Bluish Gray | **10** | [4211617.stl](4211617.stl) |  |
| 327 | **p.165** <br><sub>steps 299–302</sub> | <img src="print_order_thumbs/4211046.png" width="46"> | `4211046` | Dark Bluish Gray | **12** | [4211046.stl](4211046.stl) |  |
| 328 | **p.165** <br><sub>steps 299–302</sub> | <img src="print_order_thumbs/6030980.png" width="46"> | `6030980` | Tan | **4** | [6030980.stl](6030980.stl) |  |
| 329 | **p.165** <br><sub>steps 299–302</sub> | <img src="print_order_thumbs/4535764.png" width="46"> | `4535764` | Light Bluish Gray | **4** | [4535764.stl](4535764.stl) |  |
| 330 | **p.166** <br><sub>steps 303–306</sub> | <img src="print_order_thumbs/4206482.png" width="46"> | `4206482` | White | **66** | [4206482.stl](4206482.stl) |  |
| 331 | **p.166** <br><sub>steps 303–306</sub> | <img src="print_order_thumbs/4211056.png" width="46"> | `4211056` | Dark Bluish Gray | **21** | [4211056.stl](4211056.stl) |  |
| 332 | **p.166** <br><sub>steps 303–306</sub> | <img src="print_order_thumbs/4595712.png" width="46"> | `4595712` | Dark Tan | **2** | [4595712.stl](4595712.stl) |  |
| 333 | **p.166** <br><sub>steps 303–306</sub> | <img src="print_order_thumbs/4211115.png" width="46"> | `4211115` | Dark Bluish Gray | **2** | [4211115.stl](4211115.stl) |  |
| 334 | **p.166** <br><sub>steps 303–306</sub> | <img src="print_order_thumbs/4595710.png" width="46"> | `4595710` | Dark Bluish Gray | **1** | [4595710.stl](4595710.stl) |  |
| 335 | **p.169** <br><sub>steps 312–315</sub> | <img src="print_order_thumbs/4211107.png" width="46"> | `4211107` | Dark Bluish Gray | **3** | [4211107.stl](4211107.stl) |  |
| 336 | **p.171** <br><sub>steps 317–319</sub> | <img src="print_order_thumbs/6081975.png" width="46"> | `6081975` | Light Bluish Gray | **17** | [6081975.stl](6081975.stl) |  |
| 337 | **p.171** <br><sub>steps 317–319</sub> | <img src="print_order_thumbs/4217562.png" width="46"> | `4217562` | Tan | **12** | [4217562.stl](4217562.stl) |  |
| 338 | **p.171** <br><sub>steps 317–319</sub> | <img src="print_order_thumbs/6190258.png" width="46"> | `6190258` | White | **6** | [6190258.stl](6190258.stl) |  |
| 339 | **p.171** <br><sub>steps 317–319</sub> | <img src="print_order_thumbs/6000650.png" width="46"> | `6000650` | Black | **2** | [6000650.stl](6000650.stl) | ⚠ |
| 340 | **p.172** <br><sub>steps 320–325</sub> | <img src="print_order_thumbs/4211053.png" width="46"> | `4211053` | Dark Bluish Gray | **22** | [4211053.stl](4211053.stl) |  |
| 341 | **p.172** <br><sub>steps 320–325</sub> | <img src="print_order_thumbs/4210815.png" width="46"> | `4210815` | Dark Bluish Gray | **2** | [4210815.stl](4210815.stl) |  |
| 342 | **p.175** <br><sub>steps 328–333</sub> | <img src="print_order_thumbs/4539071.png" width="46"> | `4539071` | Dark Red | **33** | [4539071.stl](4539071.stl) |  |
| 343 | **p.175** <br><sub>steps 328–333</sub> | <img src="print_order_thumbs/4211791.png" width="46"> | `4211791` | Light Bluish Gray | **31** | [4211791.stl](4211791.stl) |  |
| 344 | **p.175** <br><sub>steps 328–333</sub> | <img src="print_order_thumbs/6039176.png" width="46"> | `6039176` | Dark Bluish Gray | **14** | [6039176.stl](6039176.stl) |  |
| 345 | **p.175** <br><sub>steps 328–333</sub> | <img src="print_order_thumbs/4529727.png" width="46"> | `4529727` | Dark Bluish Gray | **8** | [4529727.stl](4529727.stl) |  |
| 346 | **p.175** <br><sub>steps 328–333</sub> | <img src="print_order_thumbs/4539090.png" width="46"> | `4539090` | Dark Red | **7** | [4539090.stl](4539090.stl) |  |
| 347 | **p.176** <br><sub>steps 334–337</sub> | <img src="print_order_thumbs/4282789.png" width="46"> | `4282789` | Light Bluish Gray | **40** | [4282789.stl](4282789.stl) |  |
| 348 | **p.176** <br><sub>steps 334–337</sub> | <img src="print_order_thumbs/4550170.png" width="46"> | `4550170` | Light Bluish Gray | **27** | [4550170.stl](4550170.stl) |  |
| 349 | **p.177** <br><sub>steps 338–341</sub> | <img src="print_order_thumbs/6168633.png" width="46"> | `6168633` | Light Bluish Gray | **33** | [6168633.stl](6168633.stl) |  |
| 350 | **p.177** <br><sub>steps 338–341</sub> | <img src="print_order_thumbs/4211614.png" width="46"> | `4211614` | Light Bluish Gray | **24** | [4211614.stl](4211614.stl) | ⚠ |
| 351 | **p.177** <br><sub>steps 338–341</sub> | <img src="print_order_thumbs/4632574.png" width="46"> | `4632574` | Dark Bluish Gray | **10** | [4632574.stl](4632574.stl) |  |
| 352 | **p.177** <br><sub>steps 338–341</sub> | <img src="print_order_thumbs/4611703.png" width="46"> | `4611703` | Dark Bluish Gray | **10** | [4611703.stl](4611703.stl) |  |
| 353 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/6015890.png" width="46"> | `6015890` | Dark Bluish Gray | **7** | [6015890.stl](6015890.stl) |  |
| 354 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/4211054.png" width="46"> | `4211054` | Dark Bluish Gray | **6** | [4211054.stl](4211054.stl) |  |
| 355 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/4278359.png" width="46"> | `4278359` | Light Bluish Gray | **5** | [4278359.stl](4278359.stl) |  |
| 356 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/4211105.png" width="46"> | `4211105` | Dark Bluish Gray | **3** | [4211105.stl](4211105.stl) |  |
| 357 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/303401.png" width="46"> | `303401` | White | **2** | [303401.stl](303401.stl) | ⚠⚠ |
| 358 | **p.178** <br><sub>steps 342–347</sub> | <img src="print_order_thumbs/4501853.png" width="46"> | `4501853` | White | **1** | [4501853.stl](4501853.stl) |  |
| 359 | **p.179** <br><sub>steps 348–351</sub> | <img src="print_order_thumbs/6015452.png" width="46"> | `6015452` | Dark Tan | **2** | [6015452.stl](6015452.stl) |  |
| 360 | **p.179** <br><sub>steps 348–351</sub> | <img src="print_order_thumbs/6002843.png" width="46"> | `6002843` | Dark Tan | **1** | [6002843.stl](6002843.stl) |  |
| 361 | **p.179** <br><sub>steps 348–351</sub> | <img src="print_order_thumbs/4210872.png" width="46"> | `4210872` | Dark Bluish Gray | **1** | [4210872.stl](4210872.stl) |  |
| 362 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4282786.png" width="46"> | `4282786` | Light Bluish Gray | **40** | [4282786.stl](4282786.stl) |  |
| 363 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4539097.png" width="46"> | `4539097` | Dark Red | **14** | [4539097.stl](4539097.stl) |  |
| 364 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4529728.png" width="46"> | `4529728` | Dark Bluish Gray | **8** | [4529728.stl](4529728.stl) |  |
| 365 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4539060.png" width="46"> | `4539060` | Dark Red | **6** | [4539060.stl](4539060.stl) |  |
| 366 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4550169.png" width="46"> | `4550169` | Dark Red | **3** | [4550169.stl](4550169.stl) | ⚠ |
| 367 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4539061.png" width="46"> | `4539061` | Dark Red | **1** | [4539061.stl](4539061.stl) |  |
| 368 | **p.180** <br><sub>steps 352–356</sub> | <img src="print_order_thumbs/4258273.png" width="46"> | `4258273` | Light Bluish Gray | **1** | [4258273.stl](4258273.stl) |  |
| 369 | **p.183** <br><sub>steps 362–368</sub> | <img src="print_order_thumbs/4120017.png" width="46"> | `4120017` | Black | **20** | [4120017.stl](4120017.stl) |  |
| 370 | **p.183** <br><sub>steps 362–368</sub> | <img src="print_order_thumbs/4210724.png" width="46"> | `4210724` | Dark Bluish Gray | **20** | [4210724.stl](4210724.stl) |  |
| 371 | **p.184** <br><sub>steps 369–374</sub> | <img src="print_order_thumbs/4211429.png" width="46"> | `4211429` | Light Bluish Gray | **23** | [4211429.stl](4211429.stl) |  |
| 372 | **p.184** <br><sub>steps 369–374</sub> | <img src="print_order_thumbs/4211644.png" width="46"> | `4211644` | Light Bluish Gray | **13** | [4211644.stl](4211644.stl) |  |
| 373 | **p.184** <br><sub>steps 369–374</sub> | <img src="print_order_thumbs/4211521.png" width="46"> | `4211521` | Light Bluish Gray | **9** | [4211521.stl](4211521.stl) |  |
| 374 | **p.184** <br><sub>steps 369–374</sub> | <img src="print_order_thumbs/4211450.png" width="46"> | `4211450` | Light Bluish Gray | **5** | [4211450.stl](4211450.stl) |  |
| 375 | **p.184** <br><sub>steps 369–374</sub> | <img src="print_order_thumbs/4261908.png" width="46"> | `4261908` | Dark Bluish Gray | **4** | [4261908.stl](4261908.stl) |  |
| 376 | **p.185** <br><sub>steps 375–378</sub> | <img src="print_order_thumbs/4265484.png" width="46"> | `4265484` | Black | **12** | [4265484.stl](4265484.stl) | ⚠ |
| 377 | **p.186** <br><sub>steps 379–387</sub> | <img src="print_order_thumbs/4211098.png" width="46"> | `4211098` | Dark Bluish Gray | **32** | [4211098.stl](4211098.stl) |  |
| 378 | **p.186** <br><sub>steps 379–387</sub> | <img src="print_order_thumbs/4598526.png" width="46"> | `4598526` | Light Bluish Gray | **18** | [4598526.stl](4598526.stl) |  |
| 379 | **p.186** <br><sub>steps 379–387</sub> | <img src="print_order_thumbs/4210639.png" width="46"> | `4210639` | Dark Bluish Gray | **6** | [4210639.stl](4210639.stl) |  |
| 380 | **p.187** <br><sub>steps 388–391</sub> | <img src="print_order_thumbs/6173004.png" width="46"> | `6173004` | Medium Azure | **6** | [6173004.stl](6173004.stl) |  |
| 381 | **p.191** <br><sub>step 395</sub> | <img src="print_order_thumbs/6172809.png" width="46"> | `6172809` | Light Bluish Gray | **2** | [6172809.stl](6172809.stl) |  |
| 382 | **p.192** <br><sub>step 396</sub> | <img src="print_order_thumbs/4509886.png" width="46"> | `4509886` | Light Bluish Gray | **10** | [4509886.stl](4509886.stl) |  |
| 383 | **p.192** <br><sub>step 396</sub> | <img src="print_order_thumbs/4118981.png" width="46"> | `4118981` | White | **6** | [4118981.stl](4118981.stl) | ⚠ |
| 384 | **p.192** <br><sub>step 396</sub> | <img src="print_order_thumbs/4211486.png" width="46"> | `4211486` | Light Bluish Gray | **4** | [4211486.stl](4211486.stl) |  |
| 385 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/4210633.png" width="46"> | `4210633` | Dark Bluish Gray | **56** | [4210633.stl](4210633.stl) |  |
| 386 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/4211133.png" width="46"> | `4211133` | Dark Bluish Gray | **10** | [4211133.stl](4211133.stl) |  |
| 387 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/3005741.png" width="46"> | `3005741` | Dark Red | **3** | [3005741.STL](3005741.STL) | ⚠⚠ |
| 388 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/3005748.png" width="46"> | `3005748` | Dark Green | **2** | [3005748.stl](3005748.stl) | ⚠⚠ |
| 389 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/4210882.png" width="46"> | `4210882` | Dark Bluish Gray | **2** | [4210882.stl](4210882.stl) |  |
| 390 | **p.194** <br><sub>steps 397–400</sub> | <img src="print_order_thumbs/6146462.png" width="46"> | `6146462` | Dark Tan | **1** | [6146462.stl](6146462.stl) |  |
| 391 | **p.196** <br><sub>steps 404–406</sub> | <img src="print_order_thumbs/6055172.png" width="46"> | `6055172` | Dark Tan | **38** | [6055172.stl](6055172.stl) |  |
| 392 | **p.196** <br><sub>steps 404–406</sub> | <img src="print_order_thumbs/4594238.png" width="46"> | `4594238` | Light Bluish Gray | **16** | [4594238.stl](4594238.stl) |  |
| 393 | **p.196** <br><sub>steps 404–406</sub> | <img src="print_order_thumbs/4579354.png" width="46"> | `4579354` | Dark Bluish Gray | **6** | [4579354.stl](4579354.stl) |  |
| 394 | **p.196** <br><sub>steps 404–406</sub> | <img src="print_order_thumbs/4210848.png" width="46"> | `4210848` | Dark Bluish Gray | **2** | [4210848.stl](4210848.stl) |  |
| 395 | **p.196** <br><sub>steps 404–406</sub> | <img src="print_order_thumbs/6044706.png" width="46"> | `6044706` | Light Bluish Gray | **1** | [6044706.stl](6044706.stl) |  |
| 396 | **p.197** <br><sub>steps 407–408</sub> | <img src="print_order_thumbs/6152107.png" width="46"> | `6152107` | Light Bluish Gray | **8** | [6152107.stl](6152107.stl) |  |
| 397 | **p.197** <br><sub>steps 407–408</sub> | <img src="print_order_thumbs/4644102.png" width="46"> | `4644102` | Light Bluish Gray | **3** | [4644102.stl](4644102.stl) |  |
| 398 | **p.198** <br><sub>steps 409–410</sub> | <img src="print_order_thumbs/4222047.png" width="46"> | `4222047` | Light Bluish Gray | **5** | [4222047.stl](4222047.stl) |  |
| 399 | **p.198** <br><sub>steps 409–410</sub> | <img src="print_order_thumbs/4211093.png" width="46"> | `4211093` | Dark Bluish Gray | **2** | [4211093.stl](4211093.stl) |  |
| 400 | **p.199** <br><sub>steps 411–412</sub> | <img src="print_order_thumbs/4211568.png" width="46"> | `4211568` | Light Bluish Gray | **33** | [4211568.stl](4211568.stl) |  |
| 401 | **p.199** <br><sub>steps 411–412</sub> | <img src="print_order_thumbs/4539062.png" width="46"> | `4539062` | Dark Red | **29** | [4539062.stl](4539062.stl) |  |
| 402 | **p.199** <br><sub>steps 411–412</sub> | <img src="print_order_thumbs/4657459.png" width="46"> | `4657459` | Light Bluish Gray | **6** | [4657459.stl](4657459.stl) |  |
| 403 | **p.199** <br><sub>steps 411–412</sub> | <img src="print_order_thumbs/4595836.png" width="46"> | `4595836` | Light Bluish Gray | **1** | [4595836.stl](4595836.stl) |  |
| 404 | **p.204** <br><sub>steps 426–427</sub> | <img src="print_order_thumbs/4210762.png" width="46"> | `4210762` | Dark Bluish Gray | **12** | [4210762.stl](4210762.stl) |  |
| 405 | **p.204** <br><sub>steps 426–427</sub> | <img src="print_order_thumbs/4211111.png" width="46"> | `4211111` | Dark Bluish Gray | **4** | [4211111.stl](4211111.stl) |  |
| 406 | **p.205** <br><sub>steps 428–431</sub> | <img src="print_order_thumbs/4107783.png" width="46"> | `4107783` | Black | **2** | [4107783.stl](4107783.stl) |  |
| 407 | **p.208** <br><sub>step 438</sub> | <img src="print_order_thumbs/4646864.png" width="46"> | `4646864` | Pink | **2** | [4646864.stl](4646864.stl) | ⚠⚠ |
| 408 | **p.211** <br><sub>steps 443–445</sub> | <img src="print_order_thumbs/4164133.png" width="46"> | `4164133` | Black | **2** | [4164133.stl](4164133.stl) | ⚠⚠ |
| 409 | **p.216** <br><sub>step 453</sub> | <img src="print_order_thumbs/4211002.png" width="46"> | `4211002` | Dark Bluish Gray | **8** | [4211002.stl](4211002.stl) |  |
| 410 | **p.216** <br><sub>step 453</sub> | <img src="print_order_thumbs/4211061.png" width="46"> | `4211061` | Dark Bluish Gray | **2** | [4211061.stl](4211061.stl) |  |
| 411 | **p.217** <br><sub>steps 454–455</sub> | <img src="print_order_thumbs/4211483.png" width="46"> | `4211483` | Light Bluish Gray | **30** | [4211483.stl](4211483.stl) | ⚠⚠ |
| 412 | **p.217** <br><sub>steps 454–455</sub> | <img src="print_order_thumbs/4211393.png" width="46"> | `4211393` | Light Bluish Gray | **2** | [4211393.stl](4211393.stl) |  |
| 413 | **p.226** <br><sub>steps 471–473</sub> | <img src="print_order_thumbs/6109751.png" width="46"> | `6109751` | Dark Tan | **4** | [6109751.stl](6109751.stl) |  |
| 414 | **p.226** <br><sub>steps 471–473</sub> | <img src="print_order_thumbs/4226358.png" width="46"> | `4226358` | Dark Bluish Gray | **1** | [4226358.stl](4226358.stl) |  |
| 415 | **p.227** <br><sub>steps 474–477</sub> | <img src="print_order_thumbs/4626904.png" width="46"> | `4626904` | Dark Tan | **35** | [4626904.stl](4626904.stl) |  |
| 416 | **p.227** <br><sub>steps 474–477</sub> | <img src="print_order_thumbs/6104805.png" width="46"> | `6104805` | White | **16** | [6104805.stl](6104805.stl) |  |
| 417 | **p.227** <br><sub>steps 474–477</sub> | <img src="print_order_thumbs/4549436.png" width="46"> | `4549436` | Dark Tan | **14** | [4549436.stl](4549436.stl) |  |
| 418 | **p.227** <br><sub>steps 474–477</sub> | <img src="print_order_thumbs/4211353.png" width="46"> | `4211353` | Light Bluish Gray | **8** | [4211353.stl](4211353.stl) |  |
| 419 | **p.227** <br><sub>steps 474–477</sub> | <img src="print_order_thumbs/4141630.png" width="46"> | `4141630` | Yellow | **6** | [4141630.stl](4141630.stl) |  |
| 420 | **p.228** <br><sub>steps 478–480</sub> | <img src="print_order_thumbs/302223.png" width="46"> | `302223` | Blue | **17** | [302223.stl](302223.stl) |  |
| 421 | **p.229** <br><sub>steps 481–485</sub> | <img src="print_order_thumbs/4211452.png" width="46"> | `4211452` | Light Bluish Gray | **49** | [4211452.stl](4211452.stl) |  |
| 422 | **p.229** <br><sub>steps 481–485</sub> | <img src="print_order_thumbs/383228.png" width="46"> | `383228` | Green | **8** | [383228.stl](383228.stl) |  |
| 423 | **p.229** <br><sub>steps 481–485</sub> | <img src="print_order_thumbs/244523.png" width="46"> | `244523` | Blue | **2** | [244523.stl](244523.stl) |  |
| 424 | **p.229** <br><sub>steps 481–485</sub> | <img src="print_order_thumbs/389523.png" width="46"> | `389523` | Blue | **2** | [389523.stl](389523.stl) |  |
| 425 | **p.231** <br><sub>steps 488–489</sub> | <img src="print_order_thumbs/4211794.png" width="46"> | `4211794` | Light Bluish Gray | **38** | [4211794.stl](4211794.stl) |  |
| 426 | **p.232** <br><sub>steps 490–491</sub> | <img src="print_order_thumbs/6151537.png" width="46"> | `6151537` | Dark Tan | **10** | [6151537.stl](6151537.stl) |  |
| 427 | **p.233** <br><sub>step 492</sub> | <img src="print_order_thumbs/6129340.png" width="46"> | `6129340` | Light Bluish Gray | **26** | [6129340.stl](6129340.stl) |  |
| 428 | **p.233** <br><sub>step 492</sub> | <img src="print_order_thumbs/4246957.png" width="46"> | `4246957` | Dark Tan | **3** | [4246957.stl](4246957.stl) |  |
| 429 | **p.234** <br><sub>step 493</sub> | <img src="print_order_thumbs/4201062.png" width="46"> | `4201062` | Tan | **9** | [4201062.stl](4201062.stl) |  |
| 430 | **p.244** <br><sub>steps 516–517</sub> | <img src="print_order_thumbs/4210678.png" width="46"> | `4210678` | Dark Bluish Gray | **3** | [4210678.stl](4210678.stl) |  |
| 431 | **p.249** <br><sub>step 524</sub> | <img src="print_order_thumbs/4211488.png" width="46"> | `4211488` | Light Bluish Gray | **15** | [4211488.stl](4211488.stl) |  |
| 432 | **p.254** <br><sub>steps 531–534</sub> | <img src="print_order_thumbs/4583862.png" width="46"> | `4583862` | Blue | **2** | [4583862.stl](4583862.stl) |  |
| 433 | **p.254** <br><sub>steps 531–534</sub> | <img src="print_order_thumbs/4160215.png" width="46"> | `4160215` | White | **2** | [4160215.stl](4160215.stl) | ⚠ |
| 434 | **p.254** <br><sub>steps 531–534</sub> | <img src="print_order_thumbs/4537551.png" width="46"> | `4537551` | Black | **1** | [4537551.stl](4537551.stl) | ⚠⚠ |
| 435 | **p.256** <br><sub>steps 539–544</sub> | <img src="print_order_thumbs/4646513.png" width="46"> | `4646513` | Light Bluish Gray | **4** | [4646513.stl](4646513.stl) |  |
| 436 | **p.256** <br><sub>steps 539–544</sub> | <img src="print_order_thumbs/4211064.png" width="46"> | `4211064` | Dark Bluish Gray | **2** | [4211064.stl](4211064.stl) |  |
| 437 | **p.263** <br><sub>steps 564–569</sub> | <img src="print_order_thumbs/6015356.png" width="46"> | `6015356` | Dark Bluish Gray | **1** | [6015356.stl](6015356.stl) |  |
| 438 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/6061024.png" width="46"> | `6061024` | White | **22** | [6061024.stl](6061024.stl) |  |
| 439 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/4118897.png" width="46"> | `4118897` | Dark Red | **8** | [4118897.stl](4118897.stl) |  |
| 440 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/4211473.png" width="46"> | `4211473` | Light Bluish Gray | **8** | [4211473.stl](4211473.stl) |  |
| 441 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/4519010.png" width="46"> | `4519010` | Yellow | **4** | [4519010.stl](4519010.stl) |  |
| 442 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/4159007.png" width="46"> | `4159007` | Orange | **4** | [4159007.stl](4159007.stl) |  |
| 443 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/6010686.png" width="46"> | `6010686` | Light Bluish Gray | **3** | [6010686.stl](6010686.stl) |  |
| 444 | **p.270** <br><sub>steps 590–592</sub> | <img src="print_order_thumbs/4158355.png" width="46"> | `4158355` | Orange | **2** | [4158355.stl](4158355.stl) |  |
| 445 | **p.271** <br><sub>step 593</sub> | <img src="print_order_thumbs/4199345.png" width="46"> | `4199345` | Yellow | **8** | [4199345.stl](4199345.stl) |  |
| 446 | **p.274** <br><sub>steps 603–605</sub> | <img src="print_order_thumbs/302023.png" width="46"> | `302023` | Blue | **2** | [302023.stl](302023.stl) |  |
| 447 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/4210892.png" width="46"> | `4210892` | Dark Bluish Gray | **14** | [4210892.stl](4210892.stl) |  |
| 448 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/4253815.png" width="46"> | `4253815` | Black | **8** | [4253815.stl](4253815.stl) |  |
| 449 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/6020193.png" width="46"> | `6020193` | Black | **6** | [6020193.stl](6020193.stl) |  |
| 450 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/4210636.png" width="46"> | `4210636` | Dark Bluish Gray | **5** | [4210636.stl](4210636.stl) |  |
| 451 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/4211095.png" width="46"> | `4211095` | Dark Bluish Gray | **4** | [4211095.stl](4211095.stl) |  |
| 452 | **p.276** <br><sub>steps 607–615</sub> | <img src="print_order_thumbs/4558209.png" width="46"> | `4558209` | Black | **2** | [4558209.stl](4558209.stl) |  |
| 453 | **p.280** <br><sub>steps 626–635</sub> | <img src="print_order_thumbs/4580437.png" width="46"> | `4580437` | Dark Bluish Gray | **1** | [4580437.stl](4580437.stl) |  |
| 454 | **p.282** <br><sub>steps 637–645</sub> | <img src="print_order_thumbs/4211128.png" width="46"> | `4211128` | Dark Bluish Gray | **1** | [4211128.stl](4211128.stl) |  |
| 455 | **p.284** <br><sub>steps 647–652</sub> | <img src="print_order_thumbs/302926.png" width="46"> | `302926` | Black | **2** | [302926.stl](302926.stl) |  |
| 456 | **p.284** <br><sub>steps 647–652</sub> | <img src="print_order_thumbs/4623236.png" width="46"> | `4623236` | Dark Bluish Gray | **2** | [4623236.stl](4623236.stl) |  |
| 457 | **p.284** <br><sub>steps 647–652</sub> | <img src="print_order_thumbs/4289542.png" width="46"> | `4289542` | Dark Bluish Gray | **1** | [4289542.stl](4289542.stl) |  |
| 458 | **p.287** <br><sub>steps 658–660</sub> | <img src="print_order_thumbs/6065824.png" width="46"> | `6065824` | Light Bluish Gray | **15** | [6065824.stl](6065824.stl) |  |
| 459 | **p.288** <br><sub>steps 661–663</sub> | <img src="print_order_thumbs/4585751.png" width="46"> | `4585751` | Dark Red | **4** | [4585751.stl](4585751.stl) |  |
| 460 | **p.289** <br><sub>steps 664–666</sub> | <img src="print_order_thumbs/6134378.png" width="46"> | `6134378` | Light Bluish Gray | **70** | [6134378.stl](6134378.stl) |  |
| 461 | **p.291** <br><sub>steps 672–674</sub> | <img src="print_order_thumbs/6028018.png" width="46"> | `6028018` | Dark Tan | **2** | [6028018.stl](6028018.stl) |  |
| 462 | **p.291** <br><sub>steps 672–674</sub> | <img src="print_order_thumbs/4648256.png" width="46"> | `4648256` | Dark Bluish Gray | **2** | [4648256.stl](4648256.stl) |  |
| 463 | **p.292** <br><sub>steps 675–678</sub> | <img src="print_order_thumbs/4211803.png" width="46"> | `4211803` | Light Bluish Gray | **8** | [4211803.stl](4211803.stl) |  |
| 464 | **p.293** <br><sub>steps 679–680</sub> | <img src="print_order_thumbs/4210997.png" width="46"> | `4210997` | Dark Bluish Gray | **4** | [4210997.stl](4210997.stl) | ⚠ |
| 465 | **p.299** <br><sub>steps 687–688</sub> | <img src="print_order_thumbs/4211502.png" width="46"> | `4211502` | Light Bluish Gray | **3** | [4211502.stl](4211502.stl) |  |
| 466 | **p.299** <br><sub>steps 687–688</sub> | <img src="print_order_thumbs/6192778.png" width="46"> | `6192778` | Black | **2** | [6192778.stl](6192778.stl) |  |
| 467 | **p.299** <br><sub>steps 687–688</sub> | <img src="print_order_thumbs/4496699.png" width="46"> | `4496699` | Dark Tan | **1** | [4496699.stl](4496699.stl) |  |
| 468 | **p.303** <br><sub>steps 697–699</sub> | <img src="print_order_thumbs/4539105.png" width="46"> | `4539105` | Dark Red | **4** | [4539105.stl](4539105.stl) |  |
| 469 | **p.303** <br><sub>steps 697–699</sub> | <img src="print_order_thumbs/6173167.png" width="46"> | `6173167` | Dark Red | **1** | [6173167.stl](6173167.stl) |  |
| 470 | **p.307** <br><sub>steps 710–712</sub> | <img src="print_order_thumbs/6028022.png" width="46"> | `6028022` | Dark Tan | **3** | [6028022.stl](6028022.stl) |  |
| 471 | **p.310** <br><sub>steps 717–718</sub> | <img src="print_order_thumbs/6071222.png" width="46"> | `6071222` | Dark Red | **4** | [6071222.stl](6071222.stl) |  |
| 472 | **p.310** <br><sub>steps 717–718</sub> | <img src="print_order_thumbs/6071274.png" width="46"> | `6071274` | Reddish Brown | **2** | [6071274.stl](6071274.stl) |  |
| 473 | **p.311** <br><sub>step 719</sub> | <img src="print_order_thumbs/6172811.png" width="46"> | `6172811` | Dark Bluish Gray | **6** | [6172811.stl](6172811.stl) |  |
| 474 | **p.317** <br><sub>step 726</sub> | <img src="print_order_thumbs/4211658.png" width="46"> | `4211658` | Light Bluish Gray | **10** | [4211658.stl](4211658.stl) |  |
| 475 | **p.317** <br><sub>step 726</sub> | <img src="print_order_thumbs/292626.png" width="46"> | `292626` | Black | **2** | [292626.stl](292626.stl) |  |
| 476 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/4211795.png" width="46"> | `4211795` | Light Bluish Gray | **12** | [4211795.stl](4211795.stl) |  |
| 477 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/6099736.png" width="46"> | `6099736` | Red | **8** | [6099736.stl](6099736.stl) |  |
| 478 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/4211096.png" width="46"> | `4211096` | Dark Bluish Gray | **8** | [4211096.stl](4211096.stl) | ⚠ |
| 479 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/4527945.png" width="46"> | `4527945` | White | **4** | [4527945.stl](4527945.stl) |  |
| 480 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/370923.png" width="46"> | `370923` | Blue | **2** | [370923.stl](370923.stl) |  |
| 481 | **p.319** <br><sub>steps 728–732</sub> | <img src="print_order_thumbs/416201.png" width="46"> | `416201` | White | **1** | [416201.stl](416201.stl) |  |
| 482 | **p.320** <br><sub>steps 733–741</sub> | <img src="print_order_thumbs/6058135.png" width="46"> | `6058135` | Medium Nougat | **6** | [6058135.stl](6058135.stl) |  |
| 483 | **p.320** <br><sub>steps 733–741</sub> | <img src="print_order_thumbs/6033353.png" width="46"> | `6033353` | Blue | **4** | [6033353.stl](6033353.stl) |  |
| 484 | **p.320** <br><sub>steps 733–741</sub> | <img src="print_order_thumbs/4211127.png" width="46"> | `4211127` | Dark Bluish Gray | **4** | [4211127.stl](4211127.stl) |  |
| 485 | **p.321** <br><sub>step 742</sub> | <img src="print_order_thumbs/4140806.png" width="46"> | `4140806` | Red | **20** | [4140806.stl](4140806.stl) |  |
| 486 | **p.321** <br><sub>step 742</sub> | <img src="print_order_thumbs/6147050.png" width="46"> | `6147050` | Black | **17** | [6147050.stl](6147050.stl) |  |
| 487 | **p.321** <br><sub>step 742</sub> | <img src="print_order_thumbs/4278422.png" width="46"> | `4278422` | Tan | **12** | [4278422.stl](4278422.stl) |  |
| 488 | **p.321** <br><sub>step 742</sub> | <img src="print_order_thumbs/4514843.png" width="46"> | `4514843` | Red | **4** | [4514843.stl](4514843.stl) |  |
| 489 | **p.324** <br><sub>steps 746–749</sub> | <img src="print_order_thumbs/4210658.png" width="46"> | `4210658` | Dark Bluish Gray | **7** | [4210658.stl](4210658.stl) |  |
| 490 | **p.324** <br><sub>steps 746–749</sub> | <img src="print_order_thumbs/4223767.png" width="46"> | `4223767` | Dark Bluish Gray | **6** | [4223767.stl](4223767.stl) |  |
| 491 | **p.324** <br><sub>steps 746–749</sub> | <img src="print_order_thumbs/6054858.png" width="46"> | `6054858` | White | **6** | [6054858.stl](6054858.stl) |  |
| 492 | **p.324** <br><sub>steps 746–749</sub> | <img src="print_order_thumbs/4211807.png" width="46"> | `4211807` | Light Bluish Gray | **2** | [4211807.stl](4211807.stl) |  |
| 493 | **p.325** <br><sub>steps 750–755</sub> | <img src="print_order_thumbs/4538007.png" width="46"> | `4538007` | Light Bluish Gray | **1** | [4538007.stl](4538007.stl) |  |
| 494 | **p.326** <br><sub>steps 756–758</sub> | <img src="print_order_thumbs/4509912.png" width="46"> | `4509912` | White | **2** | [4509912.stl](4509912.stl) | ⚠ |
| 495 | **p.327** <br><sub>steps 759–764</sub> | <img src="print_order_thumbs/4535739.png" width="46"> | `4535739` | Black | **2** | [4535739.stl](4535739.stl) | ⚠ |
| 496 | **p.332** <br><sub>steps 773–777</sub> | <img src="print_order_thumbs/6117972.png" width="46"> | `6117972` | Dark Bluish Gray | **16** | [6117972.stl](6117972.stl) |  |
| 497 | **p.332** <br><sub>steps 773–777</sub> | <img src="print_order_thumbs/4162465.png" width="46"> | `4162465` | Tan | **9** | [4162465.stl](4162465.stl) |  |
| 498 | **p.332** <br><sub>steps 773–777</sub> | <img src="print_order_thumbs/4211385.png" width="46"> | `4211385` | Light Bluish Gray | **4** | [4211385.stl](4211385.stl) |  |
| 499 | **p.332** <br><sub>steps 773–777</sub> | <img src="print_order_thumbs/4211085.png" width="46"> | `4211085` | Dark Bluish Gray | **2** | [4211085.stl](4211085.stl) |  |
| 500 | **p.333** <br><sub>step 778</sub> | <img src="print_order_thumbs/6042955.png" width="46"> | `6042955` | Dark Bluish Gray | **16** | [6042955.stl](6042955.stl) |  |
| 501 | **p.333** <br><sub>step 778</sub> | <img src="print_order_thumbs/6042950.png" width="46"> | `6042950` | Light Bluish Gray | **12** | [6042950.stl](6042950.stl) |  |
| 502 | **p.333** <br><sub>step 778</sub> | <img src="print_order_thumbs/4654577.png" width="46"> | `4654577` | Light Bluish Gray | **8** | [4654577.stl](4654577.stl) |  |
| 503 | **p.333** <br><sub>step 778</sub> | <img src="print_order_thumbs/4211106.png" width="46"> | `4211106` | Dark Bluish Gray | **5** | [4211106.stl](4211106.stl) |  |
| 504 | **p.333** <br><sub>step 778</sub> | <img src="print_order_thumbs/6036487.png" width="46"> | `6036487` | Tan | **4** | [6036487.stl](6036487.stl) |  |
| 505 | **p.334** <br><sub>steps 779–782</sub> | <img src="print_order_thumbs/6057986.png" width="46"> | `6057986` | Medium Nougat | **15** | [6057986.stl](6057986.stl) |  |
| 506 | **p.334** <br><sub>steps 779–782</sub> | <img src="print_order_thumbs/4654580.png" width="46"> | `4654580` | Light Bluish Gray | **13** | [4654580.stl](4654580.stl) | ⚠ |
| 507 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/4211045.png" width="46"> | `4211045` | Dark Bluish Gray | **11** | [4211045.stl](4211045.stl) |  |
| 508 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/6079722.png" width="46"> | `6079722` | Light Bluish Gray | **6** | [6079722.stl](6079722.stl) |  |
| 509 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/4590811.png" width="46"> | `4590811` | Dark Red | **4** | [4590811.stl](4590811.stl) | ⚠ |
| 510 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/6042953.png" width="46"> | `6042953` | Dark Red | **4** | [6042953.stl](6042953.stl) |  |
| 511 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/4650862.png" width="46"> | `4650862` | Dark Red | **4** | [4650862.stl](4650862.stl) |  |
| 512 | **p.335** <br><sub>steps 783–788</sub> | <img src="print_order_thumbs/4654582.png" width="46"> | `4654582` | Light Bluish Gray | **2** | [4654582.stl](4654582.stl) |  |
| 513 | **p.336** <br><sub>steps 789–796</sub> | <img src="print_order_thumbs/4211387.png" width="46"> | `4211387` | Light Bluish Gray | **4** | [4211387.stl](4211387.stl) |  |
| 514 | **p.337** <br><sub>steps 797–800</sub> | <img src="print_order_thumbs/6195331.png" width="46"> | `6195331` | Dark Bluish Gray | **2** | [6195331.stl](6195331.stl) |  |
| 515 | **p.339** <br><sub>steps 804–805</sub> | <img src="print_order_thumbs/4142822.png" width="46"> | `4142822` | Black | **4** | [4142822.stl](4142822.stl) |  |
| 516 | **p.339** <br><sub>steps 804–805</sub> | <img src="print_order_thumbs/6072627.png" width="46"> | `6072627` | Yellow | **2** | [6072627.stl](6072627.stl) |  |
| 517 | **p.340** <br><sub>steps 806–813</sub> | <img src="print_order_thumbs/6014615.png" width="46"> | `6014615` | Light Bluish Gray | **12** | [6014615.stl](6014615.stl) |  |
| 518 | **p.340** <br><sub>steps 806–813</sub> | <img src="print_order_thumbs/4211437.png" width="46"> | `4211437` | Light Bluish Gray | **4** | [4211437.stl](4211437.stl) | ⚠ |
| 519 | **p.340** <br><sub>steps 806–813</sub> | <img src="print_order_thumbs/6030235.png" width="46"> | `6030235` | Light Bluish Gray | **2** | [6030235.stl](6030235.stl) |  |
| 520 | **p.341** <br><sub>steps 814–818</sub> | <img src="print_order_thumbs/4514195.png" width="46"> | `4514195` | Light Bluish Gray | **24** | [4514195.stl](4514195.stl) |  |
| 521 | **p.341** <br><sub>steps 814–818</sub> | <img src="print_order_thumbs/4211553.png" width="46"> | `4211553` | Dark Bluish Gray | **6** | [4211553.stl](4211553.stl) |  |
| 522 | **p.345** <br><sub>steps 828–831</sub> | <img src="print_order_thumbs/6146234.png" width="46"> | `6146234` | Dark Tan | **10** | [6146234.stl](6146234.stl) |  |
| 523 | **p.345** <br><sub>steps 828–831</sub> | <img src="print_order_thumbs/6146223.png" width="46"> | `6146223` | Light Bluish Gray | **10** | [6146223.stl](6146223.stl) |  |
| 524 | **p.345** <br><sub>steps 828–831</sub> | <img src="print_order_thumbs/4507056.png" width="46"> | `4507056` | Light Bluish Gray | **4** | [4507056.stl](4507056.stl) |  |
| 525 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/6168647.png" width="46"> | `6168647` | Dark Bluish Gray | **26** | [6168647.stl](6168647.stl) |  |
| 526 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/300523.png" width="46"> | `300523` | Blue | **10** | [300523.stl](300523.stl) |  |
| 527 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/4535740.png" width="46"> | `4535740` | Yellow | **9** | [4535740.stl](4535740.stl) |  |
| 528 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/4118866.png" width="46"> | `4118866` | Tan | **4** | [4118866.stl](4118866.stl) |  |
| 529 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/370001.png" width="46"> | `370001` | White | **4** | [370001.stl](370001.stl) | ⚠⚠ |
| 530 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/4211512.png" width="46"> | `4211512` | Light Bluish Gray | **4** | [4211512.stl](4211512.stl) |  |
| 531 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/300901.png" width="46"> | `300901` | White | **3** | [300901.stl](300901.stl) |  |
| 532 | **p.346** <br><sub>steps 832–835</sub> | <img src="print_order_thumbs/6052204.png" width="46"> | `6052204` | Dark Bluish Gray | **3** | [6052204.stl](6052204.stl) |  |
| 533 | **p.347** <br><sub>steps 836–843</sub> | <img src="print_order_thumbs/389421.png" width="46"> | `389421` | Red | **4** | [389421.stl](389421.stl) |  |
| 534 | **p.349** <br><sub>steps 848–853</sub> | <img src="print_order_thumbs/6188400.png" width="46"> | `6188400` | White | **8** | [6188400.stl](6188400.stl) | ⚠ |
| 535 | **p.349** <br><sub>steps 848–853</sub> | <img src="print_order_thumbs/4631877.png" width="46"> | `4631877` | Red | **8** | [4631877.stl](4631877.stl) |  |
| 536 | **p.351** <br><sub>steps 859–864</sub> | <img src="print_order_thumbs/6190437.png" width="46"> | `6190437` | Dark Bluish Gray | **4** | [6190437.stl](6190437.stl) |  |
| 537 | **p.354** <br><sub>steps 870–873</sub> | <img src="print_order_thumbs/6132207.png" width="46"> | `6132207` | Light Bluish Gray | **66** | [6132207.stl](6132207.stl) |  |
| 538 | **p.354** <br><sub>steps 870–873</sub> | <img src="print_order_thumbs/6102357.png" width="46"> | `6102357` | Light Bluish Gray | **5** | [6102357.stl](6102357.stl) |  |
| 539 | **p.357** <br><sub>steps 883–886</sub> | <img src="print_order_thumbs/4550329.png" width="46"> | `4550329` | Dark Tan | **5** | [4550329.stl](4550329.stl) |  |
| 540 | **p.357** <br><sub>steps 883–886</sub> | <img src="print_order_thumbs/4211365.png" width="46"> | `4211365` | Light Bluish Gray | **5** | [4211365.stl](4211365.stl) |  |
| 541 | **p.357** <br><sub>steps 883–886</sub> | <img src="print_order_thumbs/6044729.png" width="46"> | `6044729` | Dark Bluish Gray | **5** | [6044729.stl](6044729.stl) |  |
| 542 | **p.361** <br><sub>steps 900–904</sub> | <img src="print_order_thumbs/6069164.png" width="46"> | `6069164` | Dark Bluish Gray | **5** | [6069164.stl](6069164.stl) |  |
| 543 | **p.363** <br><sub>steps 906–907</sub> | <img src="print_order_thumbs/4209006.png" width="46"> | `4209006` | Light Bluish Gray | **2** | [4209006.stl](4209006.stl) |  |
| 544 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/302226.png" width="46"> | `302226` | Black | **8** | [302226.stl](302226.stl) |  |
| 545 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/6100030.png" width="46"> | `6100030` | Dark Bluish Gray | **6** | [6100030.stl](6100030.stl) |  |
| 546 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/4211376.png" width="46"> | `4211376` | Light Bluish Gray | **2** | [4211376.stl](4211376.stl) |  |
| 547 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/6043639.png" width="46"> | `6043639` | Light Bluish Gray | **2** | [6043639.stl](6043639.stl) |  |
| 548 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/6146321.png" width="46"> | `6146321` | Dark Bluish Gray | **2** | [6146321.stl](6146321.stl) |  |
| 549 | **p.364** <br><sub>steps 908–911</sub> | <img src="print_order_thumbs/6192346.png" width="46"> | `6192346` | Black | **1** | [6192346.stl](6192346.stl) |  |
| 550 | **p.365** <br><sub>steps 912–914</sub> | <img src="print_order_thumbs/383226.png" width="46"> | `383226` | Black | **1** | [383226.stl](383226.stl) |  |
| 551 | **p.366** <br><sub>steps 915–917</sub> | <img src="print_order_thumbs/4124455.png" width="46"> | `4124455` | Tan | **4** | [4124455.stl](4124455.stl) |  |
| 552 | **p.366** <br><sub>steps 915–917</sub> | <img src="print_order_thumbs/6138067.png" width="46"> | `6138067` | Light Bluish Gray | **1** | [6138067.stl](6138067.stl) |  |
| 553 | **p.367** <br><sub>steps 918–920</sub> | <img src="print_order_thumbs/4567887.png" width="46"> | `4567887` | Dark Bluish Gray | **1** | [4567887.stl](4567887.stl) |  |
| 554 | **p.368** <br><sub>steps 921–923</sub> | <img src="print_order_thumbs/6163989.png" width="46"> | `6163989` | Light Bluish Gray | **32** | [6163989.stl](6163989.stl) |  |
| 555 | **p.369** <br><sub>steps 924–926</sub> | <img src="print_order_thumbs/4495934.png" width="46"> | `4495934` | Yellow | **1** | [4495934.stl](4495934.stl) |  |
| 556 | **p.371** <br><sub>steps 928–931</sub> | <img src="print_order_thumbs/303526.png" width="46"> | `303526` | Black | **2** | [303526.stl](303526.stl) |  |
| 557 | **p.373** <br><sub>steps 936–938</sub> | <img src="print_order_thumbs/4225733.png" width="46"> | `4225733` | Dark Bluish Gray | **3** | [4225733.stl](4225733.stl) |  |
| 558 | **p.373** <br><sub>steps 936–938</sub> | <img src="print_order_thumbs/4494475.png" width="46"> | `4494475` | Light Bluish Gray | **2** | [4494475.stl](4494475.stl) |  |
| 559 | **p.375** <br><sub>steps 941–942</sub> | <img src="print_order_thumbs/4640844.png" width="46"> | `4640844` | Light Bluish Gray | **1** | [4640844.stl](4640844.stl) | ⚠ |
| 560 | **p.376** <br><sub>steps 943–950</sub> | <img src="print_order_thumbs/4211361.png" width="46"> | `4211361` | Light Bluish Gray | **5** | [4211361.stl](4211361.stl) |  |
| 561 | **p.376** <br><sub>steps 943–950</sub> | <img src="print_order_thumbs/4521572.png" width="46"> | `4521572` | Dark Bluish Gray | **2** | [4521572.stl](4521572.stl) |  |
| 562 | **p.377** <br><sub>steps 951–953</sub> | <img src="print_order_thumbs/4666579.png" width="46"> | `4666579` | White | **6** | [4666579.stl](4666579.stl) |  |
| 563 | **p.377** <br><sub>steps 951–953</sub> | <img src="print_order_thumbs/4520320.png" width="46"> | `4520320` | Light Bluish Gray | **2** | [4520320.stl](4520320.stl) |  |
| 564 | **p.383** <br><sub>steps 974–976</sub> | <img src="print_order_thumbs/6008595.png" width="46"> | `6008595` | Dark Red | **2** | [6008595.stl](6008595.stl) |  |
| 565 | **p.386** <br><sub>steps 981–982</sub> | <img src="print_order_thumbs/4210869.png" width="46"> | `4210869` | Dark Bluish Gray | **4** | [4210869.stl](4210869.stl) |  |
| 566 | **p.386** <br><sub>steps 981–982</sub> | <img src="print_order_thumbs/4583299.png" width="46"> | `4583299` | Dark Red | **1** | [4583299.stl](4583299.stl) |  |
| 567 | **p.389** <br><sub>steps 991–994</sub> | <img src="print_order_thumbs/4539064.png" width="46"> | `4539064` | Dark Red | **1** | [4539064.stl](4539064.stl) |  |
| 568 | **p.389** <br><sub>steps 991–994</sub> | <img src="print_order_thumbs/4258275.png" width="46"> | `4258275` | Light Bluish Gray | **1** | [4258275.stl](4258275.stl) |  |
| 569 | **p.390** <br><sub>steps 995–998</sub> | <img src="print_order_thumbs/4278756.png" width="46"> | `4278756` | Light Bluish Gray | **2** | [4278756.stl](4278756.stl) | ⚠ |
| 570 | **p.395** <br><sub>steps 1012–1014</sub> | <img src="print_order_thumbs/6123814.png" width="46"> | `6123814` | Dark Bluish Gray | **2** | [6123814.stl](6123814.stl) |  |
| 571 | **p.400** <br><sub>steps 1030–1032</sub> | <img src="print_order_thumbs/4112982.png" width="46"> | `4112982` | Tan | **5** | [4112982.stl](4112982.stl) |  |
| 572 | **p.402** <br><sub>steps 1035–1038</sub> | <img src="print_order_thumbs/4521914.png" width="46"> | `4521914` | Dark Tan | **10** | [4521914.stl](4521914.stl) | ⚠ |
| 573 | **p.402** <br><sub>steps 1035–1038</sub> | <img src="print_order_thumbs/4211066.png" width="46"> | `4211066` | Dark Bluish Gray | **10** | [4211066.stl](4211066.stl) |  |
| 574 | **p.402** <br><sub>steps 1035–1038</sub> | <img src="print_order_thumbs/4124096.png" width="46"> | `4124096` | Dark Bluish Gray | **6** | [4124096.stl](4124096.stl) |  |
| 575 | **p.403** <br><sub>steps 1039–1040</sub> | <img src="print_order_thumbs/242023.png" width="46"> | `242023` | Blue | **2** | [242023.stl](242023.stl) |  |
| 576 | **p.403** <br><sub>steps 1039–1040</sub> | <img src="print_order_thumbs/303501.png" width="46"> | `303501` | White | **1** | [303501.stl](303501.stl) |  |
| 577 | **p.404** <br><sub>steps 1041–1043</sub> | <img src="print_order_thumbs/4210726.png" width="46"> | `4210726` | Dark Bluish Gray | **5** | [4210726.stl](4210726.stl) |  |
| 578 | **p.405** <br><sub>steps 1044–1046</sub> | <img src="print_order_thumbs/6074888.png" width="46"> | `6074888` | Light Bluish Gray | **1** | [6074888.stl](6074888.stl) |  |
| 579 | **p.405** <br><sub>steps 1044–1046</sub> | <img src="print_order_thumbs/6056296.png" width="46"> | `6056296` | Dark Bluish Gray | **1** | [6056296.stl](6056296.stl) |  |
| 580 | **p.405** <br><sub>steps 1044–1046</sub> | <img src="print_order_thumbs/6055313.png" width="46"> | `6055313` | Dark Bluish Gray | **1** | [6055313.stl](6055313.stl) |  |
| 581 | **p.409** <br><sub>steps 1061–1063</sub> | <img src="print_order_thumbs/4211470.png" width="46"> | `4211470` | Light Bluish Gray | **2** | [4211470.stl](4211470.stl) |  |
| 582 | **p.412** <br><sub>steps 1072–1075</sub> | <img src="print_order_thumbs/393826.png" width="46"> | `393826` | Black | **2** | [393826.stl](393826.stl) |  |
| 583 | **p.417** <br><sub>steps 1084–1089</sub> | <img src="print_order_thumbs/6123809.png" width="46"> | `6123809` | Light Bluish Gray | **18** | [6123809.stl](6123809.stl) |  |
| 584 | **p.417** <br><sub>steps 1084–1089</sub> | <img src="print_order_thumbs/4515374.png" width="46"> | `4515374` | Light Bluish Gray | **16** | [4515374.stl](4515374.stl) |  |
| 585 | **p.417** <br><sub>steps 1084–1089</sub> | <img src="print_order_thumbs/4113993.png" width="46"> | `4113993` | Tan | **4** | [4113993.stl](4113993.stl) |  |
| 586 | **p.417** <br><sub>steps 1084–1089</sub> | <img src="print_order_thumbs/302224.png" width="46"> | `302224` | Yellow | **4** | [302224.stl](302224.stl) |  |
| 587 | **p.418** <br><sub>steps 1090–1092</sub> | <img src="print_order_thumbs/6028813.png" width="46"> | `6028813` | Light Bluish Gray | **16** | [6028813.stl](6028813.stl) |  |
| 588 | **p.418** <br><sub>steps 1090–1092</sub> | <img src="print_order_thumbs/6132769.png" width="46"> | `6132769` | Tan | **8** | [6132769.stl](6132769.stl) |  |
| 589 | **p.418** <br><sub>steps 1090–1092</sub> | <img src="print_order_thumbs/4533772.png" width="46"> | `4533772` | Light Bluish Gray | **8** | [4533772.stl](4533772.stl) | ⚠ |
| 590 | **p.418** <br><sub>steps 1090–1092</sub> | <img src="print_order_thumbs/4617170.png" width="46"> | `4617170` | Light Bluish Gray | **8** | [4617170.stl](4617170.stl) | ⚠ |
| 591 | **p.418** <br><sub>steps 1090–1092</sub> | <img src="print_order_thumbs/300121.png" width="46"> | `300121` | Red | **4** | [300121.stl](300121.stl) |  |
| 592 | **p.419** <br><sub>steps 1093–1095</sub> | <img src="print_order_thumbs/4541544.png" width="46"> | `4541544` | Dark Red | **4** | [4541544.stl](4541544.stl) |  |
| 593 | **p.419** <br><sub>steps 1093–1095</sub> | <img src="print_order_thumbs/6028812.png" width="46"> | `6028812` | Light Bluish Gray | **4** | [6028812.stl](6028812.stl) |  |
| 594 | **p.420** <br><sub>steps 1096–1098</sub> | <img src="print_order_thumbs/4215472.png" width="46"> | `4215472` | Light Bluish Gray | **8** | [4215472.stl](4215472.stl) |  |
| 595 | **p.420** <br><sub>steps 1096–1098</sub> | <img src="print_order_thumbs/4258308.png" width="46"> | `4258308` | Light Bluish Gray | **4** | [4258308.stl](4258308.stl) |  |
| 596 | **p.422** <br><sub>step 1100</sub> | <img src="print_order_thumbs/4558957.png" width="46"> | `4558957` | Black | **1** | [4558957.stl](4558957.stl) |  |
| 597 | **p.426** <br><sub>steps 1115–1120</sub> | <img src="print_order_thumbs/6008593.png" width="46"> | `6008593` | Dark Red | **1** | [6008593.stl](6008593.stl) |  |
| 598 | **p.427** <br><sub>steps 1121–1124</sub> | <img src="print_order_thumbs/4183060.png" width="46"> | `4183060` | Black | **1** | [4183060.stl](4183060.stl) |  |
| 599 | **p.429** <br><sub>steps 1126–1134</sub> | <img src="print_order_thumbs/4212075.png" width="46"> | `4212075` | Dark Bluish Gray | **2** | [4212075.stl](4212075.stl) |  |
| 600 | **p.429** <br><sub>steps 1126–1134</sub> | <img src="print_order_thumbs/4243824.png" width="46"> | `4243824` | Tan | **1** | [4243824.stl](4243824.stl) |  |
| 601 | **p.429** <br><sub>steps 1126–1134</sub> | <img src="print_order_thumbs/4211195.png" width="46"> | `4211195` | Reddish Brown | **1** | [4211195.stl](4211195.stl) |  |
| 602 | **p.431** <br><sub>steps 1136–1141</sub> | <img src="print_order_thumbs/6439666.png" width="46"> | `6439666` | Light Bluish Gray | **1** | [6439666.stl](6439666.stl) |  |
| 603 | **p.433** <br><sub>steps 1142–1144</sub> | <img src="print_order_thumbs/6019987.png" width="46"> | `6019987` | Dark Bluish Gray | **3** | [6019987.stl](6019987.stl) |  |
| 604 | **p.433** <br><sub>steps 1142–1144</sub> | <img src="print_order_thumbs/301021.png" width="46"> | `301021` | Red | **2** | [301021.stl](301021.stl) |  |
| 605 | **p.433** <br><sub>steps 1142–1144</sub> | <img src="print_order_thumbs/300426.png" width="46"> | `300426` | Black | **1** | [300426.stl](300426.stl) |  |
| 606 | **p.433** <br><sub>steps 1142–1144</sub> | <img src="print_order_thumbs/6058177.png" width="46"> | `6058177` | White | **1** | [6058177.stl](6058177.stl) | ⚠⚠ |
| 607 | **p.433** <br><sub>steps 1142–1144</sub> | <img src="print_order_thumbs/4201235.png" width="46"> | `4201235` | Bright Light Blue | **1** | [4201235.stl](4201235.stl) |  |
| 608 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/6069000.png" width="46"> | `6069000` | Black | **7** | [6069000.stl](6069000.stl) |  |
| 609 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/4212363.png" width="46"> | `4212363` | Light Bluish Gray | **4** | [4212363.stl](4212363.stl) |  |
| 610 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/428626.png" width="46"> | `428626` | Black | **3** | [428626.stl](428626.stl) |  |
| 611 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/302401.png" width="46"> | `302401` | White | **2** | [302401.stl](302401.stl) | ⚠ |
| 612 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/4205004.png" width="46"> | `4205004` | Dark Blue | **2** | [4205004.stl](4205004.stl) |  |
| 613 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/4558953.png" width="46"> | `4558953` | Light Bluish Gray | **2** | [4558953.stl](4558953.stl) |  |
| 614 | **p.434** <br><sub>steps 1145–1148</sub> | <img src="print_order_thumbs/4121932.png" width="46"> | `4121932` | White | **1** | [4121932.stl](4121932.stl) | ⚠⚠ |
| 615 | **p.435** <br><sub>steps 1149–1150</sub> | <img src="print_order_thumbs/4569056.png" width="46"> | `4569056` | Red | **2** | [4569056.stl](4569056.stl) |  |
| 616 | **p.436** <br><sub>steps 1151–1159</sub> | <img src="print_order_thumbs/4246896.png" width="46"> | `4246896` | Dark Bluish Gray | **6** | [4246896.stl](4246896.stl) |  |
| 617 | **p.436** <br><sub>steps 1151–1159</sub> | <img src="print_order_thumbs/4211725.png" width="46"> | `4211725` | Light Bluish Gray | **3** | [4211725.stl](4211725.stl) |  |
| 618 | **p.436** <br><sub>steps 1151–1159</sub> | <img src="print_order_thumbs/4114689.png" width="46"> | `4114689` | Black | **1** | [4114689.stl](4114689.stl) |  |
| 619 | **p.438** <br><sub>steps 1163–1167</sub> | <img src="print_order_thumbs/366024.png" width="46"> | `366024` | Yellow | **1** | [366024.stl](366024.stl) |  |
| 620 | **p.440** <br><sub>steps 1171–1179</sub> | <img src="print_order_thumbs/4216945.png" width="46"> | `4216945` | Reddish Brown | **8** | [4216945.stl](4216945.stl) |  |
| 621 | **p.440** <br><sub>steps 1171–1179</sub> | <img src="print_order_thumbs/6102768.png" width="46"> | `6102768` | Yellow | **2** | [6102768.stl](6102768.stl) |  |
| 622 | **p.441** <br><sub>steps 1180–1182</sub> | <img src="print_order_thumbs/4181144.png" width="46"> | `4181144` | Black | **1** | [4181144.stl](4181144.stl) |  |
| 623 | **p.442** <br><sub>steps 1183–1185</sub> | <img src="print_order_thumbs/6405240.png" width="46"> | `6405240` | Light Bluish Gray | **1** | [6405240.stl](6405240.stl) |  |
| 624 | **p.443** <br><sub>steps 1186–1188</sub> | <img src="print_order_thumbs/4251163.png" width="46"> | `4251163` | Light Bluish Gray | **5** | [4251163.stl](4251163.stl) |  |
| 625 | **p.443** <br><sub>steps 1186–1188</sub> | <img src="print_order_thumbs/4167842.png" width="46"> | `4167842` | White | **2** | [4167842.STL](4167842.STL) |  |
| 626 | **p.443** <br><sub>steps 1186–1188</sub> | <img src="print_order_thumbs/6195333.png" width="46"> | `6195333` | Light Bluish Gray | **1** | [6195333.stl](6195333.stl) |  |
| 627 | **p.444** <br><sub>steps 1189–1193</sub> | <img src="print_order_thumbs/4211029.png" width="46"> | `4211029` | Dark Bluish Gray | **2** | [4211029.stl](4211029.stl) |  |
| 628 | **p.444** <br><sub>steps 1189–1193</sub> | <img src="print_order_thumbs/4587212.png" width="46"> | `4587212` | Dark Bluish Gray | **2** | [4587212.stl](4587212.stl) |  |
| 629 | **p.445** <br><sub>steps 1194–1198</sub> | <img src="print_order_thumbs/4541978.png" width="46"> | `4541978` | Light Bluish Gray | **1** | [4541978.stl](4541978.stl) |  |
| 630 | **p.446** <br><sub>steps 1199–1206</sub> | <img src="print_order_thumbs/4539481.png" width="46"> | `4539481` | Light Bluish Gray | **1** | [4539481.stl](4539481.stl) |  |
| 631 | **p.450** <br><sub>steps 1210–1217</sub> | <img src="print_order_thumbs/4535765.png" width="46"> | `4535765` | Black | **2** | [4535765.stl](4535765.stl) | ⚠⚠ |
| 632 | **p.450** <br><sub>steps 1210–1217</sub> | <img src="print_order_thumbs/4598528.png" width="46"> | `4598528` | Black | **1** | [4598528.stl](4598528.stl) |  |
| 633 | **p.451** <br><sub>steps 1218–1226</sub> | <img src="print_order_thumbs/4211051.png" width="46"> | `4211051` | Dark Bluish Gray | **6** | [4211051.stl](4211051.stl) |  |
| 634 | **p.451** <br><sub>steps 1218–1226</sub> | <img src="print_order_thumbs/6046903.png" width="46"> | `6046903` | Olive Green | **4** | [6046903.stl](6046903.stl) |  |
| 635 | **p.451** <br><sub>steps 1218–1226</sub> | <img src="print_order_thumbs/303921.png" width="46"> | `303921` | Red | **2** | [303921.stl](303921.stl) |  |
| 636 | **p.451** <br><sub>steps 1218–1226</sub> | <img src="print_order_thumbs/4180408.png" width="46"> | `4180408` | Light Bluish Gray | **1** | [4180408.stl](4180408.stl) |  |
| 637 | **p.451** <br><sub>steps 1218–1226</sub> | <img src="print_order_thumbs/4180418.png" width="46"> | `4180418` | Light Bluish Gray | **1** | [4180418.stl](4180418.stl) |  |
| 638 | **p.452** <br><sub>steps 1227–1232</sub> | <img src="print_order_thumbs/4186834.png" width="46"> | `4186834` | Blue | **8** | [4186834.stl](4186834.stl) | ⚠ |
| 639 | **p.452** <br><sub>steps 1227–1232</sub> | <img src="print_order_thumbs/371001.png" width="46"> | `371001` | White | **4** | [371001.stl](371001.stl) |  |
| 640 | **p.452** <br><sub>steps 1227–1232</sub> | <img src="print_order_thumbs/4239601.png" width="46"> | `4239601` | Yellow | **4** | [4239601.stl](4239601.stl) |  |
| 641 | **p.452** <br><sub>steps 1227–1232</sub> | <img src="print_order_thumbs/4547958.png" width="46"> | `4547958` | Dark Bluish Gray | **4** | [4547958.stl](4547958.stl) |  |
| 642 | **p.458** <br><sub>steps 1258–1260</sub> | <img src="print_order_thumbs/4515341.png" width="46"> | `4515341` | Light Bluish Gray | **4** | [4515341.stl](4515341.stl) |  |
| 643 | **p.458** <br><sub>steps 1258–1260</sub> | <img src="print_order_thumbs/4515337.png" width="46"> | `4515337` | White | **1** | [4515337.stl](4515337.stl) | ⚠ |
| 644 | **p.458** <br><sub>steps 1258–1260</sub> | <img src="print_order_thumbs/4211104.png" width="46"> | `4211104` | Dark Bluish Gray | **1** | [4211104.stl](4211104.stl) |  |
| 645 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/4224793.png" width="46"> | `4224793` | Tan | **2** | [4224793.stl](4224793.stl) |  |
| 646 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/6195496.png" width="46"> | `6195496` | Dark Tan | **2** | [6195496.stl](6195496.stl) |  |
| 647 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/4161734.png" width="46"> | `4161734` | Tan | **1** | [4161734.stl](4161734.stl) | ⚠ |
| 648 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/4603646.png" width="46"> | `4603646` | Black | **1** | [4603646.stl](4603646.stl) |  |
| 649 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/6186673.png" width="46"> | `6186673` | Reddish Brown | **1** | [6186673.stl](6186673.stl) |  |
| 650 | **p.460** <br><sub>step 1262</sub> | <img src="print_order_thumbs/6133924.png" width="46"> | `6133924` | Reddish Brown | **1** | [6133924.stl](6133924.stl) |  |
| 651 | **p.461** <br><sub>steps 1263–1268</sub> | <img src="print_order_thumbs/6177079.png" width="46"> | `6177079` | Dark Bluish Gray | **2** | [6177079.stl](6177079.stl) |  |
| 652 | **p.461** <br><sub>steps 1263–1268</sub> | <img src="print_order_thumbs/4660886.png" width="46"> | `4660886` | Light Bluish Gray | **1** | [4660886.stl](4660886.stl) |  |
| 653 | **p.463** <br><sub>steps 1270–1274</sub> | <img src="print_order_thumbs/6173168.png" width="46"> | `6173168` | Dark Red | **2** | [6173168.stl](6173168.stl) |  |
| 654 | **p.463** <br><sub>steps 1270–1274</sub> | <img src="print_order_thumbs/4208988.png" width="46"> | `4208988` | Light Bluish Gray | **2** | [4208988.stl](4208988.stl) |  |
| 655 | **p.463** <br><sub>steps 1270–1274</sub> | <img src="print_order_thumbs/4539070.png" width="46"> | `4539070` | Dark Red | **1** | [4539070.stl](4539070.stl) |  |
| 656 | **p.467** <br><sub>steps 1283–1289</sub> | <img src="print_order_thumbs/4523145.png" width="46"> | `4523145` | Tan | **5** | [4523145.stl](4523145.stl) | ⚠ |
| 657 | **p.468** <br><sub>steps 1290–1296</sub> | <img src="print_order_thumbs/6170569.png" width="46"> | `6170569` | Light Bluish Gray | **4** | [6170569.stl](6170569.stl) |  |
| 658 | **p.469** <br><sub>steps 1297–1300</sub> | <img src="print_order_thumbs/4211541.png" width="46"> | `4211541` | Light Bluish Gray | **4** | [4211541.stl](4211541.stl) | ⚠ |
| 659 | **p.469** <br><sub>steps 1297–1300</sub> | <img src="print_order_thumbs/4558954.png" width="46"> | `4558954` | Black | **1** | [4558954.stl](4558954.stl) | ⚠⚠ |
| 660 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/303926.png" width="46"> | `303926` | Black | **2** | [303926.stl](303926.stl) | ⚠ |
| 661 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/4211357.png" width="46"> | `4211357` | Light Bluish Gray | **2** | [4211357.stl](4211357.stl) |  |
| 662 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/6093960.png" width="46"> | `6093960` | Light Bluish Gray | **2** | [6093960.stl](6093960.stl) |  |
| 663 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/6015349.png" width="46"> | `6015349` | Light Bluish Gray | **2** | [6015349.stl](6015349.stl) |  |
| 664 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/4654432.png" width="46"> | `4654432` | White | **1** | [4654432.stl](4654432.stl) | ⚠⚠ |
| 665 | **p.480** <br><sub>steps 1351–1359</sub> | <img src="print_order_thumbs/6187170.png" width="46"> | `6187170` | Light Bluish Gray | **1** | [6187170.stl](6187170.stl) |  |
| 666 | **p.482** <br><sub>steps 1361–1365</sub> | <img src="print_order_thumbs/4556152.png" width="46"> | `4556152` | White | **8** | [4556152.stl](4556152.stl) | ⚠ |
| 667 | **p.482** <br><sub>steps 1361–1365</sub> | <img src="print_order_thumbs/4556157.png" width="46"> | `4556157` | Light Bluish Gray | **5** | [4556157.stl](4556157.stl) |  |
| 668 | **p.482** <br><sub>steps 1361–1365</sub> | <img src="print_order_thumbs/4211464.png" width="46"> | `4211464` | Light Bluish Gray | **2** | [4211464.stl](4211464.stl) |  |
| 669 | **p.482** <br><sub>steps 1361–1365</sub> | <img src="print_order_thumbs/4294180.png" width="46"> | `4294180` | Dark Bluish Gray | **1** | [4294180.stl](4294180.stl) |  |

---

## Appendix A — by colour

Same parts, grouped for filament planning. **Print by** is the earliest page any part in the group is needed, so the whole group must be finished before then.

| Colour | Distinct parts | Pieces | Print by |
|---|--:|--:|---|
| Light Bluish Gray | 239 | 3,147 | p.48 |
| Dark Bluish Gray | 166 | 1,820 | p.48 |
| Black | 80 | 772 | p.48 |
| Dark Tan | 25 | 473 | p.56 |
| Tan | 29 | 315 | p.49 |
| White | 41 | 285 | p.50 |
| Blue | 12 | 219 | p.49 |
| Dark Red | 27 | 170 | p.93 |
| Red | 14 | 94 | p.48 |
| Yellow | 14 | 81 | p.70 |
| Reddish Brown | 9 | 70 | p.49 |
| Medium Nougat | 2 | 21 | p.320 |
| Orange | 3 | 8 | p.110 |
| Green | 1 | 8 | p.229 |
| Dark Blue | 2 | 7 | p.118 |
| Medium Azure | 1 | 6 | p.187 |
| Olive Green | 1 | 4 | p.451 |
| Dark Green | 1 | 2 | p.194 |
| Pink | 1 | 2 | p.208 |
| Bright Light Blue | 1 | 1 | p.433 |

### Light Bluish Gray — 239 parts, 3,147 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.48 | <img src="print_order_thumbs/4211865.png" width="46"> | `4211865` | **75** | [4211865.stl](4211865.stl) |  |
| p.49 | <img src="print_order_thumbs/4211445.png" width="46"> | `4211445` | **31** | [4211445.stl](4211445.stl) |  |
| p.49 | <img src="print_order_thumbs/4599498.png" width="46"> | `4599498` | **14** | [4599498.stl](4599498.stl) |  |
| p.49 | <img src="print_order_thumbs/4243797.png" width="46"> | `4243797` | **6** | [4243797.stl](4243797.stl) |  |
| p.50 | <img src="print_order_thumbs/4211442.png" width="46"> | `4211442` | **18** | [4211442.stl](4211442.stl) |  |
| p.50 | <img src="print_order_thumbs/4211815.png" width="46"> | `4211815` | **11** | [4211815.stl](4211815.stl) |  |
| p.51 | <img src="print_order_thumbs/4211395.png" width="46"> | `4211395` | **63** | [4211395.stl](4211395.stl) |  |
| p.51 | <img src="print_order_thumbs/4211860.png" width="46"> | `4211860` | **16** | [4211860.stl](4211860.stl) |  |
| p.51 | <img src="print_order_thumbs/6176242.png" width="46"> | `6176242` | **4** | [6176242.stl](6176242.stl) |  |
| p.51 | <img src="print_order_thumbs/4211639.png" width="46"> | `4211639` | **4** | [4211639.stl](4211639.stl) |  |
| p.56 | <img src="print_order_thumbs/4211498.png" width="46"> | `4211498` | **6** | [4211498.stl](4211498.stl) |  |
| p.60 | <img src="print_order_thumbs/4565433.png" width="46"> | `4565433` | **12** | [4565433.stl](4565433.stl) |  |
| p.61 | <img src="print_order_thumbs/6092956.png" width="46"> | `6092956` | **3** | [6092956.stl](6092956.stl) |  |
| p.64 | <img src="print_order_thumbs/4211438.png" width="46"> | `4211438` | **60** | [4211438.stl](4211438.stl) |  |
| p.84 | <img src="print_order_thumbs/4211406.png" width="46"> | `4211406` | **11** | [4211406.stl](4211406.stl) |  |
| p.84 | <img src="print_order_thumbs/4222019.png" width="46"> | `4222019` | **10** | [4222019.stl](4222019.stl) |  |
| p.96 | <img src="print_order_thumbs/4211462.png" width="46"> | `4211462` | **8** | [4211462.stl](4211462.stl) |  |
| p.102 | <img src="print_order_thumbs/4211356.png" width="46"> | `4211356` | **47** | [4211356.stl](4211356.stl) |  |
| p.102 | <img src="print_order_thumbs/4558169.png" width="46"> | `4558169` | **31** | [4558169.stl](4558169.stl) |  |
| p.102 | <img src="print_order_thumbs/4211651.png" width="46"> | `4211651` | **4** | [4211651.stl](4211651.stl) |  |
| p.105 | <img src="print_order_thumbs/4211396.png" width="46"> | `4211396` | **105** | [4211396.stl](4211396.stl) |  |
| p.105 | <img src="print_order_thumbs/4211441.png" width="46"> | `4211441` | **22** | [4211441.stl](4211441.stl) |  |
| p.105 | <img src="print_order_thumbs/4666449.png" width="46"> | `4666449` | **18** | [4666449.stl](4666449.stl) |  |
| p.105 | <img src="print_order_thumbs/4211397.png" width="46"> | `4211397` | **17** | [4211397.stl](4211397.stl) |  |
| p.105 | <img src="print_order_thumbs/4211694.png" width="46"> | `4211694` | **14** | [4211694.stl](4211694.stl) |  |
| p.106 | <img src="print_order_thumbs/4219913.png" width="46"> | `4219913` | **16** | [4219913.stl](4219913.stl) |  |
| p.106 | <img src="print_order_thumbs/4550251.png" width="46"> | `4550251` | **14** | [4550251.stl](4550251.stl) |  |
| p.106 | <img src="print_order_thumbs/4515351.png" width="46"> | `4515351` | **10** | [4515351.stl](4515351.stl) |  |
| p.106 | <img src="print_order_thumbs/4211487.png" width="46"> | `4211487` | **7** | [4211487.stl](4211487.stl) |  |
| p.107 | <img src="print_order_thumbs/6173127.png" width="46"> | `6173127` | **35** | [6173127.stl](6173127.stl) |  |
| p.107 | <img src="print_order_thumbs/4650645.png" width="46"> | `4650645` | **34** | [4650645.stl](4650645.stl) |  |
| p.107 | <img src="print_order_thumbs/4211444.png" width="46"> | `4211444` | **31** | [4211444.stl](4211444.stl) |  |
| p.107 | <img src="print_order_thumbs/4211805.png" width="46"> | `4211805` | **7** | [4211805.stl](4211805.stl) |  |
| p.107 | <img src="print_order_thumbs/4211366.png" width="46"> | `4211366` | **6** | [4211366.stl](4211366.stl) |  |
| p.107 | <img src="print_order_thumbs/4522934.png" width="46"> | `4522934` | **4** | [4522934.stl](4522934.stl) |  |
| p.107 | <img src="print_order_thumbs/4514846.png" width="46"> | `4514846` | **4** | [4514846.stl](4514846.stl) |  |
| p.107 | <img src="print_order_thumbs/6195323.png" width="46"> | `6195323` | **2** | [6195323.stl](6195323.stl) |  |
| p.109 | <img src="print_order_thumbs/4211549.png" width="46"> | `4211549` | **27** | [4211549.stl](4211549.stl) |  |
| p.109 | <img src="print_order_thumbs/6102449.png" width="46"> | `6102449` | **4** | [6102449.stl](6102449.stl) |  |
| p.110 | <img src="print_order_thumbs/6151688.png" width="46"> | `6151688` | **6** | [6151688.stl](6151688.stl) |  |
| p.112 | <img src="print_order_thumbs/4211748.png" width="46"> | `4211748` | **6** | [4211748.stl](4211748.stl) |  |
| p.113 | <img src="print_order_thumbs/4211413.png" width="46"> | `4211413` | **39** | [4211413.stl](4211413.stl) |  |
| p.113 | <img src="print_order_thumbs/6126082.png" width="46"> | `6126082` | **12** | [6126082.stl](6126082.stl) |  |
| p.114 | <img src="print_order_thumbs/4650260.png" width="46"> | `4650260` | **30** | [4650260.stl](4650260.stl) |  |
| p.115 | <img src="print_order_thumbs/4211350.png" width="46"> | `4211350` | **20** | [4211350.stl](4211350.stl) |  |
| p.115 | <img src="print_order_thumbs/4211640.png" width="46"> | `4211640` | **4** | [4211640.stl](4211640.stl) |  |
| p.116 | <img src="print_order_thumbs/4211837.png" width="46"> | `4211837` | **62** | [4211837.stl](4211837.stl) |  |
| p.116 | <img src="print_order_thumbs/6093527.png" width="46"> | `6093527` | **58** | [6093527.stl](6093527.stl) |  |
| p.116 | <img src="print_order_thumbs/4579294.png" width="46"> | `4579294` | **32** | [4579294.stl](4579294.stl) |  |
| p.116 | <img src="print_order_thumbs/4211404.png" width="46"> | `4211404` | **15** | [4211404.stl](4211404.stl) |  |
| p.116 | <img src="print_order_thumbs/4211520.png" width="46"> | `4211520` | **15** | [4211520.stl](4211520.stl) |  |
| p.116 | <img src="print_order_thumbs/4160560.png" width="46"> | `4160560` | **9** | [4160560.stl](4160560.stl) |  |
| p.116 | <img src="print_order_thumbs/4211408.png" width="46"> | `4211408` | **6** | [4211408.stl](4211408.stl) |  |
| p.116 | <img src="print_order_thumbs/4211522.png" width="46"> | `4211522` | **5** | [4211522.stl](4211522.stl) |  |
| p.116 | <img src="print_order_thumbs/4211733.png" width="46"> | `4211733` | **4** | [4211733.stl](4211733.stl) |  |
| p.116 | <img src="print_order_thumbs/4293831.png" width="46"> | `4293831` | **2** | [4293831.stl](4293831.stl) |  |
| p.116 | <img src="print_order_thumbs/4211402.png" width="46"> | `4211402` | **2** | [4211402.stl](4211402.stl) |  |
| p.116 | <img src="print_order_thumbs/6045718.png" width="46"> | `6045718` | **1** | [6045718.stl](6045718.stl) |  |
| p.117 | <img src="print_order_thumbs/6079461.png" width="46"> | `6079461` | **37** | [6079461.stl](6079461.stl) |  |
| p.117 | <img src="print_order_thumbs/4211425.png" width="46"> | `4211425` | **35** | [4211425.stl](4211425.stl) |  |
| p.117 | <img src="print_order_thumbs/4211838.png" width="46"> | `4211838` | **30** | [4211838.stl](4211838.stl) |  |
| p.117 | <img src="print_order_thumbs/4560183.png" width="46"> | `4560183` | **22** | [4560183.stl](4560183.stl) |  |
| p.117 | <img src="print_order_thumbs/4211836.png" width="46"> | `4211836` | **2** | [4211836.stl](4211836.stl) |  |
| p.118 | <img src="print_order_thumbs/4211713.png" width="46"> | `4211713` | **12** | [4211713.stl](4211713.stl) |  |
| p.118 | <img src="print_order_thumbs/6123815.png" width="46"> | `6123815` | **5** | [6123815.stl](6123815.stl) |  |
| p.118 | <img src="print_order_thumbs/6055519.png" width="46"> | `6055519` | **4** | [6055519.stl](6055519.stl) |  |
| p.120 | <img src="print_order_thumbs/6015347.png" width="46"> | `6015347` | **13** | [6015347.stl](6015347.stl) |  |
| p.120 | <img src="print_order_thumbs/4211407.png" width="46"> | `4211407` | **6** | [4211407.stl](4211407.stl) |  |
| p.120 | <img src="print_order_thumbs/4211405.png" width="46"> | `4211405` | **1** | [4211405.stl](4211405.stl) |  |
| p.120 | <img src="print_order_thumbs/4211400.png" width="46"> | `4211400` | **1** | [4211400.stl](4211400.stl) |  |
| p.121 | <img src="print_order_thumbs/4211399.png" width="46"> | `4211399` | **15** | [4211399.stl](4211399.stl) |  |
| p.121 | <img src="print_order_thumbs/6071299.png" width="46"> | `6071299` | **15** | [6071299.stl](6071299.stl) |  |
| p.121 | <img src="print_order_thumbs/4211394.png" width="46"> | `4211394` | **15** | [4211394.stl](4211394.stl) |  |
| p.121 | <img src="print_order_thumbs/4585429.png" width="46"> | `4585429` | **4** | [4585429.stl](4585429.stl) |  |
| p.121 | <img src="print_order_thumbs/4211494.png" width="46"> | `4211494` | **4** | [4211494.stl](4211494.stl) |  |
| p.122 | <img src="print_order_thumbs/4211398.png" width="46"> | `4211398` | **73** | [4211398.stl](4211398.stl) |  |
| p.122 | <img src="print_order_thumbs/4211383.png" width="46"> | `4211383` | **26** | [4211383.stl](4211383.stl) |  |
| p.122 | <img src="print_order_thumbs/6015344.png" width="46"> | `6015344` | **16** | [6015344.stl](6015344.stl) | ⚠ |
| p.122 | <img src="print_order_thumbs/4611702.png" width="46"> | `4611702` | **8** | [4611702.stl](4611702.stl) |  |
| p.122 | <img src="print_order_thumbs/4527174.png" width="46"> | `4527174` | **3** | [4527174.stl](4527174.stl) |  |
| p.123 | <img src="print_order_thumbs/4211414.png" width="46"> | `4211414` | **69** | [4211414.stl](4211414.stl) |  |
| p.123 | <img src="print_order_thumbs/4568637.png" width="46"> | `4568637` | **20** | [4568637.stl](4568637.stl) |  |
| p.123 | <img src="print_order_thumbs/4211440.png" width="46"> | `4211440` | **16** | [4211440.stl](4211440.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/4211415.png" width="46"> | `4211415` | **53** | [4211415.stl](4211415.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/6066097.png" width="46"> | `6066097` | **22** | [6066097.stl](6066097.stl) |  |
| p.124 | <img src="print_order_thumbs/6132886.png" width="46"> | `6132886` | **10** | [6132886.stl](6132886.stl) |  |
| p.124 | <img src="print_order_thumbs/4540203.png" width="46"> | `4540203` | **1** | [4540203.stl](4540203.stl) | ⚠ |
| p.126 | <img src="print_order_thumbs/4657366.png" width="46"> | `4657366` | **9** | [4657366.stl](4657366.stl) |  |
| p.126 | <img src="print_order_thumbs/4211637.png" width="46"> | `4211637` | **8** | [4211637.stl](4211637.stl) |  |
| p.126 | <img src="print_order_thumbs/4215513.png" width="46"> | `4215513` | **5** | [4215513.stl](4215513.stl) |  |
| p.126 | <img src="print_order_thumbs/4597901.png" width="46"> | `4597901` | **2** | [4597901.stl](4597901.stl) |  |
| p.126 | <img src="print_order_thumbs/4630107.png" width="46"> | `4630107` | **1** | [4630107.stl](4630107.stl) |  |
| p.126 | <img src="print_order_thumbs/6181755.png" width="46"> | `6181755` | **1** | [6181755.stl](6181755.stl) |  |
| p.127 | <img src="print_order_thumbs/4211526.png" width="46"> | `4211526` | **5** | [4211526.stl](4211526.stl) |  |
| p.127 | <img src="print_order_thumbs/4211475.png" width="46"> | `4211475` | **4** | [4211475.stl](4211475.stl) |  |
| p.127 | <img src="print_order_thumbs/6179186.png" width="46"> | `6179186` | **2** | [6179186.stl](6179186.stl) |  |
| p.127 | <img src="print_order_thumbs/6078985.png" width="46"> | `6078985` | **2** | [6078985.stl](6078985.stl) |  |
| p.127 | <img src="print_order_thumbs/6052200.png" width="46"> | `6052200` | **2** | [6052200.stl](6052200.stl) |  |
| p.130 | <img src="print_order_thumbs/4166618.png" width="46"> | `4166618` | **9** | [4166618.stl](4166618.stl) |  |
| p.130 | <img src="print_order_thumbs/4211401.png" width="46"> | `4211401` | **8** | [4211401.stl](4211401.stl) |  |
| p.130 | <img src="print_order_thumbs/4211474.png" width="46"> | `4211474` | **3** | [4211474.stl](4211474.stl) |  |
| p.131 | <img src="print_order_thumbs/4211481.png" width="46"> | `4211481` | **21** | [4211481.stl](4211481.stl) |  |
| p.131 | <img src="print_order_thumbs/4211773.png" width="46"> | `4211773` | **12** | [4211773.stl](4211773.stl) |  |
| p.131 | <img src="print_order_thumbs/4216250.png" width="46"> | `4216250` | **10** | [4216250.stl](4216250.stl) |  |
| p.131 | <img src="print_order_thumbs/4509914.png" width="46"> | `4509914` | **6** | [4509914.stl](4509914.stl) |  |
| p.131 | <img src="print_order_thumbs/4211409.png" width="46"> | `4211409` | **4** | [4211409.stl](4211409.stl) |  |
| p.132 | <img src="print_order_thumbs/4211732.png" width="46"> | `4211732` | **22** | [4211732.stl](4211732.stl) |  |
| p.132 | <img src="print_order_thumbs/4211735.png" width="46"> | `4211735` | **16** | [4211735.stl](4211735.stl) |  |
| p.132 | <img src="print_order_thumbs/4211616.png" width="46"> | `4211616` | **13** | [4211616.stl](4211616.stl) |  |
| p.132 | <img src="print_order_thumbs/4211881.png" width="46"> | `4211881` | **3** | [4211881.stl](4211881.stl) |  |
| p.132 | <img src="print_order_thumbs/6013497.png" width="46"> | `6013497` | **2** | [6013497.stl](6013497.stl) |  |
| p.133 | <img src="print_order_thumbs/6144138.png" width="46"> | `6144138` | **9** | [6144138.stl](6144138.stl) |  |
| p.139 | <img src="print_order_thumbs/6071229.png" width="46"> | `6071229` | **15** | [6071229.stl](6071229.stl) |  |
| p.139 | <img src="print_order_thumbs/6093859.png" width="46"> | `6093859` | **12** | [6093859.stl](6093859.stl) |  |
| p.139 | <img src="print_order_thumbs/6117967.png" width="46"> | `6117967` | **5** | [6117967.stl](6117967.stl) |  |
| p.139 | <img src="print_order_thumbs/6028811.png" width="46"> | `6028811` | **3** | [6028811.stl](6028811.stl) |  |
| p.140 | <img src="print_order_thumbs/4521921.png" width="46"> | `4521921` | **46** | [4521921.stl](4521921.stl) |  |
| p.140 | <img src="print_order_thumbs/4251149.png" width="46"> | `4251149` | **20** | [4251149.stl](4251149.stl) |  |
| p.145 | <img src="print_order_thumbs/6116608.png" width="46"> | `6116608` | **6** | [6116608.stl](6116608.stl) |  |
| p.145 | <img src="print_order_thumbs/4275673.png" width="46"> | `4275673` | **1** | [4275673.stl](4275673.stl) |  |
| p.147 | <img src="print_order_thumbs/4211428.png" width="46"> | `4211428` | **9** | [4211428.stl](4211428.stl) |  |
| p.148 | <img src="print_order_thumbs/6177078.png" width="46"> | `6177078` | **13** | [6177078.stl](6177078.stl) |  |
| p.150 | <img src="print_order_thumbs/4211503.png" width="46"> | `4211503` | **29** | [4211503.stl](4211503.stl) |  |
| p.150 | <img src="print_order_thumbs/4593679.png" width="46"> | `4593679` | **1** | [4593679.stl](4593679.stl) |  |
| p.151 | <img src="print_order_thumbs/6092111.png" width="46"> | `6092111` | **36** | [6092111.stl](6092111.stl) |  |
| p.151 | <img src="print_order_thumbs/4211389.png" width="46"> | `4211389` | **4** | [4211389.stl](4211389.stl) |  |
| p.151 | <img src="print_order_thumbs/4211664.png" width="46"> | `4211664` | **2** | [4211664.stl](4211664.stl) |  |
| p.151 | <img src="print_order_thumbs/6195330.png" width="46"> | `6195330` | **1** | [6195330.stl](6195330.stl) |  |
| p.152 | <img src="print_order_thumbs/6088585.png" width="46"> | `6088585` | **5** | [6088585.stl](6088585.stl) |  |
| p.153 | <img src="print_order_thumbs/4667578.png" width="46"> | `4667578` | **2** | [4667578.stl](4667578.stl) |  |
| p.153 | <img src="print_order_thumbs/4511007.png" width="46"> | `4511007` | **1** | [4511007.stl](4511007.stl) |  |
| p.154 | <img src="print_order_thumbs/4211508.png" width="46"> | `4211508` | **6** | [4211508.stl](4211508.stl) |  |
| p.159 | <img src="print_order_thumbs/6191556.png" width="46"> | `6191556` | **8** | [6191556.stl](6191556.stl) |  |
| p.159 | <img src="print_order_thumbs/6112684.png" width="46"> | `6112684` | **1** | [6112684.stl](6112684.stl) |  |
| p.163 | <img src="print_order_thumbs/4211617.png" width="46"> | `4211617` | **10** | [4211617.stl](4211617.stl) |  |
| p.165 | <img src="print_order_thumbs/4535764.png" width="46"> | `4535764` | **4** | [4535764.stl](4535764.stl) |  |
| p.171 | <img src="print_order_thumbs/6081975.png" width="46"> | `6081975` | **17** | [6081975.stl](6081975.stl) |  |
| p.175 | <img src="print_order_thumbs/4211791.png" width="46"> | `4211791` | **31** | [4211791.stl](4211791.stl) |  |
| p.176 | <img src="print_order_thumbs/4282789.png" width="46"> | `4282789` | **40** | [4282789.stl](4282789.stl) |  |
| p.176 | <img src="print_order_thumbs/4550170.png" width="46"> | `4550170` | **27** | [4550170.stl](4550170.stl) |  |
| p.177 | <img src="print_order_thumbs/6168633.png" width="46"> | `6168633` | **33** | [6168633.stl](6168633.stl) |  |
| p.177 | <img src="print_order_thumbs/4211614.png" width="46"> | `4211614` | **24** | [4211614.stl](4211614.stl) | ⚠ |
| p.178 | <img src="print_order_thumbs/4278359.png" width="46"> | `4278359` | **5** | [4278359.stl](4278359.stl) |  |
| p.180 | <img src="print_order_thumbs/4282786.png" width="46"> | `4282786` | **40** | [4282786.stl](4282786.stl) |  |
| p.180 | <img src="print_order_thumbs/4258273.png" width="46"> | `4258273` | **1** | [4258273.stl](4258273.stl) |  |
| p.184 | <img src="print_order_thumbs/4211429.png" width="46"> | `4211429` | **23** | [4211429.stl](4211429.stl) |  |
| p.184 | <img src="print_order_thumbs/4211644.png" width="46"> | `4211644` | **13** | [4211644.stl](4211644.stl) |  |
| p.184 | <img src="print_order_thumbs/4211521.png" width="46"> | `4211521` | **9** | [4211521.stl](4211521.stl) |  |
| p.184 | <img src="print_order_thumbs/4211450.png" width="46"> | `4211450` | **5** | [4211450.stl](4211450.stl) |  |
| p.186 | <img src="print_order_thumbs/4598526.png" width="46"> | `4598526` | **18** | [4598526.stl](4598526.stl) |  |
| p.191 | <img src="print_order_thumbs/6172809.png" width="46"> | `6172809` | **2** | [6172809.stl](6172809.stl) |  |
| p.192 | <img src="print_order_thumbs/4509886.png" width="46"> | `4509886` | **10** | [4509886.stl](4509886.stl) |  |
| p.192 | <img src="print_order_thumbs/4211486.png" width="46"> | `4211486` | **4** | [4211486.stl](4211486.stl) |  |
| p.196 | <img src="print_order_thumbs/4594238.png" width="46"> | `4594238` | **16** | [4594238.stl](4594238.stl) |  |
| p.196 | <img src="print_order_thumbs/6044706.png" width="46"> | `6044706` | **1** | [6044706.stl](6044706.stl) |  |
| p.197 | <img src="print_order_thumbs/6152107.png" width="46"> | `6152107` | **8** | [6152107.stl](6152107.stl) |  |
| p.197 | <img src="print_order_thumbs/4644102.png" width="46"> | `4644102` | **3** | [4644102.stl](4644102.stl) |  |
| p.198 | <img src="print_order_thumbs/4222047.png" width="46"> | `4222047` | **5** | [4222047.stl](4222047.stl) |  |
| p.199 | <img src="print_order_thumbs/4211568.png" width="46"> | `4211568` | **33** | [4211568.stl](4211568.stl) |  |
| p.199 | <img src="print_order_thumbs/4657459.png" width="46"> | `4657459` | **6** | [4657459.stl](4657459.stl) |  |
| p.199 | <img src="print_order_thumbs/4595836.png" width="46"> | `4595836` | **1** | [4595836.stl](4595836.stl) |  |
| p.217 | <img src="print_order_thumbs/4211483.png" width="46"> | `4211483` | **30** | [4211483.stl](4211483.stl) | ⚠⚠ |
| p.217 | <img src="print_order_thumbs/4211393.png" width="46"> | `4211393` | **2** | [4211393.stl](4211393.stl) |  |
| p.227 | <img src="print_order_thumbs/4211353.png" width="46"> | `4211353` | **8** | [4211353.stl](4211353.stl) |  |
| p.229 | <img src="print_order_thumbs/4211452.png" width="46"> | `4211452` | **49** | [4211452.stl](4211452.stl) |  |
| p.231 | <img src="print_order_thumbs/4211794.png" width="46"> | `4211794` | **38** | [4211794.stl](4211794.stl) |  |
| p.233 | <img src="print_order_thumbs/6129340.png" width="46"> | `6129340` | **26** | [6129340.stl](6129340.stl) |  |
| p.249 | <img src="print_order_thumbs/4211488.png" width="46"> | `4211488` | **15** | [4211488.stl](4211488.stl) |  |
| p.256 | <img src="print_order_thumbs/4646513.png" width="46"> | `4646513` | **4** | [4646513.stl](4646513.stl) |  |
| p.270 | <img src="print_order_thumbs/4211473.png" width="46"> | `4211473` | **8** | [4211473.stl](4211473.stl) |  |
| p.270 | <img src="print_order_thumbs/6010686.png" width="46"> | `6010686` | **3** | [6010686.stl](6010686.stl) |  |
| p.287 | <img src="print_order_thumbs/6065824.png" width="46"> | `6065824` | **15** | [6065824.stl](6065824.stl) |  |
| p.289 | <img src="print_order_thumbs/6134378.png" width="46"> | `6134378` | **70** | [6134378.stl](6134378.stl) |  |
| p.292 | <img src="print_order_thumbs/4211803.png" width="46"> | `4211803` | **8** | [4211803.stl](4211803.stl) |  |
| p.299 | <img src="print_order_thumbs/4211502.png" width="46"> | `4211502` | **3** | [4211502.stl](4211502.stl) |  |
| p.317 | <img src="print_order_thumbs/4211658.png" width="46"> | `4211658` | **10** | [4211658.stl](4211658.stl) |  |
| p.319 | <img src="print_order_thumbs/4211795.png" width="46"> | `4211795` | **12** | [4211795.stl](4211795.stl) |  |
| p.324 | <img src="print_order_thumbs/4211807.png" width="46"> | `4211807` | **2** | [4211807.stl](4211807.stl) |  |
| p.325 | <img src="print_order_thumbs/4538007.png" width="46"> | `4538007` | **1** | [4538007.stl](4538007.stl) |  |
| p.332 | <img src="print_order_thumbs/4211385.png" width="46"> | `4211385` | **4** | [4211385.stl](4211385.stl) |  |
| p.333 | <img src="print_order_thumbs/6042950.png" width="46"> | `6042950` | **12** | [6042950.stl](6042950.stl) |  |
| p.333 | <img src="print_order_thumbs/4654577.png" width="46"> | `4654577` | **8** | [4654577.stl](4654577.stl) |  |
| p.334 | <img src="print_order_thumbs/4654580.png" width="46"> | `4654580` | **13** | [4654580.stl](4654580.stl) | ⚠ |
| p.335 | <img src="print_order_thumbs/6079722.png" width="46"> | `6079722` | **6** | [6079722.stl](6079722.stl) |  |
| p.335 | <img src="print_order_thumbs/4654582.png" width="46"> | `4654582` | **2** | [4654582.stl](4654582.stl) |  |
| p.336 | <img src="print_order_thumbs/4211387.png" width="46"> | `4211387` | **4** | [4211387.stl](4211387.stl) |  |
| p.340 | <img src="print_order_thumbs/6014615.png" width="46"> | `6014615` | **12** | [6014615.stl](6014615.stl) |  |
| p.340 | <img src="print_order_thumbs/4211437.png" width="46"> | `4211437` | **4** | [4211437.stl](4211437.stl) | ⚠ |
| p.340 | <img src="print_order_thumbs/6030235.png" width="46"> | `6030235` | **2** | [6030235.stl](6030235.stl) |  |
| p.341 | <img src="print_order_thumbs/4514195.png" width="46"> | `4514195` | **24** | [4514195.stl](4514195.stl) |  |
| p.345 | <img src="print_order_thumbs/6146223.png" width="46"> | `6146223` | **10** | [6146223.stl](6146223.stl) |  |
| p.345 | <img src="print_order_thumbs/4507056.png" width="46"> | `4507056` | **4** | [4507056.stl](4507056.stl) |  |
| p.346 | <img src="print_order_thumbs/4211512.png" width="46"> | `4211512` | **4** | [4211512.stl](4211512.stl) |  |
| p.354 | <img src="print_order_thumbs/6132207.png" width="46"> | `6132207` | **66** | [6132207.stl](6132207.stl) |  |
| p.354 | <img src="print_order_thumbs/6102357.png" width="46"> | `6102357` | **5** | [6102357.stl](6102357.stl) |  |
| p.357 | <img src="print_order_thumbs/4211365.png" width="46"> | `4211365` | **5** | [4211365.stl](4211365.stl) |  |
| p.363 | <img src="print_order_thumbs/4209006.png" width="46"> | `4209006` | **2** | [4209006.stl](4209006.stl) |  |
| p.364 | <img src="print_order_thumbs/4211376.png" width="46"> | `4211376` | **2** | [4211376.stl](4211376.stl) |  |
| p.364 | <img src="print_order_thumbs/6043639.png" width="46"> | `6043639` | **2** | [6043639.stl](6043639.stl) |  |
| p.366 | <img src="print_order_thumbs/6138067.png" width="46"> | `6138067` | **1** | [6138067.stl](6138067.stl) |  |
| p.368 | <img src="print_order_thumbs/6163989.png" width="46"> | `6163989` | **32** | [6163989.stl](6163989.stl) |  |
| p.373 | <img src="print_order_thumbs/4494475.png" width="46"> | `4494475` | **2** | [4494475.stl](4494475.stl) |  |
| p.375 | <img src="print_order_thumbs/4640844.png" width="46"> | `4640844` | **1** | [4640844.stl](4640844.stl) | ⚠ |
| p.376 | <img src="print_order_thumbs/4211361.png" width="46"> | `4211361` | **5** | [4211361.stl](4211361.stl) |  |
| p.377 | <img src="print_order_thumbs/4520320.png" width="46"> | `4520320` | **2** | [4520320.stl](4520320.stl) |  |
| p.389 | <img src="print_order_thumbs/4258275.png" width="46"> | `4258275` | **1** | [4258275.stl](4258275.stl) |  |
| p.390 | <img src="print_order_thumbs/4278756.png" width="46"> | `4278756` | **2** | [4278756.stl](4278756.stl) | ⚠ |
| p.405 | <img src="print_order_thumbs/6074888.png" width="46"> | `6074888` | **1** | [6074888.stl](6074888.stl) |  |
| p.409 | <img src="print_order_thumbs/4211470.png" width="46"> | `4211470` | **2** | [4211470.stl](4211470.stl) |  |
| p.417 | <img src="print_order_thumbs/6123809.png" width="46"> | `6123809` | **18** | [6123809.stl](6123809.stl) |  |
| p.417 | <img src="print_order_thumbs/4515374.png" width="46"> | `4515374` | **16** | [4515374.stl](4515374.stl) |  |
| p.418 | <img src="print_order_thumbs/6028813.png" width="46"> | `6028813` | **16** | [6028813.stl](6028813.stl) |  |
| p.418 | <img src="print_order_thumbs/4533772.png" width="46"> | `4533772` | **8** | [4533772.stl](4533772.stl) | ⚠ |
| p.418 | <img src="print_order_thumbs/4617170.png" width="46"> | `4617170` | **8** | [4617170.stl](4617170.stl) | ⚠ |
| p.419 | <img src="print_order_thumbs/6028812.png" width="46"> | `6028812` | **4** | [6028812.stl](6028812.stl) |  |
| p.420 | <img src="print_order_thumbs/4215472.png" width="46"> | `4215472` | **8** | [4215472.stl](4215472.stl) |  |
| p.420 | <img src="print_order_thumbs/4258308.png" width="46"> | `4258308` | **4** | [4258308.stl](4258308.stl) |  |
| p.431 | <img src="print_order_thumbs/6439666.png" width="46"> | `6439666` | **1** | [6439666.stl](6439666.stl) |  |
| p.434 | <img src="print_order_thumbs/4212363.png" width="46"> | `4212363` | **4** | [4212363.stl](4212363.stl) |  |
| p.434 | <img src="print_order_thumbs/4558953.png" width="46"> | `4558953` | **2** | [4558953.stl](4558953.stl) |  |
| p.436 | <img src="print_order_thumbs/4211725.png" width="46"> | `4211725` | **3** | [4211725.stl](4211725.stl) |  |
| p.442 | <img src="print_order_thumbs/6405240.png" width="46"> | `6405240` | **1** | [6405240.stl](6405240.stl) |  |
| p.443 | <img src="print_order_thumbs/4251163.png" width="46"> | `4251163` | **5** | [4251163.stl](4251163.stl) |  |
| p.443 | <img src="print_order_thumbs/6195333.png" width="46"> | `6195333` | **1** | [6195333.stl](6195333.stl) |  |
| p.445 | <img src="print_order_thumbs/4541978.png" width="46"> | `4541978` | **1** | [4541978.stl](4541978.stl) |  |
| p.446 | <img src="print_order_thumbs/4539481.png" width="46"> | `4539481` | **1** | [4539481.stl](4539481.stl) |  |
| p.451 | <img src="print_order_thumbs/4180408.png" width="46"> | `4180408` | **1** | [4180408.stl](4180408.stl) |  |
| p.451 | <img src="print_order_thumbs/4180418.png" width="46"> | `4180418` | **1** | [4180418.stl](4180418.stl) |  |
| p.458 | <img src="print_order_thumbs/4515341.png" width="46"> | `4515341` | **4** | [4515341.stl](4515341.stl) |  |
| p.461 | <img src="print_order_thumbs/4660886.png" width="46"> | `4660886` | **1** | [4660886.stl](4660886.stl) |  |
| p.463 | <img src="print_order_thumbs/4208988.png" width="46"> | `4208988` | **2** | [4208988.stl](4208988.stl) |  |
| p.468 | <img src="print_order_thumbs/6170569.png" width="46"> | `6170569` | **4** | [6170569.stl](6170569.stl) |  |
| p.469 | <img src="print_order_thumbs/4211541.png" width="46"> | `4211541` | **4** | [4211541.stl](4211541.stl) | ⚠ |
| p.480 | <img src="print_order_thumbs/4211357.png" width="46"> | `4211357` | **2** | [4211357.stl](4211357.stl) |  |
| p.480 | <img src="print_order_thumbs/6093960.png" width="46"> | `6093960` | **2** | [6093960.stl](6093960.stl) |  |
| p.480 | <img src="print_order_thumbs/6015349.png" width="46"> | `6015349` | **2** | [6015349.stl](6015349.stl) |  |
| p.480 | <img src="print_order_thumbs/6187170.png" width="46"> | `6187170` | **1** | [6187170.stl](6187170.stl) |  |
| p.482 | <img src="print_order_thumbs/4556157.png" width="46"> | `4556157` | **5** | [4556157.stl](4556157.stl) |  |
| p.482 | <img src="print_order_thumbs/4211464.png" width="46"> | `4211464` | **2** | [4211464.stl](4211464.stl) |  |

### Dark Bluish Gray — 166 parts, 1,820 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.48 | <img src="print_order_thumbs/4257526.png" width="46"> | `4257526` | **20** | [4257526.stl](4257526.stl) |  |
| p.48 | <img src="print_order_thumbs/4499858.png" width="46"> | `4499858` | **1** | [4499858.stl](4499858.stl) |  |
| p.49 | <img src="print_order_thumbs/4509911.png" width="46"> | `4509911` | **5** | [4509911.stl](4509911.stl) |  |
| p.50 | <img src="print_order_thumbs/4210998.png" width="46"> | `4210998` | **8** | [4210998.stl](4210998.stl) |  |
| p.50 | <img src="print_order_thumbs/4603472.png" width="46"> | `4603472` | **4** | [4603472.stl](4603472.stl) |  |
| p.51 | <img src="print_order_thumbs/4210917.png" width="46"> | `4210917` | **27** | [4210917.stl](4210917.stl) |  |
| p.51 | <img src="print_order_thumbs/4211100.png" width="46"> | `4211100` | **9** | [4211100.stl](4211100.stl) |  |
| p.53 | <img src="print_order_thumbs/4568734.png" width="46"> | `4568734` | **13** | [4568734.stl](4568734.stl) |  |
| p.57 | <img src="print_order_thumbs/4211024.png" width="46"> | `4211024` | **19** | [4211024.stl](4211024.stl) |  |
| p.57 | <img src="print_order_thumbs/4210720.png" width="46"> | `4210720` | **2** | [4210720.stl](4210720.stl) |  |
| p.58 | <img src="print_order_thumbs/4211063.png" width="46"> | `4211063` | **22** | [4211063.stl](4211063.stl) |  |
| p.58 | <img src="print_order_thumbs/4211008.png" width="46"> | `4211008` | **4** | [4211008.stl](4211008.stl) |  |
| p.60 | <img src="print_order_thumbs/4211090.png" width="46"> | `4211090` | **19** | [4211090.stl](4211090.stl) |  |
| p.63 | <img src="print_order_thumbs/4210796.png" width="46"> | `4210796` | **8** | [4210796.stl](4210796.stl) |  |
| p.71 | <img src="print_order_thumbs/6037666.png" width="46"> | `6037666` | **1** | [6037666.stl](6037666.stl) |  |
| p.87 | <img src="print_order_thumbs/4211052.png" width="46"> | `4211052` | **25** | [4211052.stl](4211052.stl) |  |
| p.87 | <img src="print_order_thumbs/4210751.png" width="46"> | `4210751` | **8** | [4210751.stl](4210751.stl) |  |
| p.89 | <img src="print_order_thumbs/4509884.png" width="46"> | `4509884` | **1** | [4509884.stl](4509884.stl) |  |
| p.105 | <img src="print_order_thumbs/6092572.png" width="46"> | `6092572` | **75** | [6092572.stl](6092572.stl) |  |
| p.105 | <img src="print_order_thumbs/4210631.png" width="46"> | `4210631` | **69** | [4210631.stl](4210631.stl) |  |
| p.105 | <img src="print_order_thumbs/4210719.png" width="46"> | `4210719` | **63** | [4210719.stl](4210719.stl) |  |
| p.105 | <img src="print_order_thumbs/4211094.png" width="46"> | `4211094` | **20** | [4211094.stl](4211094.stl) |  |
| p.105 | <img src="print_order_thumbs/4211134.png" width="46"> | `4211134` | **15** | [4211134.stl](4211134.stl) |  |
| p.105 | <img src="print_order_thumbs/4263176.png" width="46"> | `4263176` | **12** | [4263176.stl](4263176.stl) |  |
| p.105 | <img src="print_order_thumbs/6126083.png" width="46"> | `6126083` | **5** | [6126083.stl](6126083.stl) |  |
| p.105 | <img src="print_order_thumbs/6047417.png" width="46"> | `6047417` | **5** | [6047417.stl](6047417.stl) |  |
| p.105 | <img src="print_order_thumbs/4243831.png" width="46"> | `4243831` | **2** | [4243831.stl](4243831.stl) |  |
| p.106 | <img src="print_order_thumbs/4504378.png" width="46"> | `4504378` | **56** | [4504378.stl](4504378.stl) |  |
| p.106 | <img src="print_order_thumbs/4211065.png" width="46"> | `4211065` | **36** | [4211065.stl](4211065.stl) |  |
| p.106 | <img src="print_order_thumbs/4211042.png" width="46"> | `4211042` | **24** | [4211042.stl](4211042.stl) |  |
| p.106 | <img src="print_order_thumbs/4210695.png" width="46"> | `4210695` | **17** | [4210695.stl](4210695.stl) |  |
| p.106 | <img src="print_order_thumbs/4516546.png" width="46"> | `4516546` | **15** | [4516546.stl](4516546.stl) |  |
| p.106 | <img src="print_order_thumbs/6092649.png" width="46"> | `6092649` | **3** | [6092649.stl](6092649.stl) |  |
| p.107 | <img src="print_order_thumbs/4211573.png" width="46"> | `4211573` | **50** | [4211573.stl](4211573.stl) |  |
| p.107 | <img src="print_order_thumbs/6081987.png" width="46"> | `6081987` | **18** | [6081987.stl](6081987.stl) |  |
| p.110 | <img src="print_order_thumbs/4213574.png" width="46"> | `4213574` | **4** | [4213574.stl](4213574.stl) |  |
| p.110 | <img src="print_order_thumbs/4210700.png" width="46"> | `4210700` | **2** | [4210700.stl](4210700.stl) |  |
| p.111 | <img src="print_order_thumbs/6146225.png" width="46"> | `6146225` | **8** | [6146225.stl](6146225.stl) |  |
| p.113 | <img src="print_order_thumbs/4218696.png" width="46"> | `4218696` | **4** | [4218696.stl](4218696.stl) |  |
| p.115 | <img src="print_order_thumbs/4560184.png" width="46"> | `4560184` | **7** | [4560184.stl](4560184.stl) |  |
| p.116 | <img src="print_order_thumbs/4211001.png" width="46"> | `4211001` | **72** | [4211001.stl](4211001.stl) |  |
| p.116 | <img src="print_order_thumbs/4543086.png" width="46"> | `4543086` | **13** | [4543086.stl](4543086.stl) |  |
| p.116 | <img src="print_order_thumbs/4598769.png" width="46"> | `4598769` | **10** | [4598769.stl](4598769.stl) |  |
| p.117 | <img src="print_order_thumbs/4107081.png" width="46"> | `4107081` | **6** | [4107081.stl](4107081.stl) |  |
| p.117 | <img src="print_order_thumbs/6005331.png" width="46"> | `6005331` | **3** | [6005331.stl](6005331.stl) |  |
| p.118 | <img src="print_order_thumbs/6135014.png" width="46"> | `6135014` | **2** | [6135014.stl](6135014.stl) | ⚠⚠ |
| p.120 | <img src="print_order_thumbs/6031821.png" width="46"> | `6031821` | **1** | [6031821.stl](6031821.stl) |  |
| p.121 | <img src="print_order_thumbs/4541618.png" width="46"> | `4541618` | **22** | [4541618.stl](4541618.stl) |  |
| p.121 | <img src="print_order_thumbs/4211122.png" width="46"> | `4211122` | **5** | [4211122.stl](4211122.stl) |  |
| p.121 | <img src="print_order_thumbs/4211129.png" width="46"> | `4211129` | **4** | [4211129.stl](4211129.stl) |  |
| p.122 | <img src="print_order_thumbs/4211044.png" width="46"> | `4211044` | **38** | [4211044.stl](4211044.stl) | ⚠ |
| p.122 | <img src="print_order_thumbs/4211055.png" width="46"> | `4211055` | **15** | [4211055.stl](4211055.stl) |  |
| p.122 | <img src="print_order_thumbs/4210635.png" width="46"> | `4210635` | **13** | [4210635.stl](4210635.stl) |  |
| p.123 | <img src="print_order_thumbs/4619636.png" width="46"> | `4619636` | **32** | [4619636.stl](4619636.stl) |  |
| p.125 | <img src="print_order_thumbs/6102774.png" width="46"> | `6102774` | **2** | [6102774.stl](6102774.stl) |  |
| p.125 | <img src="print_order_thumbs/4581225.png" width="46"> | `4581225` | **1** | [4581225.stl](4581225.stl) |  |
| p.126 | <img src="print_order_thumbs/4529240.png" width="46"> | `4529240` | **20** | [4529240.stl](4529240.stl) |  |
| p.126 | <img src="print_order_thumbs/6008715.png" width="46"> | `6008715` | **3** | [6008715.stl](6008715.stl) |  |
| p.127 | <img src="print_order_thumbs/4210788.png" width="46"> | `4210788` | **4** | [4210788.stl](4210788.stl) |  |
| p.127 | <img src="print_order_thumbs/4290149.png" width="46"> | `4290149` | **1** | [4290149.stl](4290149.stl) |  |
| p.139 | <img src="print_order_thumbs/6000606.png" width="46"> | `6000606` | **25** | [6000606.stl](6000606.stl) |  |
| p.140 | <img src="print_order_thumbs/4211067.png" width="46"> | `4211067` | **13** | [4211067.stl](4211067.stl) |  |
| p.140 | <img src="print_order_thumbs/4211039.png" width="46"> | `4211039` | **5** | [4211039.stl](4211039.stl) |  |
| p.140 | <img src="print_order_thumbs/4211081.png" width="46"> | `4211081` | **5** | [4211081.stl](4211081.stl) |  |
| p.140 | <img src="print_order_thumbs/4521512.png" width="46"> | `4521512` | **2** | [4521512.stl](4521512.stl) |  |
| p.140 | <img src="print_order_thumbs/4210984.png" width="46"> | `4210984` | **2** | [4210984.stl](4210984.stl) |  |
| p.140 | <img src="print_order_thumbs/4210967.png" width="46"> | `4210967` | **2** | [4210967.stl](4210967.stl) |  |
| p.140 | <img src="print_order_thumbs/4566028.png" width="46"> | `4566028` | **1** | [4566028.stl](4566028.stl) |  |
| p.140 | <img src="print_order_thumbs/4261117.png" width="46"> | `4261117` | **1** | [4261117.stl](4261117.stl) |  |
| p.142 | <img src="print_order_thumbs/4540386.png" width="46"> | `4540386` | **13** | [4540386.stl](4540386.stl) |  |
| p.142 | <img src="print_order_thumbs/4210900.png" width="46"> | `4210900` | **5** | [4210900.stl](4210900.stl) |  |
| p.142 | <img src="print_order_thumbs/4210782.png" width="46"> | `4210782` | **3** | [4210782.stl](4210782.stl) |  |
| p.142 | <img src="print_order_thumbs/6063616.png" width="46"> | `6063616` | **1** | [6063616.stl](6063616.stl) |  |
| p.142 | <img src="print_order_thumbs/4290150.png" width="46"> | `4290150` | **1** | [4290150.stl](4290150.stl) |  |
| p.145 | <img src="print_order_thumbs/6071226.png" width="46"> | `6071226` | **139** | [6071226.stl](6071226.stl) |  |
| p.149 | <img src="print_order_thumbs/4211135.png" width="46"> | `4211135` | **40** | [4211135.stl](4211135.stl) |  |
| p.149 | <img src="print_order_thumbs/4210676.png" width="46"> | `4210676` | **20** | [4210676.stl](4210676.stl) |  |
| p.150 | <img src="print_order_thumbs/6152814.png" width="46"> | `6152814` | **4** | [6152814.stl](6152814.stl) |  |
| p.151 | <img src="print_order_thumbs/4210660.png" width="46"> | `4210660` | **14** | [4210660.stl](4210660.stl) |  |
| p.151 | <img src="print_order_thumbs/4528323.png" width="46"> | `4528323` | **2** | [4528323.stl](4528323.stl) |  |
| p.151 | <img src="print_order_thumbs/6119118.png" width="46"> | `6119118` | **2** | [6119118.stl](6119118.stl) |  |
| p.152 | <img src="print_order_thumbs/4541191.png" width="46"> | `4541191` | **2** | [4541191.stl](4541191.stl) |  |
| p.153 | <img src="print_order_thumbs/4210651.png" width="46"> | `4210651` | **2** | [4210651.stl](4210651.stl) |  |
| p.153 | <img src="print_order_thumbs/4495931.png" width="46"> | `4495931` | **2** | [4495931.stl](4495931.stl) |  |
| p.165 | <img src="print_order_thumbs/4211046.png" width="46"> | `4211046` | **12** | [4211046.stl](4211046.stl) |  |
| p.166 | <img src="print_order_thumbs/4211056.png" width="46"> | `4211056` | **21** | [4211056.stl](4211056.stl) |  |
| p.166 | <img src="print_order_thumbs/4211115.png" width="46"> | `4211115` | **2** | [4211115.stl](4211115.stl) |  |
| p.166 | <img src="print_order_thumbs/4595710.png" width="46"> | `4595710` | **1** | [4595710.stl](4595710.stl) |  |
| p.169 | <img src="print_order_thumbs/4211107.png" width="46"> | `4211107` | **3** | [4211107.stl](4211107.stl) |  |
| p.172 | <img src="print_order_thumbs/4211053.png" width="46"> | `4211053` | **22** | [4211053.stl](4211053.stl) |  |
| p.172 | <img src="print_order_thumbs/4210815.png" width="46"> | `4210815` | **2** | [4210815.stl](4210815.stl) |  |
| p.175 | <img src="print_order_thumbs/6039176.png" width="46"> | `6039176` | **14** | [6039176.stl](6039176.stl) |  |
| p.175 | <img src="print_order_thumbs/4529727.png" width="46"> | `4529727` | **8** | [4529727.stl](4529727.stl) |  |
| p.177 | <img src="print_order_thumbs/4632574.png" width="46"> | `4632574` | **10** | [4632574.stl](4632574.stl) |  |
| p.177 | <img src="print_order_thumbs/4611703.png" width="46"> | `4611703` | **10** | [4611703.stl](4611703.stl) |  |
| p.178 | <img src="print_order_thumbs/6015890.png" width="46"> | `6015890` | **7** | [6015890.stl](6015890.stl) |  |
| p.178 | <img src="print_order_thumbs/4211054.png" width="46"> | `4211054` | **6** | [4211054.stl](4211054.stl) |  |
| p.178 | <img src="print_order_thumbs/4211105.png" width="46"> | `4211105` | **3** | [4211105.stl](4211105.stl) |  |
| p.179 | <img src="print_order_thumbs/4210872.png" width="46"> | `4210872` | **1** | [4210872.stl](4210872.stl) |  |
| p.180 | <img src="print_order_thumbs/4529728.png" width="46"> | `4529728` | **8** | [4529728.stl](4529728.stl) |  |
| p.183 | <img src="print_order_thumbs/4210724.png" width="46"> | `4210724` | **20** | [4210724.stl](4210724.stl) |  |
| p.184 | <img src="print_order_thumbs/4261908.png" width="46"> | `4261908` | **4** | [4261908.stl](4261908.stl) |  |
| p.186 | <img src="print_order_thumbs/4211098.png" width="46"> | `4211098` | **32** | [4211098.stl](4211098.stl) |  |
| p.186 | <img src="print_order_thumbs/4210639.png" width="46"> | `4210639` | **6** | [4210639.stl](4210639.stl) |  |
| p.194 | <img src="print_order_thumbs/4210633.png" width="46"> | `4210633` | **56** | [4210633.stl](4210633.stl) |  |
| p.194 | <img src="print_order_thumbs/4211133.png" width="46"> | `4211133` | **10** | [4211133.stl](4211133.stl) |  |
| p.194 | <img src="print_order_thumbs/4210882.png" width="46"> | `4210882` | **2** | [4210882.stl](4210882.stl) |  |
| p.196 | <img src="print_order_thumbs/4579354.png" width="46"> | `4579354` | **6** | [4579354.stl](4579354.stl) |  |
| p.196 | <img src="print_order_thumbs/4210848.png" width="46"> | `4210848` | **2** | [4210848.stl](4210848.stl) |  |
| p.198 | <img src="print_order_thumbs/4211093.png" width="46"> | `4211093` | **2** | [4211093.stl](4211093.stl) |  |
| p.204 | <img src="print_order_thumbs/4210762.png" width="46"> | `4210762` | **12** | [4210762.stl](4210762.stl) |  |
| p.204 | <img src="print_order_thumbs/4211111.png" width="46"> | `4211111` | **4** | [4211111.stl](4211111.stl) |  |
| p.216 | <img src="print_order_thumbs/4211002.png" width="46"> | `4211002` | **8** | [4211002.stl](4211002.stl) |  |
| p.216 | <img src="print_order_thumbs/4211061.png" width="46"> | `4211061` | **2** | [4211061.stl](4211061.stl) |  |
| p.226 | <img src="print_order_thumbs/4226358.png" width="46"> | `4226358` | **1** | [4226358.stl](4226358.stl) |  |
| p.244 | <img src="print_order_thumbs/4210678.png" width="46"> | `4210678` | **3** | [4210678.stl](4210678.stl) |  |
| p.256 | <img src="print_order_thumbs/4211064.png" width="46"> | `4211064` | **2** | [4211064.stl](4211064.stl) |  |
| p.263 | <img src="print_order_thumbs/6015356.png" width="46"> | `6015356` | **1** | [6015356.stl](6015356.stl) |  |
| p.276 | <img src="print_order_thumbs/4210892.png" width="46"> | `4210892` | **14** | [4210892.stl](4210892.stl) |  |
| p.276 | <img src="print_order_thumbs/4210636.png" width="46"> | `4210636` | **5** | [4210636.stl](4210636.stl) |  |
| p.276 | <img src="print_order_thumbs/4211095.png" width="46"> | `4211095` | **4** | [4211095.stl](4211095.stl) |  |
| p.280 | <img src="print_order_thumbs/4580437.png" width="46"> | `4580437` | **1** | [4580437.stl](4580437.stl) |  |
| p.282 | <img src="print_order_thumbs/4211128.png" width="46"> | `4211128` | **1** | [4211128.stl](4211128.stl) |  |
| p.284 | <img src="print_order_thumbs/4623236.png" width="46"> | `4623236` | **2** | [4623236.stl](4623236.stl) |  |
| p.284 | <img src="print_order_thumbs/4289542.png" width="46"> | `4289542` | **1** | [4289542.stl](4289542.stl) |  |
| p.291 | <img src="print_order_thumbs/4648256.png" width="46"> | `4648256` | **2** | [4648256.stl](4648256.stl) |  |
| p.293 | <img src="print_order_thumbs/4210997.png" width="46"> | `4210997` | **4** | [4210997.stl](4210997.stl) | ⚠ |
| p.311 | <img src="print_order_thumbs/6172811.png" width="46"> | `6172811` | **6** | [6172811.stl](6172811.stl) |  |
| p.319 | <img src="print_order_thumbs/4211096.png" width="46"> | `4211096` | **8** | [4211096.stl](4211096.stl) | ⚠ |
| p.320 | <img src="print_order_thumbs/4211127.png" width="46"> | `4211127` | **4** | [4211127.stl](4211127.stl) |  |
| p.324 | <img src="print_order_thumbs/4210658.png" width="46"> | `4210658` | **7** | [4210658.stl](4210658.stl) |  |
| p.324 | <img src="print_order_thumbs/4223767.png" width="46"> | `4223767` | **6** | [4223767.stl](4223767.stl) |  |
| p.332 | <img src="print_order_thumbs/6117972.png" width="46"> | `6117972` | **16** | [6117972.stl](6117972.stl) |  |
| p.332 | <img src="print_order_thumbs/4211085.png" width="46"> | `4211085` | **2** | [4211085.stl](4211085.stl) |  |
| p.333 | <img src="print_order_thumbs/6042955.png" width="46"> | `6042955` | **16** | [6042955.stl](6042955.stl) |  |
| p.333 | <img src="print_order_thumbs/4211106.png" width="46"> | `4211106` | **5** | [4211106.stl](4211106.stl) |  |
| p.335 | <img src="print_order_thumbs/4211045.png" width="46"> | `4211045` | **11** | [4211045.stl](4211045.stl) |  |
| p.337 | <img src="print_order_thumbs/6195331.png" width="46"> | `6195331` | **2** | [6195331.stl](6195331.stl) |  |
| p.341 | <img src="print_order_thumbs/4211553.png" width="46"> | `4211553` | **6** | [4211553.stl](4211553.stl) |  |
| p.346 | <img src="print_order_thumbs/6168647.png" width="46"> | `6168647` | **26** | [6168647.stl](6168647.stl) |  |
| p.346 | <img src="print_order_thumbs/6052204.png" width="46"> | `6052204` | **3** | [6052204.stl](6052204.stl) |  |
| p.351 | <img src="print_order_thumbs/6190437.png" width="46"> | `6190437` | **4** | [6190437.stl](6190437.stl) |  |
| p.357 | <img src="print_order_thumbs/6044729.png" width="46"> | `6044729` | **5** | [6044729.stl](6044729.stl) |  |
| p.361 | <img src="print_order_thumbs/6069164.png" width="46"> | `6069164` | **5** | [6069164.stl](6069164.stl) |  |
| p.364 | <img src="print_order_thumbs/6100030.png" width="46"> | `6100030` | **6** | [6100030.stl](6100030.stl) |  |
| p.364 | <img src="print_order_thumbs/6146321.png" width="46"> | `6146321` | **2** | [6146321.stl](6146321.stl) |  |
| p.367 | <img src="print_order_thumbs/4567887.png" width="46"> | `4567887` | **1** | [4567887.stl](4567887.stl) |  |
| p.373 | <img src="print_order_thumbs/4225733.png" width="46"> | `4225733` | **3** | [4225733.stl](4225733.stl) |  |
| p.376 | <img src="print_order_thumbs/4521572.png" width="46"> | `4521572` | **2** | [4521572.stl](4521572.stl) |  |
| p.386 | <img src="print_order_thumbs/4210869.png" width="46"> | `4210869` | **4** | [4210869.stl](4210869.stl) |  |
| p.395 | <img src="print_order_thumbs/6123814.png" width="46"> | `6123814` | **2** | [6123814.stl](6123814.stl) |  |
| p.402 | <img src="print_order_thumbs/4211066.png" width="46"> | `4211066` | **10** | [4211066.stl](4211066.stl) |  |
| p.402 | <img src="print_order_thumbs/4124096.png" width="46"> | `4124096` | **6** | [4124096.stl](4124096.stl) |  |
| p.404 | <img src="print_order_thumbs/4210726.png" width="46"> | `4210726` | **5** | [4210726.stl](4210726.stl) |  |
| p.405 | <img src="print_order_thumbs/6056296.png" width="46"> | `6056296` | **1** | [6056296.stl](6056296.stl) |  |
| p.405 | <img src="print_order_thumbs/6055313.png" width="46"> | `6055313` | **1** | [6055313.stl](6055313.stl) |  |
| p.429 | <img src="print_order_thumbs/4212075.png" width="46"> | `4212075` | **2** | [4212075.stl](4212075.stl) |  |
| p.433 | <img src="print_order_thumbs/6019987.png" width="46"> | `6019987` | **3** | [6019987.stl](6019987.stl) |  |
| p.436 | <img src="print_order_thumbs/4246896.png" width="46"> | `4246896` | **6** | [4246896.stl](4246896.stl) |  |
| p.444 | <img src="print_order_thumbs/4211029.png" width="46"> | `4211029` | **2** | [4211029.stl](4211029.stl) |  |
| p.444 | <img src="print_order_thumbs/4587212.png" width="46"> | `4587212` | **2** | [4587212.stl](4587212.stl) |  |
| p.451 | <img src="print_order_thumbs/4211051.png" width="46"> | `4211051` | **6** | [4211051.stl](4211051.stl) |  |
| p.452 | <img src="print_order_thumbs/4547958.png" width="46"> | `4547958` | **4** | [4547958.stl](4547958.stl) |  |
| p.458 | <img src="print_order_thumbs/4211104.png" width="46"> | `4211104` | **1** | [4211104.stl](4211104.stl) |  |
| p.461 | <img src="print_order_thumbs/6177079.png" width="46"> | `6177079` | **2** | [6177079.stl](6177079.stl) |  |
| p.482 | <img src="print_order_thumbs/4294180.png" width="46"> | `4294180` | **1** | [4294180.stl](4294180.stl) |  |

### Black — 80 parts, 772 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.48 | <img src="print_order_thumbs/4121715.png" width="46"> | `4121715` | **269** | [4121715.stl](4121715.stl) |  |
| p.48 | <img src="print_order_thumbs/6170702.png" width="46"> | `6170702` | **34** | [6170702.stl](6170702.stl) |  |
| p.48 | <img src="print_order_thumbs/4107558.png" width="46"> | `4107558` | **14** | [4107558.stl](4107558.stl) |  |
| p.48 | <img src="print_order_thumbs/370626.png" width="46"> | `370626` | **8** | [370626.stl](370626.stl) |  |
| p.49 | <img src="print_order_thumbs/244526.png" width="46"> | `244526` | **6** | [244526.stl](244526.stl) |  |
| p.49 | <img src="print_order_thumbs/370526.png" width="46"> | `370526` | **4** | [370526.stl](370526.stl) |  |
| p.50 | <img src="print_order_thumbs/4289538.png" width="46"> | `4289538` | **3** | [4289538.stl](4289538.stl) | ⚠ |
| p.51 | <img src="print_order_thumbs/389426.png" width="46"> | `389426` | **4** | [389426.stl](389426.stl) |  |
| p.57 | <img src="print_order_thumbs/3200126.png" width="46"> | `3200126` | **14** | [3200126.stl](3200126.stl) |  |
| p.58 | <img src="print_order_thumbs/4508553.png" width="46"> | `4508553` | **1** | [4508553.stl](4508553.stl) |  |
| p.60 | <img src="print_order_thumbs/6055630.png" width="46"> | `6055630` | **43** | [6055630.stl](6055630.stl) |  |
| p.63 | <img src="print_order_thumbs/4188143.png" width="46"> | `4188143` | **8** | [4188143.stl](4188143.stl) |  |
| p.63 | <img src="print_order_thumbs/4514845.png" width="46"> | `4514845` | **1** | [4514845.stl](4514845.stl) |  |
| p.70 | <img src="print_order_thumbs/4144025.png" width="46"> | `4144025` | **12** | [4144025.stl](4144025.stl) |  |
| p.88 | <img src="print_order_thumbs/4144024.png" width="46"> | `4144024` | **2** | [4144024.stl](4144024.stl) | ⚠ |
| p.89 | <img src="print_order_thumbs/428226.png" width="46"> | `428226` | **4** | [428226.stl](428226.stl) |  |
| p.106 | <img src="print_order_thumbs/370826.png" width="46"> | `370826` | **7** | [370826.stl](370826.stl) |  |
| p.110 | <img src="print_order_thumbs/6172383.png" width="46"> | `6172383` | **7** | [6172383.stl](6172383.stl) |  |
| p.110 | <img src="print_order_thumbs/4504382.png" width="46"> | `4504382` | **2** | [4504382.stl](4504382.stl) |  |
| p.110 | <img src="print_order_thumbs/242026.png" width="46"> | `242026` | **2** | [242026.stl](242026.stl) |  |
| p.114 | <img src="print_order_thumbs/4548180.png" width="46"> | `4548180` | **6** | [4548180.stl](4548180.stl) |  |
| p.116 | <img src="print_order_thumbs/4556158.png" width="46"> | `4556158` | **6** | [4556158.stl](4556158.stl) | ⚠⚠ |
| p.117 | <img src="print_order_thumbs/4198367.png" width="46"> | `4198367` | **1** | [4198367.stl](4198367.stl) |  |
| p.118 | <img src="print_order_thumbs/6093525.png" width="46"> | `6093525` | **1** | [6093525.stl](6093525.stl) |  |
| p.118 | <img src="print_order_thumbs/6001494.png" width="46"> | `6001494` | **1** | [6001494.stl](6001494.stl) |  |
| p.118 | <img src="print_order_thumbs/4140801.png" width="46"> | `4140801` | **1** | [4140801.stl](4140801.stl) |  |
| p.121 | <img src="print_order_thumbs/4162443.png" width="46"> | `4162443` | **6** | [4162443.stl](4162443.stl) |  |
| p.121 | <img src="print_order_thumbs/306926.png" width="46"> | `306926` | **3** | [306926.stl](306926.stl) |  |
| p.121 | <img src="print_order_thumbs/300126.png" width="46"> | `300126` | **3** | [300126.stl](300126.stl) |  |
| p.121 | <img src="print_order_thumbs/4560182.png" width="46"> | `4560182` | **1** | [4560182.stl](4560182.stl) |  |
| p.121 | <img src="print_order_thumbs/301026.png" width="46"> | `301026` | **1** | [301026.stl](301026.stl) |  |
| p.124 | <img src="print_order_thumbs/368026.png" width="46"> | `368026` | **1** | [368026.stl](368026.stl) | ⚠ |
| p.125 | <img src="print_order_thumbs/302426.png" width="46"> | `302426` | **2** | [302426.stl](302426.stl) |  |
| p.125 | <img src="print_order_thumbs/6047276.png" width="46"> | `6047276` | **1** | [6047276.stl](6047276.stl) |  |
| p.125 | <img src="print_order_thumbs/4140588.png" width="46"> | `4140588` | **1** | [4140588.stl](4140588.stl) |  |
| p.127 | <img src="print_order_thumbs/403226.png" width="46"> | `403226` | **5** | [403226.stl](403226.stl) |  |
| p.128 | <img src="print_order_thumbs/6196108.png" width="46"> | `6196108` | **1** | [6196108.stl](6196108.stl) |  |
| p.139 | <img src="print_order_thumbs/6121725.png" width="46"> | `6121725` | **1** | [6121725.stl](6121725.stl) | ⚠⚠ |
| p.140 | <img src="print_order_thumbs/241226.png" width="46"> | `241226` | **102** | [241226.stl](241226.stl) |  |
| p.140 | <img src="print_order_thumbs/6066102.png" width="46"> | `6066102` | **16** | [6066102.stl](6066102.stl) |  |
| p.147 | <img src="print_order_thumbs/300326.png" width="46"> | `300326` | **3** | [300326.stl](300326.stl) |  |
| p.148 | <img src="print_order_thumbs/362326.png" width="46"> | `362326` | **11** | [362326.stl](362326.stl) |  |
| p.148 | <img src="print_order_thumbs/6146220.png" width="46"> | `6146220` | **2** | [6146220.stl](6146220.stl) |  |
| p.148 | <img src="print_order_thumbs/4205760.png" width="46"> | `4205760` | **1** | [4205760.stl](4205760.stl) | ⚠⚠ |
| p.151 | <img src="print_order_thumbs/4223247.png" width="46"> | `4223247` | **4** | [4223247.stl](4223247.stl) |  |
| p.152 | <img src="print_order_thumbs/459926.png" width="46"> | `459926` | **4** | [459926.stl](459926.stl) |  |
| p.152 | <img src="print_order_thumbs/303726.png" width="46"> | `303726` | **1** | [303726.stl](303726.stl) |  |
| p.153 | <img src="print_order_thumbs/6089119.png" width="46"> | `6089119` | **21** | [6089119.stl](6089119.stl) |  |
| p.171 | <img src="print_order_thumbs/6000650.png" width="46"> | `6000650` | **2** | [6000650.stl](6000650.stl) | ⚠ |
| p.183 | <img src="print_order_thumbs/4120017.png" width="46"> | `4120017` | **20** | [4120017.stl](4120017.stl) |  |
| p.185 | <img src="print_order_thumbs/4265484.png" width="46"> | `4265484` | **12** | [4265484.stl](4265484.stl) | ⚠ |
| p.205 | <img src="print_order_thumbs/4107783.png" width="46"> | `4107783` | **2** | [4107783.stl](4107783.stl) |  |
| p.211 | <img src="print_order_thumbs/4164133.png" width="46"> | `4164133` | **2** | [4164133.stl](4164133.stl) | ⚠⚠ |
| p.254 | <img src="print_order_thumbs/4537551.png" width="46"> | `4537551` | **1** | [4537551.stl](4537551.stl) | ⚠⚠ |
| p.276 | <img src="print_order_thumbs/4253815.png" width="46"> | `4253815` | **8** | [4253815.stl](4253815.stl) |  |
| p.276 | <img src="print_order_thumbs/6020193.png" width="46"> | `6020193` | **6** | [6020193.stl](6020193.stl) |  |
| p.276 | <img src="print_order_thumbs/4558209.png" width="46"> | `4558209` | **2** | [4558209.stl](4558209.stl) |  |
| p.284 | <img src="print_order_thumbs/302926.png" width="46"> | `302926` | **2** | [302926.stl](302926.stl) |  |
| p.299 | <img src="print_order_thumbs/6192778.png" width="46"> | `6192778` | **2** | [6192778.stl](6192778.stl) |  |
| p.317 | <img src="print_order_thumbs/292626.png" width="46"> | `292626` | **2** | [292626.stl](292626.stl) |  |
| p.321 | <img src="print_order_thumbs/6147050.png" width="46"> | `6147050` | **17** | [6147050.stl](6147050.stl) |  |
| p.327 | <img src="print_order_thumbs/4535739.png" width="46"> | `4535739` | **2** | [4535739.stl](4535739.stl) | ⚠ |
| p.339 | <img src="print_order_thumbs/4142822.png" width="46"> | `4142822` | **4** | [4142822.stl](4142822.stl) |  |
| p.364 | <img src="print_order_thumbs/302226.png" width="46"> | `302226` | **8** | [302226.stl](302226.stl) |  |
| p.364 | <img src="print_order_thumbs/6192346.png" width="46"> | `6192346` | **1** | [6192346.stl](6192346.stl) |  |
| p.365 | <img src="print_order_thumbs/383226.png" width="46"> | `383226` | **1** | [383226.stl](383226.stl) |  |
| p.371 | <img src="print_order_thumbs/303526.png" width="46"> | `303526` | **2** | [303526.stl](303526.stl) |  |
| p.412 | <img src="print_order_thumbs/393826.png" width="46"> | `393826` | **2** | [393826.stl](393826.stl) |  |
| p.422 | <img src="print_order_thumbs/4558957.png" width="46"> | `4558957` | **1** | [4558957.stl](4558957.stl) |  |
| p.427 | <img src="print_order_thumbs/4183060.png" width="46"> | `4183060` | **1** | [4183060.stl](4183060.stl) |  |
| p.433 | <img src="print_order_thumbs/300426.png" width="46"> | `300426` | **1** | [300426.stl](300426.stl) |  |
| p.434 | <img src="print_order_thumbs/6069000.png" width="46"> | `6069000` | **7** | [6069000.stl](6069000.stl) |  |
| p.434 | <img src="print_order_thumbs/428626.png" width="46"> | `428626` | **3** | [428626.stl](428626.stl) |  |
| p.436 | <img src="print_order_thumbs/4114689.png" width="46"> | `4114689` | **1** | [4114689.stl](4114689.stl) |  |
| p.441 | <img src="print_order_thumbs/4181144.png" width="46"> | `4181144` | **1** | [4181144.stl](4181144.stl) |  |
| p.450 | <img src="print_order_thumbs/4535765.png" width="46"> | `4535765` | **2** | [4535765.stl](4535765.stl) | ⚠⚠ |
| p.450 | <img src="print_order_thumbs/4598528.png" width="46"> | `4598528` | **1** | [4598528.stl](4598528.stl) |  |
| p.460 | <img src="print_order_thumbs/4603646.png" width="46"> | `4603646` | **1** | [4603646.stl](4603646.stl) |  |
| p.469 | <img src="print_order_thumbs/4558954.png" width="46"> | `4558954` | **1** | [4558954.stl](4558954.stl) | ⚠⚠ |
| p.480 | <img src="print_order_thumbs/303926.png" width="46"> | `303926` | **2** | [303926.stl](303926.stl) | ⚠ |

### Dark Tan — 25 parts, 473 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.56 | <img src="print_order_thumbs/4507047.png" width="46"> | `4507047` | **10** | [4507047.stl](4507047.stl) |  |
| p.58 | <img src="print_order_thumbs/4528604.png" width="46"> | `4528604` | **243** | [4528604.stl](4528604.stl) |  |
| p.105 | <img src="print_order_thumbs/6092591.png" width="46"> | `6092591` | **32** | [6092591.stl](6092591.stl) |  |
| p.116 | <img src="print_order_thumbs/6035540.png" width="46"> | `6035540` | **26** | [6035540.stl](6035540.stl) |  |
| p.116 | <img src="print_order_thumbs/4616711.png" width="46"> | `4616711` | **1** | [4616711.stl](4616711.stl) |  |
| p.125 | <img src="print_order_thumbs/6003379.png" width="46"> | `6003379` | **3** | [6003379.stl](6003379.stl) |  |
| p.149 | <img src="print_order_thumbs/4267874.png" width="46"> | `4267874` | **14** | [4267874.stl](4267874.stl) |  |
| p.150 | <img src="print_order_thumbs/6126075.png" width="46"> | `6126075` | **1** | [6126075.stl](6126075.stl) |  |
| p.166 | <img src="print_order_thumbs/4595712.png" width="46"> | `4595712` | **2** | [4595712.stl](4595712.stl) |  |
| p.179 | <img src="print_order_thumbs/6015452.png" width="46"> | `6015452` | **2** | [6015452.stl](6015452.stl) |  |
| p.179 | <img src="print_order_thumbs/6002843.png" width="46"> | `6002843` | **1** | [6002843.stl](6002843.stl) |  |
| p.194 | <img src="print_order_thumbs/6146462.png" width="46"> | `6146462` | **1** | [6146462.stl](6146462.stl) |  |
| p.196 | <img src="print_order_thumbs/6055172.png" width="46"> | `6055172` | **38** | [6055172.stl](6055172.stl) |  |
| p.226 | <img src="print_order_thumbs/6109751.png" width="46"> | `6109751` | **4** | [6109751.stl](6109751.stl) |  |
| p.227 | <img src="print_order_thumbs/4626904.png" width="46"> | `4626904` | **35** | [4626904.stl](4626904.stl) |  |
| p.227 | <img src="print_order_thumbs/4549436.png" width="46"> | `4549436` | **14** | [4549436.stl](4549436.stl) |  |
| p.232 | <img src="print_order_thumbs/6151537.png" width="46"> | `6151537` | **10** | [6151537.stl](6151537.stl) |  |
| p.233 | <img src="print_order_thumbs/4246957.png" width="46"> | `4246957` | **3** | [4246957.stl](4246957.stl) |  |
| p.291 | <img src="print_order_thumbs/6028018.png" width="46"> | `6028018` | **2** | [6028018.stl](6028018.stl) |  |
| p.299 | <img src="print_order_thumbs/4496699.png" width="46"> | `4496699` | **1** | [4496699.stl](4496699.stl) |  |
| p.307 | <img src="print_order_thumbs/6028022.png" width="46"> | `6028022` | **3** | [6028022.stl](6028022.stl) |  |
| p.345 | <img src="print_order_thumbs/6146234.png" width="46"> | `6146234` | **10** | [6146234.stl](6146234.stl) |  |
| p.357 | <img src="print_order_thumbs/4550329.png" width="46"> | `4550329` | **5** | [4550329.stl](4550329.stl) |  |
| p.402 | <img src="print_order_thumbs/4521914.png" width="46"> | `4521914` | **10** | [4521914.stl](4521914.stl) | ⚠ |
| p.460 | <img src="print_order_thumbs/6195496.png" width="46"> | `6195496` | **2** | [6195496.stl](6195496.stl) |  |

### Tan — 29 parts, 315 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.49 | <img src="print_order_thumbs/4118790.png" width="46"> | `4118790` | **67** | [4118790.stl](4118790.stl) |  |
| p.51 | <img src="print_order_thumbs/4114324.png" width="46"> | `4114324` | **57** | [4114324.stl](4114324.stl) |  |
| p.51 | <img src="print_order_thumbs/4143409.png" width="46"> | `4143409` | **4** | [4143409.stl](4143409.stl) |  |
| p.57 | <img src="print_order_thumbs/4185273.png" width="46"> | `4185273` | **16** | [4185273.stl](4185273.stl) |  |
| p.62 | <img src="print_order_thumbs/4114001.png" width="46"> | `4114001` | **17** | [4114001.stl](4114001.stl) |  |
| p.94 | <img src="print_order_thumbs/4114026.png" width="46"> | `4114026` | **19** | [4114026.stl](4114026.stl) |  |
| p.103 | <img src="print_order_thumbs/4185177.png" width="46"> | `4185177` | **6** | [4185177.stl](4185177.stl) |  |
| p.109 | <img src="print_order_thumbs/4113916.png" width="46"> | `4113916` | **2** | [4113916.stl](4113916.stl) |  |
| p.112 | <img src="print_order_thumbs/6058091.png" width="46"> | `6058091` | **2** | [6058091.stl](6058091.stl) |  |
| p.121 | <img src="print_order_thumbs/4218749.png" width="46"> | `4218749` | **7** | [4218749.stl](4218749.stl) |  |
| p.122 | <img src="print_order_thumbs/4624086.png" width="46"> | `4624086` | **29** | [4624086.stl](4624086.stl) |  |
| p.122 | <img src="print_order_thumbs/4129996.png" width="46"> | `4129996` | **1** | [4129996.stl](4129996.stl) |  |
| p.130 | <img src="print_order_thumbs/4509897.png" width="46"> | `4509897` | **1** | [4509897.stl](4509897.stl) |  |
| p.138 | <img src="print_order_thumbs/6019724.png" width="46"> | `6019724` | **3** | [6019724.stl](6019724.stl) |  |
| p.165 | <img src="print_order_thumbs/6030980.png" width="46"> | `6030980` | **4** | [6030980.stl](6030980.stl) |  |
| p.171 | <img src="print_order_thumbs/4217562.png" width="46"> | `4217562` | **12** | [4217562.stl](4217562.stl) |  |
| p.234 | <img src="print_order_thumbs/4201062.png" width="46"> | `4201062` | **9** | [4201062.stl](4201062.stl) |  |
| p.321 | <img src="print_order_thumbs/4278422.png" width="46"> | `4278422` | **12** | [4278422.stl](4278422.stl) |  |
| p.332 | <img src="print_order_thumbs/4162465.png" width="46"> | `4162465` | **9** | [4162465.stl](4162465.stl) |  |
| p.333 | <img src="print_order_thumbs/6036487.png" width="46"> | `6036487` | **4** | [6036487.stl](6036487.stl) |  |
| p.346 | <img src="print_order_thumbs/4118866.png" width="46"> | `4118866` | **4** | [4118866.stl](4118866.stl) |  |
| p.366 | <img src="print_order_thumbs/4124455.png" width="46"> | `4124455` | **4** | [4124455.stl](4124455.stl) |  |
| p.400 | <img src="print_order_thumbs/4112982.png" width="46"> | `4112982` | **5** | [4112982.stl](4112982.stl) |  |
| p.417 | <img src="print_order_thumbs/4113993.png" width="46"> | `4113993` | **4** | [4113993.stl](4113993.stl) |  |
| p.418 | <img src="print_order_thumbs/6132769.png" width="46"> | `6132769` | **8** | [6132769.stl](6132769.stl) |  |
| p.429 | <img src="print_order_thumbs/4243824.png" width="46"> | `4243824` | **1** | [4243824.stl](4243824.stl) |  |
| p.460 | <img src="print_order_thumbs/4224793.png" width="46"> | `4224793` | **2** | [4224793.stl](4224793.stl) |  |
| p.460 | <img src="print_order_thumbs/4161734.png" width="46"> | `4161734` | **1** | [4161734.stl](4161734.stl) | ⚠ |
| p.467 | <img src="print_order_thumbs/4523145.png" width="46"> | `4523145` | **5** | [4523145.stl](4523145.stl) | ⚠ |

### White — 41 parts, 285 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.50 | <img src="print_order_thumbs/6013938.png" width="46"> | `6013938` | **3** | [6013938.stl](6013938.stl) |  |
| p.51 | <img src="print_order_thumbs/245001.png" width="46"> | `245001` | **4** | [245001.stl](245001.stl) |  |
| p.60 | <img src="print_order_thumbs/4558168.png" width="46"> | `4558168` | **1** | [4558168.stl](4558168.stl) | ⚠ |
| p.81 | <img src="print_order_thumbs/6055883.png" width="46"> | `6055883` | **8** | [6055883.stl](6055883.stl) |  |
| p.88 | <img src="print_order_thumbs/6356180.png" width="46"> | `6356180` | **8** | [6356180.STL](6356180.STL) |  |
| p.110 | <img src="print_order_thumbs/6195329.png" width="46"> | `6195329` | **2** | [6195329.stl](6195329.stl) |  |
| p.111 | <img src="print_order_thumbs/6047220.png" width="46"> | `6047220` | **2** | [6047220.stl](6047220.stl) | ⚠ |
| p.112 | <img src="print_order_thumbs/243201.png" width="46"> | `243201` | **1** | [243201.stl](243201.stl) |  |
| p.124 | <img src="print_order_thumbs/4633691.png" width="46"> | `4633691` | **21** | [4633691.stl](4633691.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/307001.png" width="46"> | `307001` | **1** | [307001.stl](307001.stl) | ⚠⚠ |
| p.124 | <img src="print_order_thumbs/300501.png" width="46"> | `300501` | **1** | [300501.stl](300501.stl) | ⚠ |
| p.130 | <img src="print_order_thumbs/4256828.png" width="46"> | `4256828` | **50** | [4256828.stl](4256828.stl) |  |
| p.136 | <img src="print_order_thumbs/4211114.png" width="46"> | `4211114` | **3** | [4211114.stl](4211114.stl) |  |
| p.139 | <img src="print_order_thumbs/302101.png" width="46"> | `302101` | **1** | [302101.stl](302101.stl) |  |
| p.139 | <img src="print_order_thumbs/6051511.png" width="46"> | `6051511` | **1** | [6051511.stl](6051511.stl) | ⚠⚠ |
| p.150 | <img src="print_order_thumbs/4217436.png" width="46"> | `4217436` | **2** | [4217436.stl](4217436.stl) |  |
| p.166 | <img src="print_order_thumbs/4206482.png" width="46"> | `4206482` | **66** | [4206482.stl](4206482.stl) |  |
| p.171 | <img src="print_order_thumbs/6190258.png" width="46"> | `6190258` | **6** | [6190258.stl](6190258.stl) |  |
| p.178 | <img src="print_order_thumbs/303401.png" width="46"> | `303401` | **2** | [303401.stl](303401.stl) | ⚠⚠ |
| p.178 | <img src="print_order_thumbs/4501853.png" width="46"> | `4501853` | **1** | [4501853.stl](4501853.stl) |  |
| p.192 | <img src="print_order_thumbs/4118981.png" width="46"> | `4118981` | **6** | [4118981.stl](4118981.stl) | ⚠ |
| p.227 | <img src="print_order_thumbs/6104805.png" width="46"> | `6104805` | **16** | [6104805.stl](6104805.stl) |  |
| p.254 | <img src="print_order_thumbs/4160215.png" width="46"> | `4160215` | **2** | [4160215.stl](4160215.stl) | ⚠ |
| p.270 | <img src="print_order_thumbs/6061024.png" width="46"> | `6061024` | **22** | [6061024.stl](6061024.stl) |  |
| p.319 | <img src="print_order_thumbs/4527945.png" width="46"> | `4527945` | **4** | [4527945.stl](4527945.stl) |  |
| p.319 | <img src="print_order_thumbs/416201.png" width="46"> | `416201` | **1** | [416201.stl](416201.stl) |  |
| p.324 | <img src="print_order_thumbs/6054858.png" width="46"> | `6054858` | **6** | [6054858.stl](6054858.stl) |  |
| p.326 | <img src="print_order_thumbs/4509912.png" width="46"> | `4509912` | **2** | [4509912.stl](4509912.stl) | ⚠ |
| p.346 | <img src="print_order_thumbs/370001.png" width="46"> | `370001` | **4** | [370001.stl](370001.stl) | ⚠⚠ |
| p.346 | <img src="print_order_thumbs/300901.png" width="46"> | `300901` | **3** | [300901.stl](300901.stl) |  |
| p.349 | <img src="print_order_thumbs/6188400.png" width="46"> | `6188400` | **8** | [6188400.stl](6188400.stl) | ⚠ |
| p.377 | <img src="print_order_thumbs/4666579.png" width="46"> | `4666579` | **6** | [4666579.stl](4666579.stl) |  |
| p.403 | <img src="print_order_thumbs/303501.png" width="46"> | `303501` | **1** | [303501.stl](303501.stl) |  |
| p.433 | <img src="print_order_thumbs/6058177.png" width="46"> | `6058177` | **1** | [6058177.stl](6058177.stl) | ⚠⚠ |
| p.434 | <img src="print_order_thumbs/302401.png" width="46"> | `302401` | **2** | [302401.stl](302401.stl) | ⚠ |
| p.434 | <img src="print_order_thumbs/4121932.png" width="46"> | `4121932` | **1** | [4121932.stl](4121932.stl) | ⚠⚠ |
| p.443 | <img src="print_order_thumbs/4167842.png" width="46"> | `4167842` | **2** | [4167842.STL](4167842.STL) |  |
| p.452 | <img src="print_order_thumbs/371001.png" width="46"> | `371001` | **4** | [371001.stl](371001.stl) |  |
| p.458 | <img src="print_order_thumbs/4515337.png" width="46"> | `4515337` | **1** | [4515337.stl](4515337.stl) | ⚠ |
| p.480 | <img src="print_order_thumbs/4654432.png" width="46"> | `4654432` | **1** | [4654432.stl](4654432.stl) | ⚠⚠ |
| p.482 | <img src="print_order_thumbs/4556152.png" width="46"> | `4556152` | **8** | [4556152.stl](4556152.stl) | ⚠ |

### Blue — 12 parts, 219 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.49 | <img src="print_order_thumbs/4143005.png" width="46"> | `4143005` | **29** | [4143005.stl](4143005.stl) | ⚠ |
| p.60 | <img src="print_order_thumbs/4514553.png" width="46"> | `4514553` | **139** | [4514553.stl](4514553.stl) |  |
| p.228 | <img src="print_order_thumbs/302223.png" width="46"> | `302223` | **17** | [302223.stl](302223.stl) |  |
| p.229 | <img src="print_order_thumbs/244523.png" width="46"> | `244523` | **2** | [244523.stl](244523.stl) |  |
| p.229 | <img src="print_order_thumbs/389523.png" width="46"> | `389523` | **2** | [389523.stl](389523.stl) |  |
| p.254 | <img src="print_order_thumbs/4583862.png" width="46"> | `4583862` | **2** | [4583862.stl](4583862.stl) |  |
| p.274 | <img src="print_order_thumbs/302023.png" width="46"> | `302023` | **2** | [302023.stl](302023.stl) |  |
| p.319 | <img src="print_order_thumbs/370923.png" width="46"> | `370923` | **2** | [370923.stl](370923.stl) |  |
| p.320 | <img src="print_order_thumbs/6033353.png" width="46"> | `6033353` | **4** | [6033353.stl](6033353.stl) |  |
| p.346 | <img src="print_order_thumbs/300523.png" width="46"> | `300523` | **10** | [300523.stl](300523.stl) |  |
| p.403 | <img src="print_order_thumbs/242023.png" width="46"> | `242023` | **2** | [242023.stl](242023.stl) |  |
| p.452 | <img src="print_order_thumbs/4186834.png" width="46"> | `4186834` | **8** | [4186834.stl](4186834.stl) | ⚠ |

### Dark Red — 27 parts, 170 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.93 | <img src="print_order_thumbs/4539076.png" width="46"> | `4539076` | **10** | [4539076.stl](4539076.stl) |  |
| p.117 | <img src="print_order_thumbs/4539102.png" width="46"> | `4539102` | **4** | [4539102.stl](4539102.stl) | ⚠ |
| p.117 | <img src="print_order_thumbs/6206250.png" width="46"> | `6206250` | **4** | [6206250.stl](6206250.stl) | ⚠ |
| p.128 | <img src="print_order_thumbs/4142865.png" width="46"> | `4142865` | **11** | [4142865.stl](4142865.stl) |  |
| p.175 | <img src="print_order_thumbs/4539071.png" width="46"> | `4539071` | **33** | [4539071.stl](4539071.stl) |  |
| p.175 | <img src="print_order_thumbs/4539090.png" width="46"> | `4539090` | **7** | [4539090.stl](4539090.stl) |  |
| p.180 | <img src="print_order_thumbs/4539097.png" width="46"> | `4539097` | **14** | [4539097.stl](4539097.stl) |  |
| p.180 | <img src="print_order_thumbs/4539060.png" width="46"> | `4539060` | **6** | [4539060.stl](4539060.stl) |  |
| p.180 | <img src="print_order_thumbs/4550169.png" width="46"> | `4550169` | **3** | [4550169.stl](4550169.stl) | ⚠ |
| p.180 | <img src="print_order_thumbs/4539061.png" width="46"> | `4539061` | **1** | [4539061.stl](4539061.stl) |  |
| p.194 | <img src="print_order_thumbs/3005741.png" width="46"> | `3005741` | **3** | [3005741.STL](3005741.STL) | ⚠⚠ |
| p.199 | <img src="print_order_thumbs/4539062.png" width="46"> | `4539062` | **29** | [4539062.stl](4539062.stl) |  |
| p.270 | <img src="print_order_thumbs/4118897.png" width="46"> | `4118897` | **8** | [4118897.stl](4118897.stl) |  |
| p.288 | <img src="print_order_thumbs/4585751.png" width="46"> | `4585751` | **4** | [4585751.stl](4585751.stl) |  |
| p.303 | <img src="print_order_thumbs/4539105.png" width="46"> | `4539105` | **4** | [4539105.stl](4539105.stl) |  |
| p.303 | <img src="print_order_thumbs/6173167.png" width="46"> | `6173167` | **1** | [6173167.stl](6173167.stl) |  |
| p.310 | <img src="print_order_thumbs/6071222.png" width="46"> | `6071222` | **4** | [6071222.stl](6071222.stl) |  |
| p.335 | <img src="print_order_thumbs/4590811.png" width="46"> | `4590811` | **4** | [4590811.stl](4590811.stl) | ⚠ |
| p.335 | <img src="print_order_thumbs/6042953.png" width="46"> | `6042953` | **4** | [6042953.stl](6042953.stl) |  |
| p.335 | <img src="print_order_thumbs/4650862.png" width="46"> | `4650862` | **4** | [4650862.stl](4650862.stl) |  |
| p.383 | <img src="print_order_thumbs/6008595.png" width="46"> | `6008595` | **2** | [6008595.stl](6008595.stl) |  |
| p.386 | <img src="print_order_thumbs/4583299.png" width="46"> | `4583299` | **1** | [4583299.stl](4583299.stl) |  |
| p.389 | <img src="print_order_thumbs/4539064.png" width="46"> | `4539064` | **1** | [4539064.stl](4539064.stl) |  |
| p.419 | <img src="print_order_thumbs/4541544.png" width="46"> | `4541544` | **4** | [4541544.stl](4541544.stl) |  |
| p.426 | <img src="print_order_thumbs/6008593.png" width="46"> | `6008593` | **1** | [6008593.stl](6008593.stl) |  |
| p.463 | <img src="print_order_thumbs/6173168.png" width="46"> | `6173168` | **2** | [6173168.stl](6173168.stl) |  |
| p.463 | <img src="print_order_thumbs/4539070.png" width="46"> | `4539070` | **1** | [4539070.stl](4539070.stl) |  |

### Red — 14 parts, 94 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.48 | <img src="print_order_thumbs/370221.png" width="46"> | `370221` | **2** | [370221.stl](370221.stl) |  |
| p.60 | <img src="print_order_thumbs/4153718.png" width="46"> | `4153718` | **26** | [4153718.stl](4153718.stl) |  |
| p.88 | <img src="print_order_thumbs/6173126.png" width="46"> | `6173126` | **6** | [6173126.stl](6173126.stl) | ⚠ |
| p.118 | <img src="print_order_thumbs/4495933.png" width="46"> | `4495933` | **4** | [4495933.stl](4495933.stl) |  |
| p.127 | <img src="print_order_thumbs/403221.png" width="46"> | `403221` | **2** | [403221.stl](403221.stl) |  |
| p.319 | <img src="print_order_thumbs/6099736.png" width="46"> | `6099736` | **8** | [6099736.stl](6099736.stl) |  |
| p.321 | <img src="print_order_thumbs/4140806.png" width="46"> | `4140806` | **20** | [4140806.stl](4140806.stl) |  |
| p.321 | <img src="print_order_thumbs/4514843.png" width="46"> | `4514843` | **4** | [4514843.stl](4514843.stl) |  |
| p.347 | <img src="print_order_thumbs/389421.png" width="46"> | `389421` | **4** | [389421.stl](389421.stl) |  |
| p.349 | <img src="print_order_thumbs/4631877.png" width="46"> | `4631877` | **8** | [4631877.stl](4631877.stl) |  |
| p.418 | <img src="print_order_thumbs/300121.png" width="46"> | `300121` | **4** | [300121.stl](300121.stl) |  |
| p.433 | <img src="print_order_thumbs/301021.png" width="46"> | `301021` | **2** | [301021.stl](301021.stl) |  |
| p.435 | <img src="print_order_thumbs/4569056.png" width="46"> | `4569056` | **2** | [4569056.stl](4569056.stl) |  |
| p.451 | <img src="print_order_thumbs/303921.png" width="46"> | `303921` | **2** | [303921.stl](303921.stl) |  |

### Yellow — 14 parts, 81 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.70 | <img src="print_order_thumbs/371024.png" width="46"> | `371024` | **6** | [371024.stl](371024.stl) |  |
| p.106 | <img src="print_order_thumbs/6130007.png" width="46"> | `6130007` | **28** | [6130007.stl](6130007.stl) |  |
| p.106 | <img src="print_order_thumbs/303424.png" width="46"> | `303424` | **4** | [303424.stl](303424.stl) |  |
| p.127 | <img src="print_order_thumbs/403224.png" width="46"> | `403224` | **2** | [403224.stl](403224.stl) |  |
| p.227 | <img src="print_order_thumbs/4141630.png" width="46"> | `4141630` | **6** | [4141630.stl](4141630.stl) |  |
| p.270 | <img src="print_order_thumbs/4519010.png" width="46"> | `4519010` | **4** | [4519010.stl](4519010.stl) |  |
| p.271 | <img src="print_order_thumbs/4199345.png" width="46"> | `4199345` | **8** | [4199345.stl](4199345.stl) |  |
| p.339 | <img src="print_order_thumbs/6072627.png" width="46"> | `6072627` | **2** | [6072627.stl](6072627.stl) |  |
| p.346 | <img src="print_order_thumbs/4535740.png" width="46"> | `4535740` | **9** | [4535740.stl](4535740.stl) |  |
| p.369 | <img src="print_order_thumbs/4495934.png" width="46"> | `4495934` | **1** | [4495934.stl](4495934.stl) |  |
| p.417 | <img src="print_order_thumbs/302224.png" width="46"> | `302224` | **4** | [302224.stl](302224.stl) |  |
| p.438 | <img src="print_order_thumbs/366024.png" width="46"> | `366024` | **1** | [366024.stl](366024.stl) |  |
| p.440 | <img src="print_order_thumbs/6102768.png" width="46"> | `6102768` | **2** | [6102768.stl](6102768.stl) |  |
| p.452 | <img src="print_order_thumbs/4239601.png" width="46"> | `4239601` | **4** | [4239601.stl](4239601.stl) |  |

### Reddish Brown — 9 parts, 70 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.49 | <img src="print_order_thumbs/4216695.png" width="46"> | `4216695` | **23** | [4216695.stl](4216695.stl) |  |
| p.51 | <img src="print_order_thumbs/4267994.png" width="46"> | `4267994` | **23** | [4267994.stl](4267994.stl) |  |
| p.81 | <img src="print_order_thumbs/4211214.png" width="46"> | `4211214` | **10** | [4211214.stl](4211214.stl) |  |
| p.81 | <img src="print_order_thumbs/4225700.png" width="46"> | `4225700` | **1** | [4225700.stl](4225700.stl) |  |
| p.310 | <img src="print_order_thumbs/6071274.png" width="46"> | `6071274` | **2** | [6071274.stl](6071274.stl) |  |
| p.429 | <img src="print_order_thumbs/4211195.png" width="46"> | `4211195` | **1** | [4211195.stl](4211195.stl) |  |
| p.440 | <img src="print_order_thumbs/4216945.png" width="46"> | `4216945` | **8** | [4216945.stl](4216945.stl) |  |
| p.460 | <img src="print_order_thumbs/6186673.png" width="46"> | `6186673` | **1** | [6186673.stl](6186673.stl) |  |
| p.460 | <img src="print_order_thumbs/6133924.png" width="46"> | `6133924` | **1** | [6133924.stl](6133924.stl) |  |

### Medium Nougat — 2 parts, 21 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.320 | <img src="print_order_thumbs/6058135.png" width="46"> | `6058135` | **6** | [6058135.stl](6058135.stl) |  |
| p.334 | <img src="print_order_thumbs/6057986.png" width="46"> | `6057986` | **15** | [6057986.stl](6057986.stl) |  |

### Orange — 3 parts, 8 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.110 | <img src="print_order_thumbs/4157103.png" width="46"> | `4157103` | **2** | [4157103.stl](4157103.stl) | ⚠ |
| p.270 | <img src="print_order_thumbs/4159007.png" width="46"> | `4159007` | **4** | [4159007.stl](4159007.stl) |  |
| p.270 | <img src="print_order_thumbs/4158355.png" width="46"> | `4158355` | **2** | [4158355.stl](4158355.stl) |  |

### Green — 1 parts, 8 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.229 | <img src="print_order_thumbs/383228.png" width="46"> | `383228` | **8** | [383228.stl](383228.stl) |  |

### Dark Blue — 2 parts, 7 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.118 | <img src="print_order_thumbs/6132157.png" width="46"> | `6132157` | **5** | [6132157.stl](6132157.stl) |  |
| p.434 | <img src="print_order_thumbs/4205004.png" width="46"> | `4205004` | **2** | [4205004.stl](4205004.stl) |  |

### Medium Azure — 1 parts, 6 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.187 | <img src="print_order_thumbs/6173004.png" width="46"> | `6173004` | **6** | [6173004.stl](6173004.stl) |  |

### Olive Green — 1 parts, 4 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.451 | <img src="print_order_thumbs/6046903.png" width="46"> | `6046903` | **4** | [6046903.stl](6046903.stl) |  |

### Dark Green — 1 parts, 2 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.194 | <img src="print_order_thumbs/3005748.png" width="46"> | `3005748` | **2** | [3005748.stl](3005748.stl) | ⚠⚠ |

### Pink — 1 parts, 2 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.208 | <img src="print_order_thumbs/4646864.png" width="46"> | `4646864` | **2** | [4646864.stl](4646864.stl) | ⚠⚠ |

### Bright Light Blue — 1 parts, 1 pieces

| Print before | Part | Element | Qty | STL | ⚑ |
|---|:--:|---|--:|---|:--:|
| p.433 | <img src="print_order_thumbs/4201235.png" width="46"> | `4201235` | **1** | [4201235.stl](4201235.stl) |  |

---

## Appendix B — rows to verify

63 parts whose **page number** is less certain. Quantity and STL are still exact; only the point in the build is a best guess. If you are printing strictly in order, check these against the booklet — or simply print them early, which is always safe.

| Print before | Part | Element | Colour | Qty | STL | ⚑ |
|---|:--:|---|---|--:|---|:--:|
| p.49 | <img src="print_order_thumbs/4143005.png" width="46"> | `4143005` | Blue | **29** | [4143005.stl](4143005.stl) | ⚠ |
| p.50 | <img src="print_order_thumbs/4289538.png" width="46"> | `4289538` | Black | **3** | [4289538.stl](4289538.stl) | ⚠ |
| p.60 | <img src="print_order_thumbs/4558168.png" width="46"> | `4558168` | White | **1** | [4558168.stl](4558168.stl) | ⚠ |
| p.88 | <img src="print_order_thumbs/6173126.png" width="46"> | `6173126` | Red | **6** | [6173126.stl](6173126.stl) | ⚠ |
| p.88 | <img src="print_order_thumbs/4144024.png" width="46"> | `4144024` | Black | **2** | [4144024.stl](4144024.stl) | ⚠ |
| p.110 | <img src="print_order_thumbs/4157103.png" width="46"> | `4157103` | Orange | **2** | [4157103.stl](4157103.stl) | ⚠ |
| p.111 | <img src="print_order_thumbs/6047220.png" width="46"> | `6047220` | White | **2** | [6047220.stl](6047220.stl) | ⚠ |
| p.117 | <img src="print_order_thumbs/4539102.png" width="46"> | `4539102` | Dark Red | **4** | [4539102.stl](4539102.stl) | ⚠ |
| p.117 | <img src="print_order_thumbs/6206250.png" width="46"> | `6206250` | Dark Red | **4** | [6206250.stl](6206250.stl) | ⚠ |
| p.122 | <img src="print_order_thumbs/4211044.png" width="46"> | `4211044` | Dark Bluish Gray | **38** | [4211044.stl](4211044.stl) | ⚠ |
| p.122 | <img src="print_order_thumbs/6015344.png" width="46"> | `6015344` | Light Bluish Gray | **16** | [6015344.stl](6015344.stl) | ⚠ |
| p.123 | <img src="print_order_thumbs/4211440.png" width="46"> | `4211440` | Light Bluish Gray | **16** | [4211440.stl](4211440.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/4211415.png" width="46"> | `4211415` | Light Bluish Gray | **53** | [4211415.stl](4211415.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/4633691.png" width="46"> | `4633691` | White | **21** | [4633691.stl](4633691.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/300501.png" width="46"> | `300501` | White | **1** | [300501.stl](300501.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/368026.png" width="46"> | `368026` | Black | **1** | [368026.stl](368026.stl) | ⚠ |
| p.124 | <img src="print_order_thumbs/4540203.png" width="46"> | `4540203` | Light Bluish Gray | **1** | [4540203.stl](4540203.stl) | ⚠ |
| p.171 | <img src="print_order_thumbs/6000650.png" width="46"> | `6000650` | Black | **2** | [6000650.stl](6000650.stl) | ⚠ |
| p.177 | <img src="print_order_thumbs/4211614.png" width="46"> | `4211614` | Light Bluish Gray | **24** | [4211614.stl](4211614.stl) | ⚠ |
| p.180 | <img src="print_order_thumbs/4550169.png" width="46"> | `4550169` | Dark Red | **3** | [4550169.stl](4550169.stl) | ⚠ |
| p.185 | <img src="print_order_thumbs/4265484.png" width="46"> | `4265484` | Black | **12** | [4265484.stl](4265484.stl) | ⚠ |
| p.192 | <img src="print_order_thumbs/4118981.png" width="46"> | `4118981` | White | **6** | [4118981.stl](4118981.stl) | ⚠ |
| p.254 | <img src="print_order_thumbs/4160215.png" width="46"> | `4160215` | White | **2** | [4160215.stl](4160215.stl) | ⚠ |
| p.293 | <img src="print_order_thumbs/4210997.png" width="46"> | `4210997` | Dark Bluish Gray | **4** | [4210997.stl](4210997.stl) | ⚠ |
| p.319 | <img src="print_order_thumbs/4211096.png" width="46"> | `4211096` | Dark Bluish Gray | **8** | [4211096.stl](4211096.stl) | ⚠ |
| p.326 | <img src="print_order_thumbs/4509912.png" width="46"> | `4509912` | White | **2** | [4509912.stl](4509912.stl) | ⚠ |
| p.327 | <img src="print_order_thumbs/4535739.png" width="46"> | `4535739` | Black | **2** | [4535739.stl](4535739.stl) | ⚠ |
| p.334 | <img src="print_order_thumbs/4654580.png" width="46"> | `4654580` | Light Bluish Gray | **13** | [4654580.stl](4654580.stl) | ⚠ |
| p.335 | <img src="print_order_thumbs/4590811.png" width="46"> | `4590811` | Dark Red | **4** | [4590811.stl](4590811.stl) | ⚠ |
| p.340 | <img src="print_order_thumbs/4211437.png" width="46"> | `4211437` | Light Bluish Gray | **4** | [4211437.stl](4211437.stl) | ⚠ |
| p.349 | <img src="print_order_thumbs/6188400.png" width="46"> | `6188400` | White | **8** | [6188400.stl](6188400.stl) | ⚠ |
| p.375 | <img src="print_order_thumbs/4640844.png" width="46"> | `4640844` | Light Bluish Gray | **1** | [4640844.stl](4640844.stl) | ⚠ |
| p.390 | <img src="print_order_thumbs/4278756.png" width="46"> | `4278756` | Light Bluish Gray | **2** | [4278756.stl](4278756.stl) | ⚠ |
| p.402 | <img src="print_order_thumbs/4521914.png" width="46"> | `4521914` | Dark Tan | **10** | [4521914.stl](4521914.stl) | ⚠ |
| p.418 | <img src="print_order_thumbs/4533772.png" width="46"> | `4533772` | Light Bluish Gray | **8** | [4533772.stl](4533772.stl) | ⚠ |
| p.418 | <img src="print_order_thumbs/4617170.png" width="46"> | `4617170` | Light Bluish Gray | **8** | [4617170.stl](4617170.stl) | ⚠ |
| p.434 | <img src="print_order_thumbs/302401.png" width="46"> | `302401` | White | **2** | [302401.stl](302401.stl) | ⚠ |
| p.452 | <img src="print_order_thumbs/4186834.png" width="46"> | `4186834` | Blue | **8** | [4186834.stl](4186834.stl) | ⚠ |
| p.458 | <img src="print_order_thumbs/4515337.png" width="46"> | `4515337` | White | **1** | [4515337.stl](4515337.stl) | ⚠ |
| p.460 | <img src="print_order_thumbs/4161734.png" width="46"> | `4161734` | Tan | **1** | [4161734.stl](4161734.stl) | ⚠ |
| p.467 | <img src="print_order_thumbs/4523145.png" width="46"> | `4523145` | Tan | **5** | [4523145.stl](4523145.stl) | ⚠ |
| p.469 | <img src="print_order_thumbs/4211541.png" width="46"> | `4211541` | Light Bluish Gray | **4** | [4211541.stl](4211541.stl) | ⚠ |
| p.480 | <img src="print_order_thumbs/303926.png" width="46"> | `303926` | Black | **2** | [303926.stl](303926.stl) | ⚠ |
| p.482 | <img src="print_order_thumbs/4556152.png" width="46"> | `4556152` | White | **8** | [4556152.stl](4556152.stl) | ⚠ |
| p.116 | <img src="print_order_thumbs/4556158.png" width="46"> | `4556158` | Black | **6** | [4556158.stl](4556158.stl) | ⚠⚠ |
| p.118 | <img src="print_order_thumbs/6135014.png" width="46"> | `6135014` | Dark Bluish Gray | **2** | [6135014.stl](6135014.stl) | ⚠⚠ |
| p.124 | <img src="print_order_thumbs/307001.png" width="46"> | `307001` | White | **1** | [307001.stl](307001.stl) | ⚠⚠ |
| p.139 | <img src="print_order_thumbs/6121725.png" width="46"> | `6121725` | Black | **1** | [6121725.stl](6121725.stl) | ⚠⚠ |
| p.139 | <img src="print_order_thumbs/6051511.png" width="46"> | `6051511` | White | **1** | [6051511.stl](6051511.stl) | ⚠⚠ |
| p.148 | <img src="print_order_thumbs/4205760.png" width="46"> | `4205760` | Black | **1** | [4205760.stl](4205760.stl) | ⚠⚠ |
| p.178 | <img src="print_order_thumbs/303401.png" width="46"> | `303401` | White | **2** | [303401.stl](303401.stl) | ⚠⚠ |
| p.194 | <img src="print_order_thumbs/3005741.png" width="46"> | `3005741` | Dark Red | **3** | [3005741.STL](3005741.STL) | ⚠⚠ |
| p.194 | <img src="print_order_thumbs/3005748.png" width="46"> | `3005748` | Dark Green | **2** | [3005748.stl](3005748.stl) | ⚠⚠ |
| p.208 | <img src="print_order_thumbs/4646864.png" width="46"> | `4646864` | Pink | **2** | [4646864.stl](4646864.stl) | ⚠⚠ |
| p.211 | <img src="print_order_thumbs/4164133.png" width="46"> | `4164133` | Black | **2** | [4164133.stl](4164133.stl) | ⚠⚠ |
| p.217 | <img src="print_order_thumbs/4211483.png" width="46"> | `4211483` | Light Bluish Gray | **30** | [4211483.stl](4211483.stl) | ⚠⚠ |
| p.254 | <img src="print_order_thumbs/4537551.png" width="46"> | `4537551` | Black | **1** | [4537551.stl](4537551.stl) | ⚠⚠ |
| p.346 | <img src="print_order_thumbs/370001.png" width="46"> | `370001` | White | **4** | [370001.stl](370001.stl) | ⚠⚠ |
| p.433 | <img src="print_order_thumbs/6058177.png" width="46"> | `6058177` | White | **1** | [6058177.stl](6058177.stl) | ⚠⚠ |
| p.434 | <img src="print_order_thumbs/4121932.png" width="46"> | `4121932` | White | **1** | [4121932.stl](4121932.stl) | ⚠⚠ |
| p.450 | <img src="print_order_thumbs/4535765.png" width="46"> | `4535765` | Black | **2** | [4535765.stl](4535765.stl) | ⚠⚠ |
| p.469 | <img src="print_order_thumbs/4558954.png" width="46"> | `4558954` | Black | **1** | [4558954.stl](4558954.stl) | ⚠⚠ |
| p.480 | <img src="print_order_thumbs/4654432.png" width="46"> | `4654432` | White | **1** | [4654432.stl](4654432.stl) | ⚠⚠ |

---

## Appendix C — parts with no STL in this folder

The booklet inventory lists **702** elements; this folder has STLs for **669** of them. The remaining **33** are minifigure parts, printed/decorated elements and similar — they are not printable from this model set and are excluded from the schedule above.

`6124646`, `6195427`, `6195524`, `6195451`, `6117858`, `6127401`, `6122096`, `4498713`, `4609050`, `6125647`, `6127307`, `6159776`, `6195431`, `6075237`, `6124903`, `6051334`, `6127357`, `6124928`, `4653753`, `6195440`, `6063675`, `4632767`, `6063666`, `6195443`, `6195522`, `4654448`, `6138412`, `6124907`, `6194148`, `6078373`, `6127399`, `6122095`, `6058788`

Three STL files in this folder are **not** referenced by the booklet inventory: `549436.stl`, `6102768 (2).stl`, `6102774 (2).stl` — the last two look like duplicate downloads of `6102768` and `6102774`.

---

## Appendix D — parts that need splitting

At 300%, **41 parts (238 pieces)** are too long for the X1C's 256 mm bed. Of those, **14 (103 pieces)** are also too long for a 350 mm machine and have to be cut and joined however you print them.

**Fits** — `H` clears the larger machine, `—` clears neither.

| Part | Element | Size at 300% (mm) | Fits | Qty | Colour | Print before | STL |
|:--:|---|---|:--:|--:|---|---|---|
| <img src="print_order_thumbs/6172809.png" width="46"> | `6172809` | 96 × 82 × 664 | — | **2** | Light Bluish Gray | p.191 | [6172809.stl](6172809.stl) |
| <img src="print_order_thumbs/6190258.png" width="46"> | `6190258` | 609 × 22 × 87 | — | **6** | White | p.171 | [6190258.stl](6190258.stl) |
| <img src="print_order_thumbs/6191556.png" width="46"> | `6191556` | 9 × 9 × 480 | — | **8** | Light Bluish Gray | p.159 | [6191556.stl](6191556.stl) |
| <img src="print_order_thumbs/4210796.png" width="46"> | `4210796` | 384 × 15 × 48 | — | **8** | Dark Bluish Gray | p.63 | [4210796.stl](4210796.stl) |
| <img src="print_order_thumbs/428226.png" width="46"> | `428226` | 384 × 15 × 48 | — | **4** | Black | p.89 | [428226.stl](428226.stl) |
| <img src="print_order_thumbs/4211366.png" width="46"> | `4211366` | 384 × 34 × 24 | — | **6** | Light Bluish Gray | p.107 | [4211366.stl](4211366.stl) |
| <img src="print_order_thumbs/4211733.png" width="46"> | `4211733` | 384 × 15 × 144 | — | **4** | Light Bluish Gray | p.116 | [4211733.stl](4211733.stl) |
| <img src="print_order_thumbs/4256828.png" width="46"> | `4256828` | 384 × 34 × 24 | — | **50** | White | p.130 | [4256828.stl](4256828.stl) |
| <img src="print_order_thumbs/6112684.png" width="46"> | `6112684` | 10 × 10 × 384 | — | **1** | Light Bluish Gray | p.159 | [6112684.stl](6112684.stl) |
| <img src="print_order_thumbs/6030980.png" width="46"> | `6030980` | 384 × 15 × 48 | — | **4** | Tan | p.165 | [6030980.stl](6030980.stl) |
| <img src="print_order_thumbs/4211486.png" width="46"> | `4211486` | 384 × 15 × 48 | — | **4** | Light Bluish Gray | p.192 | [4211486.stl](4211486.stl) |
| <img src="print_order_thumbs/6109751.png" width="46"> | `6109751` | 384 × 15 × 144 | — | **4** | Dark Tan | p.226 | [6109751.stl](6109751.stl) |
| <img src="print_order_thumbs/4226358.png" width="46"> | `4226358` | 384 × 14 × 144 | — | **1** | Dark Bluish Gray | p.226 | [4226358.stl](4226358.stl) |
| <img src="print_order_thumbs/4603646.png" width="46"> | `4603646` | 384 × 10 × 192 | — | **1** | Black | p.460 | [4603646.stl](4603646.stl) |
| <img src="print_order_thumbs/4107558.png" width="46"> | `4107558` | 336 × 34 × 24 | H | **14** | Black | p.48 | [4107558.stl](4107558.stl) |
| <img src="print_order_thumbs/4210720.png" width="46"> | `4210720` | 336 × 15 × 144 | H | **2** | Dark Bluish Gray | p.57 | [4210720.stl](4210720.stl) |
| <img src="print_order_thumbs/4293831.png" width="46"> | `4293831` | 336 × 15 × 144 | H | **2** | Light Bluish Gray | p.116 | [4293831.stl](4293831.stl) |
| <img src="print_order_thumbs/6001494.png" width="46"> | `6001494` | 336 × 15 × 48 | H | **1** | Black | p.118 | [6001494.stl](6001494.stl) |
| <img src="print_order_thumbs/6036487.png" width="46"> | `6036487` | 336 × 15 × 48 | H | **4** | Tan | p.333 | [6036487.stl](6036487.stl) |
| <img src="print_order_thumbs/4522934.png" width="46"> | `4522934` | 22 × 310 × 24 | H | **4** | Light Bluish Gray | p.107 | [4522934.stl](4522934.stl) |
| <img src="print_order_thumbs/244526.png" width="46"> | `244526` | 288 × 15 × 48 | H | **6** | Black | p.49 | [244526.stl](244526.stl) |
| <img src="print_order_thumbs/4211860.png" width="46"> | `4211860` | 288 × 34 × 24 | H | **16** | Light Bluish Gray | p.51 | [4211860.stl](4211860.stl) |
| <img src="print_order_thumbs/4514845.png" width="46"> | `4514845` | 288 × 15 × 24 | H | **1** | Black | p.63 | [4514845.stl](4514845.stl) |
| <img src="print_order_thumbs/4225700.png" width="46"> | `4225700` | 288 × 15 × 48 | H | **1** | Reddish Brown | p.81 | [4225700.stl](4225700.stl) |
| <img src="print_order_thumbs/370826.png" width="46"> | `370826` | 14 × 14 × 288 | H | **7** | Black | p.106 | [370826.stl](370826.stl) |
| <img src="print_order_thumbs/4514846.png" width="46"> | `4514846` | 288 × 15 × 24 | H | **4** | Light Bluish Gray | p.107 | [4514846.stl](4514846.stl) |
| <img src="print_order_thumbs/4211522.png" width="46"> | `4211522` | 288 × 34 × 24 | H | **5** | Light Bluish Gray | p.116 | [4211522.stl](4211522.stl) |
| <img src="print_order_thumbs/4211836.png" width="46"> | `4211836` | 288 × 15 × 144 | H | **2** | Light Bluish Gray | p.117 | [4211836.stl](4211836.stl) |
| <img src="print_order_thumbs/4211400.png" width="46"> | `4211400` | 288 × 15 × 144 | H | **1** | Light Bluish Gray | p.120 | [4211400.stl](4211400.stl) |
| <img src="print_order_thumbs/4211401.png" width="46"> | `4211401` | 288 × 15 × 96 | H | **8** | Light Bluish Gray | p.130 | [4211401.stl](4211401.stl) |
| <img src="print_order_thumbs/4211616.png" width="46"> | `4211616` | 288 × 15 × 144 | H | **13** | Light Bluish Gray | p.132 | [4211616.stl](4211616.stl) |
| <img src="print_order_thumbs/4211067.png" width="46"> | `4211067` | 288 × 15 × 48 | H | **13** | Dark Bluish Gray | p.140 | [4211067.stl](4211067.stl) |
| <img src="print_order_thumbs/4211617.png" width="46"> | `4211617` | 288 × 15 × 144 | H | **10** | Light Bluish Gray | p.163 | [4211617.stl](4211617.stl) |
| <img src="print_order_thumbs/244523.png" width="46"> | `244523` | 288 × 15 × 48 | H | **2** | Blue | p.229 | [244523.stl](244523.stl) |
| <img src="print_order_thumbs/389523.png" width="46"> | `389523` | 288 × 34 × 24 | H | **2** | Blue | p.229 | [389523.stl](389523.stl) |
| <img src="print_order_thumbs/6010686.png" width="46"> | `6010686` | 288 × 14 × 24 | H | **3** | Light Bluish Gray | p.270 | [6010686.stl](6010686.stl) |
| <img src="print_order_thumbs/302926.png" width="46"> | `302926` | 288 × 15 × 96 | H | **2** | Black | p.284 | [302926.stl](302926.stl) |
| <img src="print_order_thumbs/4514843.png" width="46"> | `4514843` | 288 × 15 × 24 | H | **4** | Red | p.321 | [4514843.stl](4514843.stl) |
| <img src="print_order_thumbs/4209006.png" width="46"> | `4209006` | 288 × 15 × 72 | H | **2** | Light Bluish Gray | p.363 | [4209006.stl](4209006.stl) |
| <img src="print_order_thumbs/4208988.png" width="46"> | `4208988` | 288 × 15 × 72 | H | **2** | Light Bluish Gray | p.463 | [4208988.stl](4208988.stl) |
| <img src="print_order_thumbs/4603472.png" width="46"> | `4603472` | 22 × 262 × 24 | H | **4** | Dark Bluish Gray | p.50 | [4603472.stl](4603472.stl) |

---

## How this list was produced

The booklet's step pages carry no machine-readable part numbers — only the quantity bubbles (`2x`) and step numbers are real text. So the schedule was built by matching images:

1. The inventory on pages 492–495 pairs each part image with its element number as text. That gave 702 reference images with known element IDs and total quantities.
2. Every part thumbnail on the 444 step pages was extracted (6,840 images) and normalised — callout background stripped, cropped to the part, aspect ratio preserved.
3. Each was matched against the reference set on shape, aspect ratio and colour. The booklet renders parts at the same camera angle everywhere, which is what makes this reliable.
4. For each part, the earliest step page with a confident match becomes its print-before page.

Colour names are inferred from the rendered images, calibrated against the 58 parts whose element ID encodes its LEGO colour directly. Treat them as a guide for filament choice, not as official LEGO colour names — the thumbnail is the ground truth.
