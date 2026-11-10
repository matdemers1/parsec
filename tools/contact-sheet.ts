// One-off: render a grid of parts, studs up, to eyeball the preset rules.
import { writeFileSync, readdirSync } from "node:fs";
import { readStl } from "../src/domain/stl.ts";
import { rasterise, encodePng, mul, rotX, THUMB_VIEW } from "../src/domain/render.ts";
const [dir, out, ...elems] = process.argv.slice(2);
const ls = readdirSync(dir);
const S = 140, cols = 6, rowsN = Math.ceil(elems.length / cols);
const img = new Uint8ClampedArray(S * cols * S * rowsN * 4).fill(255);
elems.forEach((e, i) => {
  const f = ls.find((x) => x.toLowerCase() === `${e}.stl`)!;
  const px = rasterise(readStl(`${dir}/${f}`), { size: S, colour: "#8a8f94", view: mul(THUMB_VIEW, rotX(Math.PI / 2)) });
  const ox = (i % cols) * S, oy = Math.floor(i / cols) * S;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const s = (y * S + x) * 4, d = ((oy + y) * S * cols + ox + x) * 4, a = px[s + 3] / 255;
    for (let k = 0; k < 3; k++) img[d + k] = px[s + k] * a + 255 * (1 - a);
  }
});
writeFileSync(out, encodePng(img, S * cols, S * rowsN));
