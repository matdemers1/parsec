import { readFileSync } from "node:fs";
import { parsePrintOrder } from "../catalogue.ts";
import type { Importer } from "./types.ts";

/**
 * The v1 build's importer: Print Order.md, matched to the booklet by hand once. Its parts keep their element numbers,
 * LEGO colours and booklet pages (in `extra`), which catalogue.ts stores; the generic pipeline never runs it.
 */
export const falconImporter: Importer = {
  id: "falcon",
  label: "Print Order.md (the v1 build)",
  pick: (paths) => paths.filter((p) => p === "Print Order.md"),
  async read(_ctx, paths) {
    const { rows, unprintable } = parsePrintOrder(readFileSync(paths[0], "utf8"));
    return {
      parts: rows.map((r) => ({ key: r.elem, name: "", stl: r.stl, qty: r.qty, section: `p.${r.page}`, extra: { ...r } })),
      warnings: unprintable.length ? [`${unprintable.length} inventory elements have no STL: ${unprintable.join(" ")}`] : [],
      unprintable,
    };
  },
};
