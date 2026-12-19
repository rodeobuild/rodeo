// Checks site.wasm's retaining wall builders (the Rust in ../rust/src/retaining_shapes.rs, module 19: op 1901 chainRuns, 1902
// thinRun, 1903 retainingBand, 1904 carriedHeights) against the TypeScript they replace (retainingShapes.ts's ...Ts bodies),
// the same values to the bit. Made-up inputs, seeded: runs chained in any order and either way round (with gaps, flips,
// disconnected runs, zero and tiny thicknesses), extrude footprints (boxes, rotated, collinear, repeated corners, fewer
// than three points), wall lines of 2 to 12 corners with the options in every combination, and old heights carried to
// new corners by order and by nearest place. Each valid case must be answered by the module (wasm.strict does not hand it
// back) and must match the TypeScript, null included; the routed exports match too. Non-finite inputs must be handed
// back, and then the routed export falls back to the TypeScript. Then times the TypeScript against the module on typical
// inputs. Run from web/:
//   npx tsx packages/site/src/retainingShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  carriedHeights,
  carriedHeightsTs,
  chainRuns,
  chainRunsTs,
  retainingBand,
  retainingBandTs,
  thinRun,
  thinRunTs,
  type RetainingOptions,
  type RetainingVertex,
  type RunSource,
} from "./retainingShapes.ts";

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
// (counted), and the check then records that the TypeScript was used. Off, the original call runs (the normal path).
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

/** An invalid case (a non-finite number): the module hands it back (the strict call throws), and the normal call falls back. */
function runInvalid(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = statsOf(name);
  s.invalid++;
  const handedBefore = handed;
  let threw = false;
  strict = true;
  try {
    routed();
  } catch {
    threw = true;
  }
  check(threw && handed === handedBefore + 1, `${name} invalid (case ${s.invalid}) was not handed back`);
  strict = false;
  check(same(routed(), ts()), `${name} invalid fallback (case ${s.invalid})`);
  strict = true;
}

// ---- made-up inputs ----

const r = prng(20261219);
const coord = (): number => (r() - 0.5) * 20000;
const pt = (): Pt => ({ x: coord(), y: coord() });

/** Runs as a connected chain, sometimes shuffled, flipped, with corner gaps, and sometimes a disconnected run. */
function randomRuns(): RunSource[] {
  const k = 1 + Math.floor(r() * 7);
  const width = pick(r, [0, 60, 120, 200, 350, 800, 0.5]);
  const runs: RunSource[] = [];
  let cur = pt();
  for (let i = 0; i < k; i++) {
    const ang = (r() - 0.5) * 2 * Math.PI;
    const len = 300 + r() * 6000;
    const next = { x: cur.x + Math.cos(ang) * len, y: cur.y + Math.sin(ang) * len };
    const gap = width * (r() * 2.2 - 0.6);
    const start = { x: cur.x + gap * (r() - 0.5), y: cur.y + gap * (r() - 0.5) };
    const thickness = width * (0.5 + r());
    runs.push({ start, end: next, top: 1000 + r() * 4000, bottom: r() * 600, thickness });
    cur = next;
  }
  if (r() < 0.5) {
    for (let i = runs.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [runs[i], runs[j]] = [runs[j]!, runs[i]!];
    }
  }
  for (let k = 0; k < runs.length; k++) {
    if (r() < 0.4) runs[k] = { ...runs[k]!, start: runs[k]!.end, end: runs[k]!.start };
  }
  if (r() < 0.15) runs.push({ start: { x: 90000, y: 90000 }, end: { x: 95000, y: 90000 }, top: 900, bottom: 0, thickness: width });
  return runs;
}

// chainRuns
for (let i = 0; i < 1600; i++) {
  const runs = randomRuns();
  run("chainRuns", () => chainRuns(runs), () => chainRunsTs(runs));
}
run("chainRuns", () => chainRuns([]), () => chainRunsTs([]));
for (const bad of [
  [{ start: { x: Number.NaN, y: 0 }, end: { x: 5000, y: 0 }, top: 3000, bottom: 0, thickness: 200 }],
  [{ start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, top: 3000, bottom: 0, thickness: Number.NaN }],
  [{ start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, top: Number.POSITIVE_INFINITY, bottom: 0, thickness: 200 }],
] as RunSource[][]) {
  runInvalid("chainRuns", () => chainRuns(bad), () => chainRunsTs(bad));
}

// thinRun: footprints, boxes, rotated boxes, collinear, repeated corners, fewer than three points, random polygons
const box = (cx: number, cy: number, w: number, h: number, ang: number): Pt[] => {
  const [c, s] = [Math.cos(ang), Math.sin(ang)];
  return [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ].map(([x, y]) => ({ x: cx + x! * c - y! * s, y: cy + x! * s + y! * c }));
};
for (let i = 0; i < 1600; i++) {
  let points: Pt[];
  const q = r();
  if (q < 0.4) points = box(coord() / 4, coord() / 4, 500 + r() * 9000, 80 + r() * 900, (r() - 0.5) * 2 * Math.PI);
  else if (q < 0.5) points = [pt(), pt()].concat(r() < 0.5 ? [] : [pt()]);
  else if (q < 0.6) {
    const a = pt();
    const b = { x: a.x + 4000, y: a.y + 900 };
    points = [a, b, { x: a.x + 2000, y: a.y + 450 }, { x: a.x + 8000, y: a.y + 1800 }];
  } else {
    const n = 3 + Math.floor(r() * 9);
    points = Array.from({ length: n }, () => (r() < 0.1 && i > 0 ? { x: 1000, y: 1000 } : pt()));
  }
  const top = 1000 + r() * 3000;
  const bottom = r() < 0.2 ? 0 : r() * 500;
  run("thinRun", () => thinRun(points, top, bottom), () => thinRunTs(points, top, bottom));
}
const badTop: Pt[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 300 }];
runInvalid("thinRun", () => thinRun(badTop, Number.NaN, 0), () => thinRunTs(badTop, Number.NaN, 0));

// retainingBand: wall lines of 2 to 12 corners, every option set, and the widths from zero to wider than the wall
const allOpts: RetainingOptions[] = [];
for (const left of [true, false]) for (const right of [true, false]) for (const start of [true, false]) for (const end of [true, false]) {
  allOpts.push({ width: 200, left, right, start, end, padOffset: 0 });
}
function randomWall(): { v: RetainingVertex[]; o: RetainingOptions } {
  const n = 2 + Math.floor(r() * 11);
  const v: RetainingVertex[] = [];
  let cur = pt();
  let ang = (r() - 0.5) * 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    v.push({ x: cur.x, y: cur.y, left: 3000 * r(), right: 1000 * r(), pad: r() < 0.3 ? 0 : 800 * r() });
    ang += (r() - 0.5) * 1.2;
    const len = 200 + r() * 5000;
    cur = { x: cur.x + Math.cos(ang) * len, y: cur.y + Math.sin(ang) * len };
  }
  const o = { ...pick(r, allOpts), width: pick(r, [0, 60, 200, 600, 1, 4000]), padOffset: pick(r, [0, -100, 150, 1000]) };
  return { v, o };
}
for (let i = 0; i < 1600; i++) {
  const { v, o } = randomWall();
  run("retainingBand", () => retainingBand(v, o), () => retainingBandTs(v, o));
}
run("retainingBand", () => retainingBand([{ x: 0, y: 0, left: 3000, right: 1000, pad: 0 }], allOpts[0]!), () => retainingBandTs([{ x: 0, y: 0, left: 3000, right: 1000, pad: 0 }], allOpts[0]!));
runInvalid("retainingBand", () => retainingBand([{ x: 0, y: 0, left: 3000, right: 1000, pad: 0 }, { x: 9000, y: 0, left: 1, right: 2, pad: 0 }], { ...allOpts[0]!, width: Number.NaN }), () => retainingBandTs([{ x: 0, y: 0, left: 3000, right: 1000, pad: 0 }, { x: 9000, y: 0, left: 1, right: 2, pad: 0 }], { ...allOpts[0]!, width: Number.NaN }));

// carriedHeights: the same number of corners (by order) or a different number (from the nearest place along the old line)
for (let i = 0; i < 1600; i++) {
  const m = 2 + Math.floor(r() * 7);
  const old: RetainingVertex[] = Array.from({ length: m }, () => ({ x: coord(), y: coord(), left: 3000 * r(), right: 1000 * r(), pad: 500 * r() }));
  const n = r() < 0.4 ? m : 1 + Math.floor(r() * 10);
  const line: Pt[] = Array.from({ length: n }, () => pt());
  run("carriedHeights", () => carriedHeights(old, line), () => carriedHeightsTs(old, line));
}
run("carriedHeights", () => carriedHeights([], []), () => carriedHeightsTs([], []));
runInvalid("carriedHeights", () => carriedHeights([{ x: 0, y: 0, left: 1, right: 2, pad: 3 }, { x: 9, y: 9, left: 1, right: 2, pad: 3 }], [{ x: Number.POSITIVE_INFINITY, y: 0 }]), () => carriedHeightsTs([{ x: 0, y: 0, left: 1, right: 2, pad: 3 }, { x: 9, y: 9, left: 1, right: 2, pad: 3 }], [{ x: Number.POSITIVE_INFINITY, y: 0 }]));

// ---- report ----

for (const [name, s] of stats) {
  console.log(`${name}: ${s.compared} valid compared (${s.nonEmpty} non-empty), ${s.invalid} invalid`);
  check(s.compared >= 1000, `${name} has at least 1000 valid cases`);
}

// ---- timing: a typical object, the normal path (strict off) ----

function time(label: string, ts: () => unknown, routed: () => unknown, reps = 3000): void {
  strict = false;
  for (let i = 0; i < 200; i++) {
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

const wallRuns: RunSource[] = [
  { start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, top: 3000, bottom: 0, thickness: 200 },
  { start: { x: 5000, y: 0 }, end: { x: 5000, y: 4000 }, top: 2000, bottom: 0, thickness: 200 },
  { start: { x: 5000, y: 4000 }, end: { x: 9000, y: 4100 }, top: 2500, bottom: 0, thickness: 200 },
];
time("chainRuns (3 runs)", () => chainRunsTs(wallRuns), () => chainRuns(wallRuns));
const extrude: Pt[] = box(0, 0, 4000, 300, 0.4);
time("thinRun (box)", () => thinRunTs(extrude, 2500, 100), () => thinRun(extrude, 2500, 100));
const wall: RetainingVertex[] = [
  { x: 0, y: 0, left: 3000, right: 1000, pad: 0 },
  { x: 5000, y: 0, left: 3500, right: 1500, pad: 200 },
  { x: 9000, y: 3000, left: 3200, right: 1200, pad: 150 },
];
const wallOpts: RetainingOptions = { width: 200, left: true, right: true, start: true, end: true, padOffset: 0 };
time("retainingBand (3 corners)", () => retainingBandTs(wall, wallOpts), () => retainingBand(wall, wallOpts), 1000);
const newLine: Pt[] = [{ x: 0, y: 0 }, { x: 2500, y: 0 }, { x: 5000, y: 0 }, { x: 9000, y: 3000 }];
time("carriedHeights (3 to 4 corners)", () => carriedHeightsTs(wall, newLine), () => carriedHeights(wall, newLine));

console.log(`handed back by the module: ${handed} (the invalid cases only)`);
if (failures === 0) console.log("all passed");
else {
  console.log(`${failures} failed`);
  process.exit(1);
}
