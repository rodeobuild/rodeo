// Checks text under a mirrored insert (a negative X or Y scale, or a mirror turned by an angle) is drawn readable in the box the
// mirrored text would fill: for every justification, the box a text's shape gives (its anchor, turn, height, justification)
// is within a millimetre of the box the mirror of the unmirrored text fills. Text under an insert that is not mirrored, or
// turned by any angle, is checked too (it must stay where it is). Run from web/:
//   npx tsx packages/dxf/src/dxfMirroredText.check.ts
// Before the change a mirrored text came out turned by 180 degrees: upside down, on the far side of its baseline.

import { NO_WASM } from "@rodeo.build/format";
import { applyPt, type DxfDrawing, parseDxf, textShape } from "./read.ts";
import { parseDxfWasm } from "./index.ts";
import { wasm } from "./wasm.ts";
import { readFileSync } from "node:fs";

await wasm.use(readFileSync(new URL("../dxf.wasm", import.meta.url)));
import type { Affine } from "@rodeo.build/vwx/types";

let failures = 0;
const DEG = Math.PI / 180;
const W = 10;
const H = 2.5;
/** The horizontal and vertical extents of a text box, from its anchor: x along the text, y up it (1 top, 2 baseline, 3 centre, 5 bottom). */
function extents(hAlign: number, vAlign: number): [number, number, number, number] {
  const x0 = hAlign === 1 ? 0 : hAlign === 3 ? -W : -W / 2;
  const y0 = vAlign === 1 ? -H : vAlign === 3 ? -H / 2 : 0;
  return [x0, x0 + W, y0, y0 + H];
}
/** The corners of a text box in its own frame, turned by `turn` degrees from `at`. */
function corners(at: { x: number; y: number }, turn: number, hAlign: number, vAlign: number): { x: number; y: number }[] {
  const [x0, x1, y0, y1] = extents(hAlign, vAlign);
  const dx = Math.cos(turn * DEG);
  const dy = Math.sin(turn * DEG);
  const ux = -dy;
  const uy = dx;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x: at.x + x * dx + y * ux, y: at.y + x * dy + y * uy }));
}
function box(pts: readonly { x: number; y: number }[]): number[] {
  return [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
}
const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) <= 1);

const at = { x: 40, y: 25 };
const mirrors: [string, Affine][] = [
  ["mirror X", { a: -1, b: 0, c: 0, d: 1, e: 0, f: 0 }],
  ["mirror Y", { a: 1, b: 0, c: 0, d: -1, e: 0, f: 0 }],
  ["mirror X, turned 40", { a: -Math.cos(40 * DEG), b: -Math.sin(40 * DEG), c: -Math.sin(40 * DEG), d: Math.cos(40 * DEG), e: 3, f: 4 }],
  ["mirror Y, turned -25", { a: Math.cos(-25 * DEG), b: Math.sin(-25 * DEG), c: Math.sin(-25 * DEG), d: -Math.cos(-25 * DEG), e: 3, f: 4 }],
  ["mirror X and Y (no mirror)", { a: -1, b: 0, c: 0, d: -1, e: 0, f: 0 }],
  ["turned 90 (no mirror)", { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 }],
];
for (const [label, m] of mirrors) {
  for (const turn of [0, 30]) {
    for (const hAlign of [1, 2, 3]) {
      for (const vAlign of [1, 2, 3, 5]) {
        // the unmirrored text, as the file gives it: its anchor, turn and justification, mapped by the insert's matrix
        const local = { x: at.x, y: at.y };
        const ref = box(corners(local, turn, hAlign, vAlign).map((p) => applyPt(m, p)));
        const s = textShape(m, at, "Text", H, turn, hAlign, vAlign, null);
        const ok = s !== null && s.kind === "text" && near(box(corners(s.at, s.rotation, s.hAlign, s.vAlign)), ref) && s.hAlign !== undefined;
        // the same box with the justification as drawn: the anchor and extents come from the shape, the width is the same
        const drawn = s && s.kind === "text" ? box(corners(s.at, s.rotation, s.hAlign, s.vAlign)) : [];
        if (!ok) {
          failures++;
          console.log(`FAIL ${label}, turn ${turn}, justification ${hAlign}/${vAlign}: box ${JSON.stringify(drawn.map((v) => +v.toFixed(2)))} vs mirrored ${JSON.stringify(ref.map((v) => +v.toFixed(2)))}`);
        }
      }
    }
  }
}
// ---- the same in a DXF: a block of TEXTs (every justification) inserted mirrored, turned and not; the module and TypeScript agree ----
{
  const texts: string[] = [];
  let k = 0;
  for (const h of [0, 1, 2]) for (const v of [0, 1, 2, 3]) {
    texts.push("0", "TEXT", "8", "0", "10", String(k * 3), "20", "0", "40", "2.5", "1", "T", "72", String(h), "73", String(v));
    k++;
  }
  const inserts = [["41", "-1", "42", "1", "50", "0"], ["41", "1", "42", "-1", "50", "30"], ["41", "-1", "42", "1", "50", "40"]];
  const ents: string[] = [];
  for (const ins of inserts) ents.push("0", "INSERT", "8", "0", "2", "TB", "10", "100", "20", "50", ...ins);
  const dxf = ["0", "SECTION", "2", "BLOCKS", "0", "BLOCK", "8", "0", "2", "TB", "70", "0", "10", "0", "20", "0", ...texts, "0", "ENDBLK", "8", "0", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", ...ents, "0", "ENDSEC", "0", "EOF"].join("\n") + "\n";
  const textsOf = (d: DxfDrawing) => d.entities.flatMap((e) => (e.shape.kind === "text" ? [e.shape] : []));
  const ts = textsOf(parseDxf(dxf));
  const read = parseDxfWasm(dxf);
  const wa = read === NO_WASM ? [] : textsOf(read);
  const same = ts.length === wa.length && ts.every((t, i) => {
    const w = wa[i];
    return Math.abs(t.at.x - w.at.x) < 1e-6 && Math.abs(t.at.y - w.at.y) < 1e-6 && Math.abs(t.rotation - w.rotation) < 1e-6 && t.hAlign === w.hAlign && t.vAlign === w.vAlign;
  });
  const agree = ts.length === 12 * 3 && same;
  console.log(`${agree ? "ok  " : "FAIL"} the module and TypeScript agree on mirrored and turned block texts (${ts.length} texts, module ${wa.length})`);
  if (!agree) failures++;
}
console.log(failures === 0 ? "all ok (mirrored text readable in its mirrored box, every justification)" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
