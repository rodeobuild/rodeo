// Checks geom.wasm's unfolded (../rust/src/power.rs, module 6, op 607) against powerPackShapes.ts's unfoldedTs body: the
// same pieces to the bit on seeded made-up meshes: boxes, tubes and cones with their caps, plates with holes, spheres
// (curved two ways, so a sentence), random triangles, open and holed meshes, degenerate, duplicated and collinear
// triangles, repeated points, an empty list and a NaN. Each case compares the routed unfolded with unfoldedTs, keys in
// order; where both throw it counts as agreeing. The module hands some meshes to the TypeScript (a degenerate hinge, a
// NaN turn, a sort it can't match): those are counted, not compared. Then times the TypeScript against the module on a
// realistic mesh (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/powerPackUnfoldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { unfolded, unfoldedTs } from "./powerPackShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let bothThrow = 0;
let handOffs = 0;
let sentences = 0;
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

/** Whether two answers agree to the bit, keys in order. */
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

/** Runs the TypeScript body and the routed export on one mesh. Both throwing counts as agreeing; one throwing alone fails. */
function compare(what: string, tris: number[]): void {
  cases++;
  let t: unknown;
  let tErr: unknown;
  let m: unknown;
  let mErr: unknown;
  try {
    t = unfoldedTs(tris);
  } catch (e) {
    tErr = e;
  }
  // the module hands some meshes to the TypeScript: those are counted here, and the export is compared all the same
  if (wasm.call(607, [Float64Array.from(tris)]) === NO_WASM) handOffs++;
  try {
    m = unfolded(tris);
  } catch (e) {
    mErr = e;
  }
  if (tErr !== undefined || mErr !== undefined) {
    if (tErr !== undefined && mErr !== undefined) {
      bothThrow++;
      return;
    }
    fail(`${what}: ${tErr !== undefined ? "the TypeScript" : "the module"} throws alone`);
    return;
  }
  if (!same(m, t)) fail(`${what}: differs`);
  if (typeof t === "string") sentences++;
  else if (Array.isArray(t) && t.length > 0) nonEmpty++;
}

type P3 = readonly [number, number, number];

function tri(out: number[], a: P3, b: P3, c: P3): void {
  out.push(...a, ...b, ...c);
}

/** a tube about the z axis, n sides, with its caps when they're wanted */
function tube(n: number, r: number, h: number, caps: boolean, top = r): number[] {
  const out: number[] = [];
  const at = (i: number, z: number, rad: number): P3 => [rad * Math.cos((2 * Math.PI * i) / n), rad * Math.sin((2 * Math.PI * i) / n), z];
  for (let i = 0; i < n; i++) {
    tri(out, at(i, 0, r), at(i + 1, 0, r), at(i + 1, h, top));
    tri(out, at(i, 0, r), at(i + 1, h, top), at(i, h, top));
    if (caps) {
      tri(out, [0, 0, 0], at(i + 1, 0, r), at(i, 0, r));
      if (top > 0) tri(out, [0, 0, h], at(i, h, top), at(i + 1, h, top));
    }
  }
  return out;
}

/** a grid plate in the plane z = 0 with a rectangle of cells left out, and each point lifted by bend * a bump */
function plate(n: number, hole: [number, number, number, number] | null, bend: number): number[] {
  const out: number[] = [];
  const pt = (i: number, j: number): P3 => [i, j, bend * Math.sin(i * 0.7) * Math.cos(j * 0.9)];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (hole && i >= hole[0] && i < hole[1] && j >= hole[2] && j < hole[3]) continue;
      tri(out, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1));
      tri(out, pt(i, j), pt(i + 1, j + 1), pt(i, j + 1));
    }
  }
  return out;
}

/** a UV sphere of radius 10 */
function sphere(n: number, m: number): number[] {
  const out: number[] = [];
  const at = (i: number, j: number): P3 => {
    const th = (Math.PI * i) / m;
    const ph = (2 * Math.PI * j) / n;
    return [10 * Math.sin(th) * Math.cos(ph), 10 * Math.sin(th) * Math.sin(ph), 10 * Math.cos(th)];
  };
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      tri(out, at(i, j), at(i + 1, j), at(i + 1, j + 1));
      tri(out, at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  return out;
}

function box(w: number, d: number, h: number): number[] {
  const c = [
    [0, 0, 0],
    [w, 0, 0],
    [w, d, 0],
    [0, d, 0],
    [0, 0, h],
    [w, 0, h],
    [w, d, h],
    [0, d, h],
  ] as const;
  const faces = [
    [0, 1, 2, 3],
    [4, 7, 6, 5],
    [0, 4, 5, 1],
    [1, 5, 6, 2],
    [2, 6, 7, 3],
    [3, 7, 4, 0],
  ];
  const out: number[] = [];
  for (const [a, b, cc, dd] of faces) {
    tri(out, c[a]!, c[b]!, c[cc]!);
    tri(out, c[a]!, c[cc]!, c[dd]!);
  }
  return out;
}

function randomTriangles(rnd: () => number, n: number, span: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = [rnd() * span, rnd() * span, rnd() * span * 0.3];
    for (let k = 0; k < 3; k++) out.push(c[0]! + (rnd() - 0.5) * span * 0.4, c[1]! + (rnd() - 0.5) * span * 0.4, c[2]! + (rnd() - 0.5) * 5);
  }
  return out;
}

/** drop each triangle with probability p, so the mesh comes out open and holed */
function holed(rnd: () => number, tris: number[], p: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 8 < tris.length; i += 9) if (rnd() >= p) out.push(...tris.slice(i, i + 9));
  return out;
}

// the seeded meshes: each kind of shape, open or closed, bent or flat, holed or whole
for (let seed = 1; seed <= 120; seed++) {
  const rnd = prng(seed * 7919);
  const kind = seed % 7;
  let tris: number[];
  if (kind === 0) tris = tube(3 + Math.floor(rnd() * 10), 1 + rnd() * 20, 1 + rnd() * 30, rnd() < 0.5);
  else if (kind === 1) tris = tube(4 + Math.floor(rnd() * 8), 5, 10, true, 0);
  else if (kind === 2) tris = plate(3 + Math.floor(rnd() * 6), rnd() < 0.5 ? [1, 2, 1, 2] : null, rnd() < 0.5 ? 0 : rnd() * 3);
  else if (kind === 3) tris = sphere(4 + Math.floor(rnd() * 6), 3 + Math.floor(rnd() * 4));
  else if (kind === 4) tris = box(1 + rnd() * 9, 1 + rnd() * 9, 1 + rnd() * 9);
  else if (kind === 5) tris = randomTriangles(rnd, 1 + Math.floor(rnd() * 20), 10 + rnd() * 100);
  else tris = tube(6 + Math.floor(rnd() * 6), 3, 4, false);
  if (rnd() < 0.4) tris = holed(rnd, tris, 0.1 + rnd() * 0.4);
  compare(`unfold ${seed} kind ${kind}`, tris);
}

// the edge cases: each goes the way the TypeScript goes
compare("unfold empty", []);
compare("unfold zero-area", [0, 0, 0, 0, 0, 0, 0, 0, 0]);
compare("unfold collinear", [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
compare("unfold repeated corner", [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0]);
const one = tube(8, 4, 6, true);
compare("unfold duplicated", [...one, ...one.slice(0, 18)]);
compare("unfold a single triangle", [0, 0, 0, 3, 0, 0, 0, 4, 0]);
compare("unfold nan", [0, 0, 0, 1, 0, 0, Number.NaN, 1, 0]);
compare("unfold far apart", [0, 0, 0, 1e9, 0, 0, 0, 1e9, 0, 1e9, 0, 0, 0, 1e-9, 0, 1, 1, 0]);
compare("unfold tiny", [0, 0, 0, 1e-12, 0, 0, 0, 1e-12, 0, 0, 0, 1e-12, 1e-12, 0, 0, 0, 0, 0]);
for (let seed = 1; seed <= 20; seed++) {
  const rnd = prng(seed * 4241);
  // a closed box with a degenerate triangle and a repeated point stuck on
  const b = box(2 + rnd(), 2 + rnd(), 2 + rnd());
  compare(`unfold box with degenerate ${seed}`, [...b, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
}

// timing: the TypeScript against the module on realistic meshes (a warm call, best of five)
function best(f: () => unknown): number {
  f();
  let lo = Infinity;
  for (let k = 0; k < 5; k++) {
    const t0 = performance.now();
    f();
    lo = Math.min(lo, performance.now() - t0);
  }
  return lo;
}
const timedTube = tube(240, 10, 30, true);
const timedPlate = plate(40, [10, 20, 10, 20], 2);
const tubeTs = best(() => unfoldedTs(timedTube));
const tubeMod = best(() => unfolded(timedTube));
const plateTs = best(() => unfoldedTs(timedPlate));
const plateMod = best(() => unfolded(timedPlate));

console.log(`unfolded handed off to TypeScript on ${handOffs} of ${cases} meshes; ${sentences} answered with a sentence`);
console.log(`power unfold check: ${cases} cases, ${nonEmpty} non-empty, ${bothThrow} where both throw, ${failures} failures`);
console.log(
  `timing (best of 5, warm): unfolded on a capped tube of ${timedTube.length / 9} triangles: TypeScript ${tubeTs.toFixed(2)} ms, module ${tubeMod.toFixed(2)} ms; ` +
    `on a ${timedPlate.length / 9}-triangle plate with a hole: TypeScript ${plateTs.toFixed(2)} ms, module ${plateMod.toFixed(2)} ms`,
);
if (failures) process.exit(1);
