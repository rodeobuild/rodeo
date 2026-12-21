// Checks the batched conversions of the shapefile export (packages/shapefile/src/convertAll.ts: convertAll with scaledPts
// for the unit, and with site's eastNorthMany for a geo export) against the per-point maps they replace (mapped with the
// division scaleXy does, and mapped with eastNorth), to the bit, with shapefile.wasm and site.wasm in use. Made-up
// geometries: points, lines, polygons with holes, empty parts, seeded, with edge values (zero, negatives, NaN, huge).
// Run from web/:
//   node --expose-gc --import tsx src/app/convertAllWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { convertAll, mapped, scaledPts } from "../../packages/shapefile/src/convertAll.ts";
import type { ShapeGeometry } from "../../packages/shapefile/src/read.ts";
import { wasm as shapefileWasm } from "../../packages/shapefile/src/wasm.ts";
import { eastNorth, eastNorthMany, type Georef } from "../../packages/site/src/geoShapes.ts";
import { wasm as siteWasm } from "../../packages/site/src/wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await shapefileWasm.use(readFileSync(new URL("../../packages/shapefile/shapefile.wasm", import.meta.url)));
await siteWasm.use(readFileSync(new URL("../../packages/site/site.wasm", import.meta.url)));
check(shapefileWasm.inUse() && siteWasm.inUse(), "shapefile.wasm and site.wasm in use");

let seed = 20261226;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const NUMS = [0, -0, 1, -1, 25.4, 1000, Number.NaN, 1e9];
const coord = (): number => (rand() < 0.1 ? NUMS[int(NUMS.length)]! : (rand() * 2 - 1) * 4000);
const pt = (): Pt => ({ x: coord(), y: coord() });
const ring = (): Pt[] => Array.from({ length: int(5) }, pt);

// the geometries as the shapefile types have them (a point's points, a line's parts, a polygon's outer and holes)
function makeGeometry(): ShapeGeometry {
  const k = int(3);
  if (k === 0) return { kind: "point", points: Array.from({ length: int(4) }, pt) } as unknown as ShapeGeometry;
  if (k === 1) return { kind: "line", parts: Array.from({ length: 1 + int(3) }, ring) } as unknown as ShapeGeometry;
  return { kind: "polygon", polygons: Array.from({ length: 1 + int(2) }, () => ({ outer: ring(), holes: Array.from({ length: int(3) }, ring) })) } as unknown as ShapeGeometry;
}

const georef: Georef = { system: "utm", lat: 51.5, lon: -0.12, north: 12.5 };
const TRIALS = Number(process.env.WASM_CHECK_TRIALS ?? 300);
let compared = 0;
let diffs = 0;
let first = "";
for (let t = 0; t < TRIALS; t++) {
  const gs = Array.from({ length: int(7) }, makeGeometry);
  const mm = [1, 25.4, 304.8, 1000][int(4)]!;
  const pairs: [unknown, unknown, string][] = [
    [convertAll(gs, (pts) => scaledPts(pts, mm)), gs.map((g) => mapped(g, (p) => ({ x: p.x / mm, y: p.y / mm }))), "unit scale"],
    [convertAll(gs, (pts) => eastNorthMany(georef, pts)), gs.map((g) => mapped(g, (p) => eastNorth(georef, p))), "eastings and northings"],
  ];
  compared += gs.length;
  for (const [got, want, what] of pairs) {
    const d = differ(got, want);
    if (d) {
      diffs++;
      if (!first) first = `${what}: ${d}`;
    }
  }
}
check(convertAll([], (pts) => pts).length === 0, "no geometries give no geometries");
check(diffs === 0, `convertAll: ${TRIALS} batches, ${compared} geometries, unit scale and eastings and northings, ${diffs} differences${first ? ` (first: ${first})` : ""}`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
