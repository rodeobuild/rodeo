// Checks site.wasm's georeferencing builders (the Rust in ../rust/src/geo_shapes.rs, module 20: op 2001 graticuleLines, 2002
// clippedLine, 2003 greatCirclePath, 2004 geodesic, 2005 destination, 2006 constrainedEnd, 2007 eastNorth, 2008 drawingToGeo,
// 2009 geoToDrawing over lists of points) against the TypeScript they
// replace (geoShapes.ts's ...Ts bodies), the same values to the bit. Made-up inputs, seeded: georefs in all three systems
// (with and without a zone or a south flag), outlines of 3 to 12 corners and rectangles in drawing millimetres, graticules
// at a spread of steps (some refused as too many lines, some with a non-finite reach), lines through and round outlines,
// great circles from zero to 200 steps (degenerate, antipodal and ordinary pairs), geodesics (identical, nearly opposite,
// ordinary), destinations and constrained ends. Each valid case must be answered by the module (wasm.strict does not hand
// it back) and must match the TypeScript, null included; the routed exports match too. Non-finite inputs and step counts
// that are not whole numbers must be handed back, and the TypeScript throws where it throws. Then times the TypeScript
// against the module on typical inputs. Run from web/:
//   npx tsx packages/site/src/geoShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  clippedLine,
  drawingToGeo,
  drawingToGeoMany,
  eastNorthMany,
  geoToDrawingMany,
  drawingToGeoTs,
  eastNorthTs,
  geoToDrawingTs,
  clippedLineTs,
  constrainedEnd,
  constrainedEndTs,
  destination,
  destinationTs,
  geodesic,
  geodesicTs,
  graticuleLines,
  graticuleLinesTs,
  greatCirclePath,
  greatCirclePathTs,
  georefThrough,
  georefThroughTs,
  type Georef,
  type Graticule,
  type LatLon,
} from "./geoShapes.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Routed calls go through wasm.strict while `strict` is on, so each answer is the module's own: a hand-off throws
// (counted). Off, the original call runs (the normal path).
const original = wasm.call;
let strict = true;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  if (strict) {
    try {
      return wasm.strict(op, input, options as never);
    } catch (e) {
      handed++;
      throw e;
    }
  }
  return original(op, input as never, options as never);
};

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

type Stats = { compared: number; nonEmpty: number; invalid: number };
const stats = new Map<string, Stats>();
function statsOf(name: string): Stats {
  const s = stats.get(name) ?? { compared: 0, nonEmpty: 0, invalid: 0 };
  stats.set(name, s);
  return s;
}

/** A valid case: the module answers (no hand-off) and the routed export and the TypeScript agree. */
function run(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = statsOf(name);
  s.compared++;
  const handedBefore = handed;
  let a: unknown;
  try {
    a = routed();
  } catch (e) {
    check(false, `${name} (case ${s.compared}) handed back a valid input: ${(e as Error).message.slice(0, 120)}`);
    return;
  }
  check(handed === handedBefore, `${name} (case ${s.compared}) was handed back`);
  const b = ts();
  if (a !== null && a !== undefined) s.nonEmpty++;
  check(same(a, b), `${name} (case ${s.compared})`);
  if (!same(a, b) && failures < 20) console.log(`  module ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}

/** An invalid case: the module hands it back (the strict call throws), and the normal call then gives what the TypeScript
 * gives, a throw included. */
function runInvalid(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = statsOf(name);
  s.invalid++;
  const handedBefore = handed;
  let threwRouted = false;
  strict = true;
  try {
    routed();
  } catch {
    threwRouted = true;
  }
  check(threwRouted && handed === handedBefore + 1, `${name} invalid (case ${s.invalid}) was not handed back`);
  let threwTs = false;
  let tsValue: unknown;
  try {
    tsValue = ts();
  } catch {
    threwTs = true;
  }
  strict = false;
  let threwFallback = false;
  let fallback: unknown;
  try {
    fallback = routed();
  } catch {
    threwFallback = true;
  }
  strict = true;
  check(threwFallback === threwTs, `${name} invalid (case ${s.invalid}): fallback and TypeScript disagree on throwing`);
  if (!threwTs) check(same(fallback, tsValue), `${name} invalid fallback (case ${s.invalid})`);
}

const r = prng(20261219);
const pt = (span: number): Pt => ({ x: (r() - 0.5) * span, y: (r() - 0.5) * span });
const place = (): LatLon => ({ lat: (r() - 0.5) * 140, lon: (r() - 0.5) * 360 });

/** A georef in one of the three systems, its zone and south flag sometimes left out. */
function georef(): Georef {
  const system = pick(r, ["pseudo-mercator", "utm", "utm", "local"] as const);
  const at = place();
  const g: Georef = { lat: at.lat, lon: at.lon, system, north: r() * 360 };
  if (system === "utm" && r() < 0.6) (g as { zone?: number }).zone = 1 + Math.floor(r() * 60);
  if (system === "utm" && r() < 0.4) (g as { south?: boolean }).south = r() < 0.5;
  return g;
}

/** A drawing outline in millimetres: a random polygon or a rectangle. */
function outline(span: number): Pt[] {
  if (r() < 0.4) {
    const c = pt(span);
    const [w, h] = [span * (0.02 + r() * 0.3), span * (0.02 + r() * 0.3)];
    return [
      { x: c.x, y: c.y },
      { x: c.x + w, y: c.y },
      { x: c.x + w, y: c.y + h },
      { x: c.x, y: c.y + h },
    ];
  }
  const n = 3 + Math.floor(r() * 10);
  return Array.from({ length: n }, () => pt(span));
}

function graticule(): Graticule {
  const steps = pick(r, [0.0005, 0.001, 0.002, 0.01, 0.05, 0.2, 1, 5]);
  return {
    start: place(),
    stepLat: steps * (0.5 + r()),
    stepLon: steps * (0.5 + r()),
    majorEvery: pick(r, [1, 2, 4, 5, 10, 2.5]),
    labelMajor: r() < 0.7,
    labelMinor: r() < 0.3,
    style: r() < 0.5 ? "decimal" : "dms",
    precision: Math.floor(r() * 6),
  };
}

// graticuleLines: georefs, outlines and graticules at many steps (the ones with too many lines are null)
for (let i = 0; i < 1600; i++) {
  const g = georef();
  const span = pick(r, [800, 40000, 200000, 2000000]);
  const boundary = outline(span);
  const t = graticule();
  run("graticuleLines", () => graticuleLines(g, boundary, t), () => graticuleLinesTs(g, boundary, t));
}
{
  const g: Georef = { lat: 51.5, lon: -0.12, system: "utm", north: 12 };
  const box: Pt[] = [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }];
  const t: Graticule = { start: { lat: 51.5, lon: -0.12 }, stepLat: 0.0005, stepLon: 0.0005, majorEvery: 4, labelMajor: true, labelMinor: false, style: "dms", precision: 2 };
  run("graticuleLines", () => graticuleLines(g, box, t), () => graticuleLinesTs(g, box, t));
  run("graticuleLines", () => graticuleLines(g, [], t), () => graticuleLinesTs(g, [], t));
}
// a reach that is not finite (a pseudo-Mercator outline at the pole) and zero or non-finite steps: refused in both
{
  const g: Georef = { lat: 0, lon: 0, system: "pseudo-mercator", north: 0 };
  const boundary: Pt[] = [{ x: 0, y: 1e300 }, { x: 5000, y: 0 }, { x: 0, y: -1e300 }];
  const t: Graticule = { start: { lat: 0, lon: 0 }, stepLat: 1, stepLon: 1, majorEvery: 1, labelMajor: true, labelMinor: true, style: "decimal", precision: 3 };
  run("graticuleLines", () => graticuleLines(g, boundary, t), () => graticuleLinesTs(g, boundary, t));
  // more than 500 lines: refused (null) in both bodies
  const wide: Pt[] = [{ x: 0, y: 0 }, { x: 4000000, y: 0 }, { x: 4000000, y: 4000000 }];
  const fine: Graticule = { ...t, stepLat: 0.00001, stepLon: 0.00001 };
  const utm: Georef = { lat: 10, lon: 10, system: "utm", north: 0 };
  run("graticuleLines", () => graticuleLines(utm, wide, fine), () => graticuleLinesTs(utm, wide, fine));
  const zero: Graticule = { ...t, stepLon: 0 };
  const ok: Pt[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }];
  run("graticuleLines", () => graticuleLines({ lat: 10, lon: 10, system: "utm", north: 0 }, ok, zero), () => graticuleLinesTs({ lat: 10, lon: 10, system: "utm", north: 0 }, ok, zero));
  const nan: Graticule = { ...t, majorEvery: Number.NaN };
  runInvalid("graticuleLines", () => graticuleLines(g, ok, nan), () => graticuleLinesTs(g, ok, nan));
  runInvalid("graticuleLines", () => graticuleLines({ ...g, north: Number.NaN }, ok, t), () => graticuleLinesTs({ ...g, north: Number.NaN }, ok, t));
}

// clippedLine: lines of 2 to 10 points against outlines (inside, crossing, along edges, degenerate)
for (let i = 0; i < 1600; i++) {
  const boundary = outline(pick(r, [500, 20000]));
  const n = 2 + Math.floor(r() * 9);
  const line = Array.from({ length: n }, () => pt(pick(r, [800, 40000])));
  run("clippedLine", () => clippedLine(line, boundary), () => clippedLineTs(line, boundary));
}
run("clippedLine", () => clippedLine([], []), () => clippedLineTs([], []));
runInvalid("clippedLine", () => clippedLine([{ x: Number.NaN, y: 0 }, { x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }]), () => clippedLineTs([{ x: Number.NaN, y: 0 }, { x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }]));

// greatCirclePath: ordinary pairs, identical pairs, antipodal pairs, and step counts from 0 to 200
for (let i = 0; i < 1600; i++) {
  const a = place();
  const b = r() < 0.05 ? { ...a } : r() < 0.05 ? { lat: -a.lat, lon: a.lon + 180 } : place();
  const steps = Math.floor(r() * 201);
  run("greatCirclePath", () => greatCirclePath(a, b, steps), () => greatCirclePathTs(a, b, steps));
}
for (const steps of [0, 1, 64]) {
  const a = place();
  run("greatCirclePath", () => greatCirclePath(a, a, steps), () => greatCirclePathTs(a, a, steps));
}
for (const steps of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, 200001]) {
  const a = place();
  const b = place();
  runInvalid("greatCirclePath", () => greatCirclePath(a, b, steps), () => greatCirclePathTs(a, b, steps));
}

// geodesic: ordinary pairs, identical pairs, nearly opposite pairs (where Vincenty does not settle)
for (let i = 0; i < 1600; i++) {
  const a = place();
  const b = r() < 0.05 ? { ...a } : r() < 0.1 ? { lat: -a.lat + (r() - 0.5) * 0.001, lon: a.lon + 179.9 + r() * 0.2 } : place();
  run("geodesic", () => geodesic(a, b), () => geodesicTs(a, b));
}

// destination: an azimuth and a distance (metres, from zero to a few thousand kilometres)
for (let i = 0; i < 1600; i++) {
  const a = place();
  const az = r() * 360;
  const dist = pick(r, [0, 1, 50, 5000, 300000, 4000000, 1e7]) * r();
  run("destination", () => destination(a, az, dist), () => destinationTs(a, az, dist));
}

// constrainedEnd: a point and an end, the same point, and ends at every angle
for (let i = 0; i < 1600; i++) {
  const a = pt(20000);
  const b = r() < 0.05 ? { ...a } : pt(20000);
  run("constrainedEnd", () => constrainedEnd(a, b), () => constrainedEndTs(a, b));
}
runInvalid("constrainedEnd", () => constrainedEnd({ x: Number.NaN, y: 0 }, { x: 1, y: 1 }), () => constrainedEndTs({ x: Number.NaN, y: 0 }, { x: 1, y: 1 }));

// eastNorthMany, drawingToGeoMany, geoToDrawingMany (ops 2007 to 2009): one call per list of points, against the single-point
// functions mapped over the list; an empty list, and a non-finite point handed back.
for (let i = 0; i < 1300; i++) {
  const g = georef();
  const n = Math.floor(r() * 40);
  const pts: Pt[] = Array.from({ length: n }, () => pt(20000));
  const places: LatLon[] = Array.from({ length: n }, () => place());
  run("eastNorthMany", () => eastNorthMany(g, pts), () => pts.map((p) => eastNorthTs(g, p)));
  run("drawingToGeoMany", () => drawingToGeoMany(g, pts), () => pts.map((p) => drawingToGeoTs(g, p)));
  run("geoToDrawingMany", () => geoToDrawingMany(g, places), () => places.map((p) => geoToDrawingTs(g, p)));
}
runInvalid("eastNorthMany", () => eastNorthMany(georef(), [{ x: Number.NaN, y: 0 }]), () => [{ x: Number.NaN, y: 0 }].map((p) => eastNorthTs(georef(), p)));

// georefThrough (op 2013): the six passes in one call, against georefThroughTs; the georef keeps its keys and order
for (let i = 0; i < 1300; i++) {
  const g = georef();
  const at = pt(20000);
  const p = place();
  run("georefThrough", () => georefThrough(g, at, p), () => georefThroughTs(g, at, p));
}

// ---- report ----

for (const [name, s] of stats) {
  console.log(`${name}: ${s.compared} valid compared (${s.nonEmpty} non-empty), ${s.invalid} invalid`);
  check(s.compared >= 1000, `${name} has at least 1000 valid cases`);
}

// ---- timing: typical objects, the normal path (strict off) ----

function time(label: string, ts: () => unknown, routed: () => unknown, reps = 2000): void {
  strict = false;
  for (let i = 0; i < 100; i++) {
    ts();
    routed();
  }
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) ts();
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) routed();
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time ${label}: TS ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
  strict = true;
}

const site: Georef = { lat: 51.5074, lon: -0.1278, system: "utm", north: 30 };
const plot: Pt[] = [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }];
const grid: Graticule = { start: { lat: 51.5, lon: -0.13 }, stepLat: 0.001, stepLon: 0.002, majorEvery: 5, labelMajor: true, labelMinor: false, style: "dms", precision: 2 };
time("graticuleLines (40 m plot, 0.001 deg grid)", () => graticuleLinesTs(site, plot, grid), () => graticuleLines(site, plot, grid), 500);
const a0 = { lat: 51.5, lon: -0.12 };
const b0 = { lat: 40.7, lon: -74 };
time("greatCirclePath (64 steps)", () => greatCirclePathTs(a0, b0, 64), () => greatCirclePath(a0, b0, 64));
time("geodesic", () => geodesicTs(a0, b0), () => geodesic(a0, b0));
time("destination", () => destinationTs(a0, 45, 5000), () => destination(a0, 45, 5000));
time("constrainedEnd", () => constrainedEndTs({ x: 0, y: 0 }, { x: 100, y: 37 }), () => constrainedEnd({ x: 0, y: 0 }, { x: 100, y: 37 }));
time("clippedLine (6 points, 4-corner outline)", () => clippedLineTs([{ x: -5000, y: 5000 }, { x: 5000, y: 5000 }, { x: 15000, y: 25000 }, { x: 60000, y: 1000 }, { x: 30000, y: 15000 }, { x: 0, y: 5000 }], plot), () => clippedLine([{ x: -5000, y: 5000 }, { x: 5000, y: 5000 }, { x: 15000, y: 25000 }, { x: 60000, y: 1000 }, { x: 30000, y: 15000 }, { x: 0, y: 5000 }], plot));

const gesturePts: Pt[] = Array.from({ length: 65 }, (_, k) => ({ x: k * 500, y: k * 300 }));
time("drawingToGeoMany (65 points, a gesture)", () => gesturePts.map((p) => drawingToGeoTs(site, p)), () => drawingToGeoMany(site, gesturePts));
const gesturePlaces: LatLon[] = gesturePts.map((p) => drawingToGeo(site, p));
time("geoToDrawingMany (65 places, a gesture)", () => gesturePlaces.map((p) => geoToDrawingTs(site, p)), () => geoToDrawingMany(site, gesturePlaces));
time("eastNorthMany (65 points, a gesture)", () => gesturePts.map((p) => eastNorthTs(site, p)), () => eastNorthMany(site, gesturePts));
// the single-point projection stays TypeScript: one point through the module costs a call, as this shows
time("eastNorth, one point (TypeScript) against a one-point module call", () => eastNorthTs(site, gesturePts[3]!), () => eastNorthMany(site, [gesturePts[3]!]), 20000);
time("georefThrough (one place)", () => georefThroughTs(site, { x: 300, y: 200 }, a0), () => georefThrough(site, { x: 300, y: 200 }, a0));
console.log(`handed back by the module: ${handed} (the invalid cases only)`);
if (failures === 0) console.log("all passed");
else {
  console.log(`${failures} failed`);
  process.exit(1);
}
