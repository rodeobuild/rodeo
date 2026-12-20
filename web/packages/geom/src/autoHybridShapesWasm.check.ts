// Checks geom.wasm's autoHybridShapes operations (../rust/src/auto.rs, module 8: ops 851 to 854) against the TypeScript
// bodies joinedTs, nestedTs, keyholeTs and hybridPlanTs: the same values to the bit, keys in order, on seeded made-up
// input: rings with holes, nested and touching rings, self-crossing and collinear rings, repeated points; straight
// pieces that branch, close and repeat; triangle soups with a cut through them, boxes, terrains and vertical walls,
// with each reach (none, a number, Infinity), each smoothing and both ways up. Each case compares the module's own
// answer (wasm.strict) with the TypeScript; a hand-off to the TypeScript is counted, not failed. Then times the
// TypeScript against the module on a realistic run (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/autoHybridShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { hybridPlanTs, joinedTs, keyholeTs, nestedTs, type HybridView } from "./autoHybridShapes.ts";
import { hybridPlan, joined, nested } from "./autoHybridShapes.ts";

type P = { x: number; y: number };
type P3 = [number, number, number];

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let throws = 0;
const perOp: Record<string, [number, number]> = {};
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two values agree to the bit, keys in order (plain objects, arrays and numbers). */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => same(v, b[i]));
  }
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    if (ka.join() !== Object.keys(b).join()) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** The path of the first place two values disagree (debugging the check). */
function firstDiff(a: unknown, b: unknown, path: string): string {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path} length ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return "";
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    if (Object.keys(a).join() !== Object.keys(b).join()) return `${path} keys ${Object.keys(a)} vs ${Object.keys(b)}`;
    for (const k of Object.keys(a)) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
    return "";
  }
  return same(a, b) ? "" : `${path}: ${String(a)} vs ${String(b)}`;
}

/** Whether a result has anything in it (a non-empty list at any depth). */
function filled(v: unknown): boolean {
  if (typeof v === "number") return true;
  if (Array.isArray(v)) return v.some(filled);
  if (v && typeof v === "object") return Object.values(v).some(filled);
  return false;
}

/** One case: the TypeScript against the module's strict answer, with the hand-offs and throws counted apart. */
function compare(op: string, input: unknown[], ts: () => unknown): void {
  cases++;
  const tally = (perOp[op] ??= [0, 0]);
  let tsValue: unknown;
  let tsErr = false;
  try {
    tsValue = ts();
  } catch {
    tsErr = true;
  }
  let modValue: unknown;
  let modErr: unknown;
  try {
    modValue = wasm.strict(Number(op), input);
  } catch (e) {
    modErr = e;
  }
  if (modErr instanceof HandedToTypeScript) {
    handed++;
    return;
  }
  if (modErr) {
    if (!tsErr) fail(`op ${op}: module threw (${String(modErr)}) where the TypeScript did not`);
    else throws++;
    return;
  }
  if (tsErr) {
    fail(`op ${op}: the TypeScript threw where the module did not`);
    return;
  }
  if (!same(tsValue, modValue)) {
    if (failures < 2) console.log("DBG first difference at", firstDiff(tsValue, modValue, "$"));
    fail(`op ${op}: module and TypeScript differ`);
    return;
  }
  if (filled(tsValue)) {
    nonEmpty++;
    tally[1]++;
  }
  tally[0]++;
}

// ---- argument lists, as the routed wrappers send them ----
const flatOf = (pts: readonly P[]): Float64Array => Float64Array.from(pts.flatMap((p) => [p.x, p.y]));
const joinedIn = (segs: readonly (readonly [P, P])[]): unknown[] => [Float64Array.from(segs.flatMap(([a, b]) => [a.x, a.y, b.x, b.y]))];
const nestedIn = (rings: readonly P[][]): unknown[] => [rings.map(flatOf)];
const keyholeIn = (outer: readonly P[], holes: readonly (readonly P[])[]): unknown[] => [flatOf(outer), holes.map(flatOf)];
const hybridIn = (objects: readonly ArrayLike<number>[], v: HybridView): unknown[] => [
  objects.map((o) => Float64Array.from(o)),
  v.cut,
  v.below,
  v.above,
  v.smoothing,
  v.up,
];

// ---- seeded made-up geometry ----
function jitter(r: () => number, p: P): P {
  return r() < 0.2 ? { x: p.x + (r() - 0.5) * 2e-4, y: p.y + (r() - 0.5) * 2e-4 } : p;
}

function lattice(r: () => number, n: number, scale: number): P {
  return { x: Math.floor(r() * n) * scale, y: Math.floor(r() * n) * scale };
}

/** Straight pieces for the joined cases: loops, chains, branches, repeats, zero-length and collinear runs. */
function segmentsCase(r: () => number): [P, P][] {
  const out: [P, P][] = [];
  const mode = Math.floor(r() * 4);
  const scale = [1, 0.5, 2, 0.1][Math.floor(r() * 4)];
  if (mode === 0) {
    // closed loops, possibly two sharing a point
    const n = 3 + Math.floor(r() * 7);
    const pts = Array.from({ length: n }, () => jitter(r, lattice(r, 5, scale)));
    for (let i = 0; i < n; i++) out.push([pts[i], pts[(i + 1) % n]]);
    if (r() < 0.4) {
      const m = 3 + Math.floor(r() * 4);
      const q = [pts[0], ...Array.from({ length: m }, () => lattice(r, 5, scale))];
      for (let i = 1; i < q.length; i++) out.push([q[i - 1], q[i]]);
      out.push([q[q.length - 1], q[0]]);
    }
  } else if (mode === 1) {
    // open chains, maybe with a branch
    const n = 2 + Math.floor(r() * 8);
    const pts = Array.from({ length: n }, () => jitter(r, lattice(r, 6, scale)));
    for (let i = 1; i < n; i++) out.push([pts[i - 1], pts[i]]);
    if (r() < 0.3) out.push([pts[Math.floor(r() * n)], lattice(r, 6, scale)]);
  } else if (mode === 2) {
    // random pieces on a tight lattice: repeats, zero-length, crossings
    const n = Math.floor(r() * 25);
    for (let i = 0; i < n; i++) out.push([lattice(r, 4, scale), lattice(r, 4, scale)]);
  } else {
    // collinear runs and their repeats
    const n = 2 + Math.floor(r() * 5);
    for (let i = 0; i < n; i++) out.push([{ x: i * scale, y: 0 }, { x: (i + 1) * scale, y: 0 }]);
    if (r() < 0.5) out.push([{ x: 0, y: 0 }, { x: n * scale, y: 0 }]);
  }
  return out;
}

/** Rings for the nested cases: concentric, holed, touching, self-crossing, collinear, repeated, zero-area. */
function ringsCase(r: () => number): P[][] {
  const rings: P[][] = [];
  const mode = Math.floor(r() * 5);
  const k = 1 + Math.floor(r() * 5);
  for (let i = 0; i < k; i++) {
    if (mode === 0) {
      // concentric squares of random sizes and centres
      const s = (k - i) * (1 + Math.floor(r() * 3));
      rings.push([{ x: 0, y: 0 }, { x: s, y: 0 }, { x: s, y: s }, { x: 0, y: s }]);
    } else if (mode === 1) {
      // random polygons anywhere (often self-crossing)
      const n = 3 + Math.floor(r() * 6);
      rings.push(Array.from({ length: n }, () => ({ x: r() * 10, y: r() * 10 })));
    } else if (mode === 2) {
      // squares that touch or share edges
      const x = Math.floor(r() * 4) * 2;
      rings.push([{ x, y: 0 }, { x: x + 2, y: 0 }, { x: x + 2, y: 2 }, { x, y: 2 }]);
    } else if (mode === 3) {
      // collinear and repeated points
      const x = i * 1.5;
      rings.push([{ x, y: 0 }, { x: x + 1, y: 0 }, { x: x + 1, y: 0 }, { x: x + 2, y: 0 }]);
    } else {
      // a box with a hole-ish square somewhere, a random triangle
      if (i === 0) rings.push([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
      else {
        const c = { x: r() * 10, y: r() * 10 };
        const h = r() * 4;
        rings.push([{ x: c.x - h, y: c.y - h }, { x: c.x + h, y: c.y - h }, { x: c.x + h, y: c.y + h }, { x: c.x - h, y: c.y + h }].map((p) => jitter(r, p)));
      }
    }
  }
  return rings;
}

/** A triangle soup: boxes, terrains, random triangles, vertical walls, duplicates. */
function soupCase(r: () => number): number[] {
  const mode = Math.floor(r() * 4);
  const tris: P3[][] = [];
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
    const c = (x: number, y: number, z: number): P3 => [x, y, z];
    const faces = [
      [c(x0, y0, z0), c(x1, y0, z0), c(x1, y1, z0), c(x0, y1, z0)],
      [c(x0, y0, z1), c(x1, y0, z1), c(x1, y1, z1), c(x0, y1, z1)],
      [c(x0, y0, z0), c(x1, y0, z0), c(x1, y0, z1), c(x0, y0, z1)],
      [c(x0, y1, z0), c(x1, y1, z0), c(x1, y1, z1), c(x0, y1, z1)],
      [c(x0, y0, z0), c(x0, y1, z0), c(x0, y1, z1), c(x0, y0, z1)],
      [c(x1, y0, z0), c(x1, y1, z0), c(x1, y1, z1), c(x1, y0, z1)],
    ];
    for (const f of faces) {
      tris.push([f[0], f[1], f[2]], [f[0], f[2], f[3]]);
    }
  };
  if (mode === 0) {
    const n = 1 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const x = Math.floor(r() * 4) * 3;
      const y = Math.floor(r() * 4) * 3;
      box(x, y, 0, x + 2 + Math.floor(r() * 2), y + 2, 1 + Math.floor(r() * 4));
    }
  } else if (mode === 1) {
    const n = 2 + Math.floor(r() * 5);
    const h = Array.from({ length: (n + 1) * (n + 1) }, () => Math.floor(r() * 5));
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const z = (a: number, b: number): number => h[a * (n + 1) + b];
        tris.push([[i, j, z(i, j)], [i + 1, j, z(i + 1, j)], [i + 1, j + 1, z(i + 1, j + 1)]]);
        tris.push([[i, j, z(i, j)], [i + 1, j + 1, z(i + 1, j + 1)], [i, j + 1, z(i, j + 1)]]);
      }
  } else if (mode === 2) {
    const n = 1 + Math.floor(r() * 12);
    for (let i = 0; i < n; i++) {
      const p = (): P3 => [Math.floor(r() * 8) / 2, Math.floor(r() * 8) / 2, Math.floor(r() * 6) / 2];
      tris.push([p(), p(), p()]);
    }
    if (tris.length && r() < 0.5) tris.push(tris[0]);
  } else {
    // a wall: a vertical quad, and a flat one at a level
    tris.push([[0, 0, 0], [4, 0, 0], [4, 0, 3]], [[0, 0, 0], [4, 0, 3], [0, 0, 3]]);
    tris.push([[0, 1, 1], [4, 1, 1], [4, 3, 1]], [[0, 1, 1], [4, 3, 1], [0, 3, 1]]);
  }
  return tris.flat(2);
}

const VIEWS: Array<Partial<HybridView>> = [
  { below: null, above: null },
  { below: 0.5, above: null },
  { below: null, above: 1 },
  { below: Infinity, above: Infinity },
  { below: 2, above: 0.25 },
  { below: 0, above: 0 },
];

// ---- the cases ----
const r0 = prng(20261219);
for (let c = 0; c < 320; c++) {
  const segs = segmentsCase(r0);
  compare("851", joinedIn(segs), () => joinedTs(segs));
}
for (let c = 0; c < 240; c++) {
  const rings = ringsCase(r0);
  compare("852", nestedIn(rings), () => nestedTs(rings));
  // a ring and its holes, from the nested answer (every outer ring)
  for (const { outer, holes } of nestedTs(rings)) {
    compare("853", keyholeIn(outer, holes), () => keyholeTs(outer, holes));
  }
}
// keyhole on its own: the holes from a hand-made outline
for (let c = 0; c < 60; c++) {
  const outer = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  const holes: P[][] = Array.from({ length: 1 + Math.floor(r0() * 3) }, () => {
    const x = r0() * 8;
    const y = r0() * 8;
    return [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }];
  });
  compare("853", keyholeIn(outer, holes), () => keyholeTs(outer, holes));
}
let planCases = 0;
for (let c = 0; c < 200; c++) {
  const soup = soupCase(r0);
  const objects = [soup, soupCase(r0)];
  const view: HybridView = {
    ...(VIEWS[c % VIEWS.length] as Pick<HybridView, "below" | "above">),
    cut: Math.floor(r0() * 6) / 2 + (c % 3 === 0 ? 0.25 : 0),
    smoothing: [0, 30, 60, 89][Math.floor(r0() * 4)],
    up: r0() < 0.4,
  };
  compare("854", hybridIn(objects, view), () => hybridPlanTs(objects, view));
  planCases++;
}

// the routed exports agree with their TypeScript bodies on these inputs too (a hand-off gives the TypeScript's own answer)
for (let c = 0; c < 40; c++) {
  const segs = segmentsCase(r0);
  if (!same(joined(segs), joinedTs(segs))) fail("joined (routed) differs from joinedTs");
  const rings = ringsCase(r0);
  if (!same(nested(rings), nestedTs(rings))) fail("nested (routed) differs from nestedTs");
  const soup = soupCase(r0);
  const view: HybridView = { cut: 1, below: null, above: 1, smoothing: 30, up: false };
  if (!same(hybridPlan([soup], view), hybridPlanTs([soup], view))) fail("hybridPlan (routed) differs from hybridPlanTs");
}
// hand-offs: an empty ring, a corner that is not a number, a cut that is not a number; the routed answer is the TypeScript's
const handoffSegs: [P, P][] = [[{ x: NaN, y: 0 }, { x: 1, y: 0 }], [{ x: 1, y: 0 }, { x: 1, y: 1 }]];
if (!same(joined(handoffSegs), joinedTs(handoffSegs))) fail("joined hand-off differs from joinedTs");
if (!same(nested([[]]), nestedTs([[]]))) fail("nested hand-off differs from nestedTs");
const nanSoup = [0, 0, 0, 1, 0, 0, NaN, 1, 0];
const nanView: HybridView = { cut: 0.5, below: 1, above: null, smoothing: 30, up: false };
if (!same(hybridPlan([nanSoup], nanView), hybridPlanTs([nanSoup], nanView))) fail("hybridPlan hand-off differs from hybridPlanTs");
const badCut: HybridView = { cut: NaN, below: null, above: null, smoothing: 30, up: true };
if (!same(hybridPlan([soupCase(r0)], badCut), hybridPlanTs([soupCase(r0)], badCut))) fail("hybridPlan NaN cut differs from hybridPlanTs");
console.log("hand-off and routed cases compared");

console.log(`autoHybridShapes ops: ${cases} cases (${planCases} plan cases), ${nonEmpty} non-empty, ${handed} handed to TypeScript, ${throws} throws on both sides`);
for (const [op, [n, ne]] of Object.entries(perOp)) console.log(`  op ${op}: ${n} compared, ${ne} non-empty`);

// ---- timing: the TypeScript against the module, a warm call, best of five ----
function best(f: () => unknown): number {
  f();
  let m = Infinity;
  for (let i = 0; i < 5; i++) {
    const t = performance.now();
    f();
    m = Math.min(m, performance.now() - t);
  }
  return m;
}
const rt = prng(7);
const grid: number[] = [];
{
  const n = 60;
  const h = Array.from({ length: (n + 1) * (n + 1) }, () => Math.floor(rt() * 4));
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const z = (a: number, b: number): number => h[a * (n + 1) + b];
      grid.push(i, j, z(i, j), i + 1, j, z(i + 1, j), i + 1, j + 1, z(i + 1, j + 1));
      grid.push(i, j, z(i, j), i + 1, j + 1, z(i + 1, j + 1), i, j + 1, z(i, j + 1));
    }
}
const timeView: HybridView = { cut: 1.5, below: 1, above: null, smoothing: 30, up: false };
const tsPlan = best(() => hybridPlanTs([grid], timeView));
const modPlan = best(() => wasm.strict(854, hybridIn([grid], timeView)));
console.log(`timing hybridPlan, ${grid.length / 9} triangles: TS ${tsPlan.toFixed(3)} ms, module ${modPlan.toFixed(3)} ms`);

const segsBig: [P, P][] = [];
{
  const n = 5400;
  for (let i = 0; i < n; i++) {
    const a = { x: Math.floor(i / 2) % 300, y: Math.floor(i / 600) };
    segsBig.push([a, { x: a.x + 1, y: a.y }]);
  }
}
const tsJoin = best(() => joinedTs(segsBig));
const modJoin = best(() => wasm.strict(851, joinedIn(segsBig)));
console.log(`timing joined, ${segsBig.length} pieces: TS ${tsJoin.toFixed(3)} ms, module ${modJoin.toFixed(3)} ms`);

const outerBig = Array.from({ length: 400 }, (_, i) => ({ x: Math.cos((i / 400) * 2 * Math.PI) * 100, y: Math.sin((i / 400) * 2 * Math.PI) * 100 }));
const holesBig = Array.from({ length: 20 }, (_, k) => Array.from({ length: 30 }, (_, i) => ({ x: k * 8 - 60 + Math.cos(i) * 1.5, y: Math.sin(i) * 1.5 })));
const tsKey = best(() => keyholeTs(outerBig, holesBig));
const modKey = best(() => wasm.strict(853, keyholeIn(outerBig, holesBig)));
console.log(`timing keyhole, 400 outer and 20 holes of 30: TS ${tsKey.toFixed(3)} ms, module ${modKey.toFixed(3)} ms`);

console.log(failures === 0 ? `autoHybridShapesWasm.check: all ${cases} cases pass, ${failures} failures` : `autoHybridShapesWasm.check: ${failures} failures in ${cases} cases`);
process.exit(failures === 0 ? 0 : 1);
