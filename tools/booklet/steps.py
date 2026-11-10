"""Map booklet steps to pages from the PDF's own text (PARSEC-T-3.1).

Step numbers are real text, set about 32 pt tall; quantity bubbles (`2x`) are ~10 pt, page numbers ~12 pt and
section markers ~44 pt. Reads pages 48–491 with poppler's pdftotext -bbox and writes seed/booklet-steps.json.
usage: python3 tools/booklet/steps.py "<Instruction Booklet.pdf>"
"""
import json, re, subprocess, sys, os
pdf = sys.argv[1]
xml = subprocess.run(["pdftotext", "-f", "48", "-l", "491", "-bbox", pdf, "-"], capture_output=True, text=True, check=True).stdout
steps = {}
page = 47
for line in xml.splitlines():
    if "<page " in line:
        page += 1
        continue
    m = re.search(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(\d+)</word>', line)
    if not m:
        continue
    x0, y0, x1, y1 = map(float, m.groups()[:4])
    n = int(m.group(5))
    if 28 <= y1 - y0 <= 36 and 1 <= n <= 1379:
        steps.setdefault(n, []).append({"page": page, "x": round(x0, 1), "y": round(y0, 1)})
missing = [n for n in range(1, 1380) if n not in steps]
dupes = {n: v for n, v in steps.items() if len(v) > 1}
# Steps run in order: where a number shows up twice, keep the occurrence that fits between its neighbours.
out = []
last = 48
for n in range(1, 1380):
    cands = steps.get(n, [])
    if not cands:
        continue
    pick = min(cands, key=lambda c: (c["page"] < last, abs(c["page"] - last)))
    last = pick["page"]
    out.append({"step": n, **pick})
pages = [s["page"] for s in out]
print(f"{len(out)} steps found, missing {len(missing)}: {missing[:20]}, duplicates {len(dupes)}; monotonic: {pages == sorted(pages)}; pages {pages[0]}–{pages[-1]}")
json.dump(out, open(os.path.join(os.path.dirname(__file__), "..", "..", "seed", "booklet-steps.json"), "w"), separators=(",", ":"))
