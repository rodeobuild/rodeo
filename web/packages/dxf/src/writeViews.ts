// The drawing's named views, written into a DXF's VIEW table. The writer (write.ts, and dxf_write in Rust) knows only the
// drawing, and a caller's views are its own, so they go into the written text: the empty VIEW table a file after R12 has
// is replaced by one with the views, whose handles go on from $HANDSEED; an R12 file, which has no such table, gets one.

import type { DxfView } from "./read.ts";
import { preciseNum } from "./dxfBlocks.ts";
import { type Ctx, num, symbolName } from "./write.ts";

type Version = Ctx["version"];

const EMPTY = /0\nTABLE\n2\nVIEW\n5\n([0-9A-F]+)\n330\n0\n100\nAcDbSymbolTable\n70\n0\n0\nENDTAB\n/;
const SEED = /(\$HANDSEED\n5\n)([0-9A-F]+)\n/;

/** One view's groups after its name: height, centre, width, direction, target, lens, clipping, twist and mode. */
function groups(v: DxfView): string {
  return [
    [70, "0"], [40, preciseNum(v.height)], [10, num(v.centre.x)], [20, num(v.centre.y)], [41, preciseNum(v.width)],
    [11, preciseNum(v.direction[0])], [21, preciseNum(v.direction[1])], [31, preciseNum(v.direction[2])],
    [12, num(v.target[0])], [22, num(v.target[1])], [32, num(v.target[2])],
    [42, preciseNum(v.lens)], [43, "0"], [44, "0"], [50, num(v.twist)], [71, v.perspective ? "1" : "0"],
  ].map(([code, value]) => `${code}\n${value}\n`).join("");
}

const finite = (v: DxfView): boolean =>
  [v.height, v.width, v.centre.x, v.centre.y, ...v.direction, ...v.target, v.lens, v.twist].every(Number.isFinite) && v.height > 0 && v.width > 0 && Math.hypot(...v.direction) > 0;

/** The parts of a written DXF (exportDxfParts) with `views` in its VIEW table. A view whose numbers make no view is left out. */
export function withNamedViews(parts: readonly string[], views: readonly DxfView[], version: Version | "r12"): string[] {
  const out = [...parts];
  const good = views.filter(finite);
  if (!good.length) return out;
  const taken = new Set<string>();
  if (version === "r12") {
    // after the tables the file has: its last one's end is followed by the section's
    const at = out.findIndex((p) => p.includes("2\nTABLES\n"));
    const end = at < 0 ? -1 : out[at].lastIndexOf("0\nENDSEC\n");
    if (end < 0) return out;
    const table = `0\nTABLE\n2\nVIEW\n70\n${good.length}\n${good.map((v) => `0\nVIEW\n2\n${symbolName(v.name, taken, null)}\n${groups(v)}`).join("")}0\nENDTAB\n`;
    out[at] = out[at].slice(0, end) + table + out[at].slice(end);
    return out;
  }
  const tableAt = out.findIndex((p) => EMPTY.test(p));
  const seedAt = out.findIndex((p) => SEED.test(p));
  if (tableAt < 0 || seedAt < 0) return out;
  const owner = EMPTY.exec(out[tableAt])![1];
  let next = parseInt(SEED.exec(out[seedAt])![2], 16);
  // the name rules of the version, as the writer's own tables use them; they read nothing of the context but its version
  const ctx = { version } as Ctx;
  const records = good.map((v) => `0\nVIEW\n5\n${(next++).toString(16).toUpperCase()}\n330\n${owner}\n100\nAcDbSymbolTableRecord\n100\nAcDbViewTableRecord\n2\n${symbolName(v.name, taken, ctx)}\n${groups(v)}281\n0\n72\n0\n`);
  out[tableAt] = out[tableAt].replace(EMPTY, () => `0\nTABLE\n2\nVIEW\n5\n${owner}\n330\n0\n100\nAcDbSymbolTable\n70\n${good.length}\n${records.join("")}0\nENDTAB\n`);
  out[seedAt] = out[seedAt].replace(SEED, (_all, before: string) => `${before}${next.toString(16).toUpperCase()}\n`);
  return out;
}
