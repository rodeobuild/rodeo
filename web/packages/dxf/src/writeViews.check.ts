// Checks the named views written into a DXF (writeViews.ts): a plan, an orthogonal and a perspective view come back from
// every version's file as they went in, by the reader and as a camera (meshViewOf); the records' handles are new ones,
// $HANDSEED is past them all, and a file with no views is the same as before. Run from web/:
//   npx tsx packages/dxf/src/writeViews.check.ts </dev/null

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { meshViewOf, type DxfView, parseDxf } from "./read.ts";
import { DXF_VERSIONS, exportDxf, exportDxfPartsTs } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

const half = Math.tan((35 * Math.PI) / 360);
const eye = [7000, -4000, 5000];
const target = [2000, 1500, 250] as const;
const direction = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]] as const;
const views: DxfView[] = [
  { name: "Ground floor", height: 9000, width: 14000, centre: { x: 2000, y: -1500 }, direction: [0, 0, 1], target: [0, 0, 0], lens: 50, twist: 0, perspective: false },
  { name: "From the garden", height: 2 * Math.hypot(...direction) * half, width: 3 * Math.hypot(...direction) * half, centre: { x: 0, y: 0 }, direction, target, lens: 18 / half, twist: 0, perspective: true },
  { name: "Façade: north/1", height: 6000, width: 8000, centre: { x: 0, y: 0 }, direction: [0, 4000, 0], target: [0, 0, 1500], lens: 50, twist: 0, perspective: false },
];

const s = openVwx(blankDrawing("mm"), "views.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
s.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });

for (const version of DXF_VERSIONS) {
  const text = exportDxf(s.doc, { version, views });
  const plain = exportDxf(s.doc, { version });
  check(plain === exportDxfPartsTs(s.doc, { version }).join("") && exportDxf(s.doc, { version, views: [] }) === plain, `${version}: a file with no views is as it was`);
  const read = parseDxf(new TextEncoder().encode(text));
  const got = read.views ?? [];
  check(got.length === 3, `${version}: three views (${got.map((v) => v.name).join(", ")})`);
  // the same cameras as the views would give unwritten, but for their names (R12 has fewer characters)
  const same = (a: unknown, b: unknown): boolean =>
    typeof a === "number" && typeof b === "number" ? near(a, b) : typeof a === "object" && a && b ? Object.keys(b).every((k) => k === "name" || same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) : a === b;
  check(got.every((v, i) => same(v, meshViewOf(views[i], 1))), `${version}: the same cameras`);
  const at = got[1]?.location ?? [];
  check(eye.every((c, k) => Math.abs(c - at[k]) < 0.01), `${version}: the perspective one stands where it stood (${at.map((c) => c.toFixed(2)).join(", ")})`);
  check(read.entities.length > 0, `${version}: the drawing is still in it`);
  if (version === "r12") continue;
  // every record and entity has a handle of its own, below the seed
  const lines = text.split("\n");
  const own: string[] = [];
  let seed = "";
  for (let k = 0; k + 1 < lines.length; k += 2) {
    if (lines[k] !== "5" && lines[k] !== "105") continue;
    if (lines[k - 1] === "$HANDSEED") seed = lines[k + 1];
    else own.push(lines[k + 1]);
  }
  check(new Set(own).size === own.length, `${version}: no handle twice`);
  check(own.every((h) => parseInt(h, 16) < parseInt(seed, 16)), `${version}: $HANDSEED is past them all`);
}

const broken = exportDxf(s.doc, { version: "2018", views: [{ ...views[0], height: NaN }, { ...views[0], direction: [0, 0, 0] }] });
check(broken === exportDxf(s.doc, { version: "2018" }), "a view that shows nothing is left out");

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
