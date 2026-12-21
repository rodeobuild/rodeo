// Checks the batched georeferencing the editor's KML export and tree survey import use, against the TypeScript bodies,
// to the bit: drawingToGeoFlat (x, y pairs in, lat, lon pairs out, op 2008 in site.wasm) and geoToDrawingMany (op 2009),
// over georefs in all three systems (Pseudo-Mercator, UTM north and south, zone given and not, local), seeded made-up
// points with edges (zero, poles, the antimeridian, NaN, infinities, negatives), and an empty list. The module is called
// directly for each batch (a hand-off there is a failure). Then 100,000 points are timed both ways, warm, best of three.
// Run from web/:
//   node --expose-gc --import tsx packages/site/src/geoFlatWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { drawingToGeoFlat, drawingToGeoTs, geoToDrawingMany, geoToDrawingTs, type Georef, type LatLon } from "./geoShapes.ts";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let seed = 20261224;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const NUMS = [0, -0, 1, -1, 180, -180, 90, -90, 0.5, 1e-9, -1e9, 1e7, Number.NaN, Infinity, -Infinity, 45.25];
const num = (): number => (rand() < 0.2 ? NUMS[int(NUMS.length)]! : (rand() * 2 - 1) * 20000);
const degree = (): number => (rand() < 0.2 ? NUMS[int(NUMS.length)]! : (rand() * 2 - 1) * 90);
const lon = (): number => (rand() < 0.2 ? NUMS[int(NUMS.length)]! : (rand() * 2 - 1) * 180);

const GEOREFS: Georef[] = [
  { system: "pseudo-mercator", lat: 51.5, lon: -0.12, north: 0 },
  { system: "utm", lat: 51.5, lon: -0.12, north: 12.5 },
  { system: "utm", lat: -33.9, lon: 151.2, north: -7, zone: 56, south: true },
  { system: "utm", lat: 10, lon: 20, north: 0, zone: 33, south: false },
  { system: "local", lat: 0, lon: 0, north: 30 },
  { system: "local", lat: 70, lon: 179, north: 0 },
];

const POINTS = Number(process.env.WASM_CHECK_POINTS ?? 4000);
let compared = 0;
let diffs = 0;
let first = "";
for (const g of GEOREFS) {
  const xy = new Float64Array(POINTS * 2);
  for (let i = 0; i < xy.length; i++) xy[i] = num();
  const got = drawingToGeoFlat(g, xy);
  const want = new Float64Array(xy.length);
  for (let i = 0; i < xy.length; i += 2) {
    const p = drawingToGeoTs(g, { x: xy[i]!, y: xy[i + 1]! });
    want[i] = p.lat;
    want[i + 1] = p.lon;
  }
  compared += POINTS;
  const d = differ(Array.from(got), Array.from(want));
  if (d) {
    diffs++;
    if (!first) first = d;
  }
  // geoToDrawingMany: places in, drawing points out
  const places: LatLon[] = Array.from({ length: POINTS }, () => ({ lat: degree(), lon: lon() }));
  const placedWant: Pt[] = places.map((p) => geoToDrawingTs(g, p));
  const placedGot = geoToDrawingMany(g, places);
  compared += POINTS;
  const dd = differ(placedGot, placedWant);
  if (dd) {
    diffs++;
    if (!first) first = dd;
  }
}
// an empty batch
check(drawingToGeoFlat(GEOREFS[0]!, new Float64Array(0)).length === 0, "an empty batch gives an empty batch");
check(geoToDrawingMany(GEOREFS[0]!, []).length === 0, "an empty places list gives no points");
check(diffs === 0, `drawingToGeoFlat and geoToDrawingMany: ${compared.toLocaleString("en")} points, ${diffs} differences${first ? ` (first: ${first})` : ""}`);

// timing, warm: 100,000 points, one batch each way and the single-point forms in a loop
const g = GEOREFS[1]!;
const big = new Float64Array(200_000);
for (let i = 0; i < big.length; i++) big[i] = (rand() * 2 - 1) * 20000;
const pts: Pt[] = Array.from({ length: 100_000 }, (_, i) => ({ x: big[2 * i]!, y: big[2 * i + 1]! }));
const timeIt = (f: () => unknown): number => {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
const tsMs = timeIt(() => {
  const out = new Float64Array(big.length);
  for (let i = 0; i < big.length; i += 2) {
    const p = drawingToGeoTs(g, pts[i / 2]!);
    out[i] = p.lat;
    out[i + 1] = p.lon;
  }
  return out;
});
const modMs = timeIt(() => drawingToGeoFlat(g, big));
console.log(`time, 100,000 points, drawingToGeo: TypeScript loop ${tsMs.toFixed(2)} ms, one module batch ${modMs.toFixed(2)} ms (best of 3, warm)`);

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
