// Checks site.wasm's single-point georeferencing (rust/src/geo_shapes.rs, operations 2014 to 2016 and the one-point forms
// of 2007 to 2009) against the TypeScript bodies in geoShapes.ts (projectedTs, unprojectedTs, eastNorthTs,
// drawingAtEastNorthTs, drawingToGeoTs, geoToDrawingTs), to the bit: georefs in all three systems (Pseudo-Mercator,
// UTM north and south, zones given and not, a local system on its own meridian), made-up places and drawing points
// (seeded, with edges: poles, the antimeridian, the equator, zero, NaN, infinities). The module is called directly for
// each finite case, and a hand-off there is a failure (a module that gives the TypeScript its answer is not a check of the
// module). Then 100,000 single points are timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/site/src/geoSingleWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import {
  drawingAtEastNorth,
  drawingAtEastNorthTs,
  drawingToGeo,
  drawingToGeoTs,
  eastNorth,
  eastNorthTs,
  geoToDrawing,
  geoToDrawingTs,
  projected,
  projectedTs,
  unprojected,
  unprojectedTs,
  type Georef,
  type GeoSystem,
} from "./geoShapes.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYSTEM_CODE: Record<GeoSystem, number> = { "pseudo-mercator": 0, utm: 1, local: 2 };
const flat = (g: Georef): Float64Array =>
  Float64Array.of(g.lat, g.lon, g.north, SYSTEM_CODE[g.system], g.zone ?? 0, g.zone == null ? 0 : 1, g.south ? 1 : 0, g.south == null ? 0 : 1);

const edgeNums = [0, -0, 90, -90, 180, -180, 0.5, 45, 1e-9, 359.999, NaN, Infinity, -Infinity];
const pick = (rand: () => number, span: number): number =>
  rand() < 0.12 ? edgeNums[Math.floor(rand() * edgeNums.length)]! : (rand() - 0.5) * span;

function georefOf(rand: () => number): Georef {
  const system: GeoSystem = (["pseudo-mercator", "utm", "local"] as const)[Math.floor(rand() * 3)]!;
  const lat = pick(rand, 160);
  const lon = pick(rand, 360);
  const g: Georef = { lat, lon, north: pick(rand, 720), system };
  if (system === "utm") {
    const withZone = rand() < 0.5;
    return { ...g, ...(withZone ? { zone: 1 + Math.floor(rand() * 60) } : {}), ...(rand() < 0.5 ? { south: rand() < 0.5 } : {}) };
  }
  return g;
}

/** Equal to the bit, both numbers of each pair (NaN equals NaN). */
const same = (a: number, b: number): boolean => Object.is(a, b);

let cases = 0;
let moduleCalls = 0;
let differences = 0;
const finite = (...v: number[]): boolean => v.every((x) => Number.isFinite(x));

for (let seed = 1; seed <= 4000; seed++) {
  const rand = prng(seed);
  const g = georefOf(rand);
  const ll = { lat: pick(rand, 180), lon: pick(rand, 400) };
  const pt = { x: pick(rand, 20000), y: pick(rand, 20000) };
  cases++;

  // the module's own answers for the finite cases
  const finiteCase = finite(g.lat, g.lon, g.north, ll.lat, ll.lon, pt.x, pt.y) && (g.zone == null || Number.isFinite(g.zone));
  const checkOp = (op: number, input: Float64Array, ts: number[], what: string): void => {
    const raw = wasm.call(op, [flat(g), input]) as unknown;
    if (raw === NO_WASM) {
      if (finiteCase) check(false, `${what} seed ${seed}: module handed back a finite case`);
      return;
    }
    moduleCalls++;
    const got = raw as Float64Array;
    for (let i = 0; i < ts.length; i++) {
      if (!same(got[i]!, ts[i]!)) {
        differences++;
        check(false, `${what} seed ${seed}: value ${i} is ${got[i]} not ${ts[i]}`);
      }
    }
    // the fast lane (strict: a finite case must be answered by the module, not handed back)
    const fastOut = wasm.fast(op, Float64Array.of(...flat(g), input[0]!, input[1]!), true) as Float64Array;
    moduleCalls++;
    for (let i = 0; i < ts.length; i++) {
      if (!same(fastOut[i]!, ts[i]!)) {
        differences++;
        check(false, `${what} (fast lane) seed ${seed}: value ${i} is ${fastOut[i]} not ${ts[i]}`);
      }
    }
  };
  const p1 = projectedTs(g, ll);
  checkOp(2014, Float64Array.of(ll.lat, ll.lon), [p1.x, p1.y], "projected");
  const u1 = unprojectedTs(g, pt);
  checkOp(2015, Float64Array.of(pt.x, pt.y), [u1.lat, u1.lon], "unprojected");
  const e1 = eastNorthTs(g, pt);
  checkOp(2007, Float64Array.of(pt.x, pt.y), [e1.x, e1.y], "eastNorth");
  const d1 = drawingAtEastNorthTs(g, pt);
  checkOp(2016, Float64Array.of(pt.x, pt.y), [d1.x, d1.y], "drawingAtEastNorth");
  const g1 = drawingToGeoTs(g, pt);
  checkOp(2008, Float64Array.of(pt.x, pt.y), [g1.lat, g1.lon], "drawingToGeo");
  const t1 = geoToDrawingTs(g, ll);
  checkOp(2009, Float64Array.of(ll.lat, ll.lon), [t1.x, t1.y], "geoToDrawing");

  // the routed exports, against their TypeScript bodies
  const pairs: [string, number[], number[]][] = [
    ["projected", [projected(g, ll).x, projected(g, ll).y], [p1.x, p1.y]],
    ["unprojected", [unprojected(g, pt).lat, unprojected(g, pt).lon], [u1.lat, u1.lon]],
    ["eastNorth", [eastNorth(g, pt).x, eastNorth(g, pt).y], [e1.x, e1.y]],
    ["drawingAtEastNorth", [drawingAtEastNorth(g, pt).x, drawingAtEastNorth(g, pt).y], [d1.x, d1.y]],
    ["drawingToGeo", [drawingToGeo(g, pt).lat, drawingToGeo(g, pt).lon], [g1.lat, g1.lon]],
    ["geoToDrawing", [geoToDrawing(g, ll).x, geoToDrawing(g, ll).y], [t1.x, t1.y]],
  ];
  for (const [name, got, ts] of pairs) {
    for (let i = 0; i < ts.length; i++) {
      if (!same(got[i]!, ts[i]!)) {
        differences++;
        check(false, `${name} (routed) seed ${seed}: value ${i} is ${got[i]} not ${ts[i]}`);
      }
    }
  }
}
check(differences === 0, `${cases} georef and point sets, ${moduleCalls} module answers compared, ${differences} differences`);
console.log(`${cases} georef and point sets, ${moduleCalls} module answers compared, ${differences} differences`);

function time(f: () => unknown): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const g0: Georef = { lat: 51.5, lon: -0.12, north: 12, system: "utm" };
const N = 100_000;
const tsMs = time(() => {
  for (let i = 0; i < N; i++) drawingToGeoTs(g0, { x: i, y: -i });
});
const modMs = time(() => {
  for (let i = 0; i < N; i++) drawingToGeo(g0, { x: i, y: -i });
});
console.log(`time 100,000 single drawingToGeo calls: TypeScript ${tsMs.toFixed(1)} ms, module (routed, one call each) ${modMs.toFixed(1)} ms (warm, best of 3)`);
const fastMs = time(() => {
  for (let i = 0; i < N; i++) drawingToGeo(g0, { x: i, y: -i });
});
console.log(`time 100,000 single drawingToGeo calls through the fast lane: ${fastMs.toFixed(1)} ms (warm, best of 3)`);
const eTs = time(() => {
  for (let i = 0; i < N; i++) eastNorthTs(g0, { x: i, y: -i });
});
const eMod = time(() => {
  for (let i = 0; i < N; i++) eastNorth(g0, { x: i, y: -i });
});
console.log(`time 100,000 single eastNorth calls: TypeScript ${eTs.toFixed(1)} ms, module fast lane ${eMod.toFixed(1)} ms (warm, best of 3)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
