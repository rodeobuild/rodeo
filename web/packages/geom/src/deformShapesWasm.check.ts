// Checks geom.wasm's Deform sums (../rust/src/deform.rs, module 13: op 1301 deformed, op 1302 deformedAround) against
// deformShapes.ts's deformedTs and deformedAroundTs bodies: the same triangles to the bit, for every deformation
// (twist, twistFace, taper, bulge, bend, with their options) and for a face's neighbours, on seeded made-up solids
// (boxes, cylinders, spheres of many resolutions, empty meshes, one face, open shells, random soup). The module's own
// answers are read with wasm.strict, so a module that hands over or traps is not hidden by its TypeScript; the routed
// deformed and deformedAround are compared to the TypeScript too. Then times the TypeScript against the module on a
// 10,000-triangle sphere. Run from web/:
//   npx tsx packages/geom/src/deformShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { SolidFace } from "./solidOps.ts";
import { wasm } from "./wasm.ts";
import * as D from "./deformShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let aroundCases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

type V3 = [number, number, number];
type Tri = [V3, V3, V3];

/** Triangles flat, 9 numbers each. */
const flatOfTris = (tris: Tri[]): number[] => tris.flat(2);

/** A box, its 12 triangles. */
function box(lo: V3, hi: V3): Tri[] {
  const c = (x: 0 | 1, y: 0 | 1, z: 0 | 1): V3 => [x ? hi[0] : lo[0], y ? hi[1] : lo[1], z ? hi[2] : lo[2]];
  const q = (a: V3, b: V3, cc: V3, d: V3): Tri[] => [[a, b, cc], [a, cc, d]];
  return [
    ...q(c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0)),
    ...q(c(0, 0, 1), c(0, 1, 1), c(1, 1, 1), c(1, 0, 1)),
    ...q(c(0, 0, 0), c(0, 0, 1), c(1, 0, 1), c(1, 0, 0)),
    ...q(c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1)),
    ...q(c(0, 0, 0), c(0, 1, 0), c(0, 1, 1), c(0, 0, 1)),
    ...q(c(1, 0, 0), c(1, 0, 1), c(1, 1, 1), c(1, 1, 0)),
  ];
}

/** A sphere of lat by lon cells, with poles' degenerate triangles. */
function sphere(lat: number, lon: number, r: number, centre: V3): Tri[] {
  const p = (i: number, j: number): V3 => {
    const th = (Math.PI * i) / lat;
    const ph = (2 * Math.PI * j) / lon;
    return [centre[0] + r * Math.sin(th) * Math.cos(ph), centre[1] + r * Math.sin(th) * Math.sin(ph), centre[2] + r * Math.cos(th)];
  };
  const out: Tri[] = [];
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      out.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return out;
}

/** A closed cylinder of n sides with fan caps. */
function cylinder(n: number, h: number, r: number): Tri[] {
  const out: Tri[] = [];
  const bottom = (k: number): V3 => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n), 0];
  const top = (k: number): V3 => [bottom(k)[0], bottom(k)[1], h];
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    out.push([bottom(k), bottom(k2), top(k2)], [bottom(k), top(k2), top(k)]);
    out.push([[0, 0, 0], bottom(k2), bottom(k)]);
    out.push([[0, 0, h], top(k), top(k2)]);
  }
  return out;
}

/** Random triangles in a cube, including degenerate ones. */
function soup(count: number, rand: () => number): Tri[] {
  const pt = (): V3 => [rand() * 10 - 5, rand() * 10 - 5, rand() * 10 - 5];
  const out: Tri[] = [];
  for (let i = 0; i < count; i++) out.push([pt(), pt(), pt()]);
  if (count > 2) out.push([out[0][0], out[0][0], out[0][1]]);
  return out;
}

/** A shell with some triangles taken away, so its sides are open. */
const openShell = (tris: Tri[], every: number): Tri[] => tris.filter((_, i) => i % every !== 0);

const meshes: { name: string; tris: Tri[] }[] = [
  { name: "box", tris: box([-1, -2, 0], [3, 2, 4]) },
  { name: "unit cube", tris: box([0, 0, 0], [1, 1, 1]) },
  { name: "cylinder 6", tris: cylinder(6, 4, 1.5) },
  { name: "cylinder 24", tris: cylinder(24, 10, 3) },
  { name: "sphere 4x6", tris: sphere(4, 6, 2, [0, 0, 0]) },
  { name: "sphere 12x16", tris: sphere(12, 16, 5, [1, -1, 2]) },
  { name: "sphere 30x40 far off", tris: sphere(30, 40, 4, [700, -300, 50]) },
  { name: "open sphere", tris: openShell(sphere(10, 12, 3, [0, 0, 0]), 4) },
  { name: "open cylinder", tris: openShell(cylinder(10, 5, 2), 3) },
  { name: "soup", tris: soup(60, prng(7)) },
  { name: "empty", tris: [] },
  { name: "one face", tris: [[[0, 0, 0], [2, 0, 0], [0, 3, 0]]] },
  { name: "tiny", tris: box([0, 0, 0], [1e-6, 1e-6, 1e-6]) },
];

type Frame = D.Frame;
const frames: Frame[] = [
  { center: [0, 0, 0], axis: [0, 0, 1], across: [1, 0, 0] },
  { center: [1, 2, 3], axis: [0, 1, 0], across: [0, 0, 1] },
  { center: [-2, 0.5, 1], axis: [0.6, 0, 0.8], across: [0.8, 0, -0.6] },
];

const bends: D.Bend[] = [
  { start: [0, 0, 0], along: [1, 0, 0], toward: [0, 1, 0], length: 4, degrees: 45, symmetric: false, finite: false },
  { start: [1, -1, 0], along: [0, 1, 0], toward: [-1, 0, 0], length: 3, degrees: -90, symmetric: true, finite: true },
  { start: [0, 0, 0], along: [0, 0, 1], toward: [1, 0, 0], length: 6, degrees: 720, symmetric: false, finite: true },
  { start: [0, 0, 0], along: [1, 0, 0], toward: [0, 1, 0], length: 2, degrees: 0, symmetric: true, finite: false },
];

/** Each deformation, its amounts, far heights and options. */
function specsFor(size: number): D.DeformSpec[] {
  const out: D.DeformSpec[] = [];
  for (const frame of frames) {
    for (const far of [size, -size, 0.5 * size, 2 * size]) {
      for (const amount of [45, -120, 0.3, 2.5]) {
        out.push({ kind: "twist", frame, far, amount, symmetric: false });
        out.push({ kind: "twistFace", frame, far, amount, symmetric: false });
      }
      for (const amount of [0.5, 1.5, 3, -2]) {
        for (const symmetric of [false, true]) {
          out.push({ kind: "taper", frame, far, amount, symmetric });
          out.push({ kind: "bulge", frame, far, amount, symmetric });
        }
      }
    }
    for (const bend of bends) {
      out.push({ kind: "bend", frame, far: 0, amount: 0, symmetric: false, bend });
    }
  }
  return out;
}

/** A solid's flat triangles' size: the corner to corner of its box, as sizeOfPoints. */
function sizeOf(tris: Tri[]): number {
  if (!tris.length) return 1;
  return D.sizeOfPoints(tris.flat());
}

let deformedValid = 0;
for (const { name, tris } of meshes) {
  const flat = flatOfTris(tris);
  const size = sizeOf(tris);
  const longestList = [size / 24, size / 8, size, Infinity];
  for (const spec of specsFor(size)) {
    for (const longest of longestList) {
      const label = `deformed ${name} ${spec.kind} ${JSON.stringify(spec.amount)} ${longest}`;
      const want = D.deformedTs(flat, D.mapOf(spec), longest);
      const direct = wasm.strict(1301, [Float64Array.from(flat), D.paramsOf(spec), longest]);
      const routed = D.deformed(flat, spec, longest);
      check(same(Array.from(direct as ArrayLike<number>), want), `module answers ${label}`);
      check(same(routed, want), `routed ${label}`);
      cases++;
      deformedValid++;
      if (want.length > 0) nonEmpty++;
    }
  }
}
console.log(`deformed: ${deformedValid} solids and deformations compared`);

// deformedAround: a face's triangles are the ones named by `around`; the triangles beyond stay as they are
let aroundValid = 0;
const seededAround = prng(11);
for (const { name, tris } of meshes) {
  if (!tris.length) continue;
  const points: V3[] = [];
  const index = new Map<string, number>();
  const idx = (p: V3): number => {
    const k = p.join(",");
    let v = index.get(k);
    if (v === undefined) {
      v = points.length;
      points.push(p);
      index.set(k, v);
    }
    return v;
  };
  const triangles = tris.map((t) => [idx(t[0]), idx(t[1]), idx(t[2])] as [number, number, number]);
  const face = { mesh: { points, triangles } } as unknown as SolidFace;
  const size = sizeOf(tris);
  const sets: Set<number>[] = [
    new Set(triangles.map((_, i) => i)),
    new Set(triangles.map((_, i) => i).filter((i) => i % 3 === 0)),
    new Set([0]),
    new Set(),
    new Set(triangles.map((_, i) => i).filter(() => seededAround() < 0.4)),
  ];
  for (const around of sets) {
    for (const spec of specsFor(size).filter((s) => s.kind === "twistFace" || s.kind === "taper" || s.kind === "bulge")) {
      for (const longest of [size / 16, size / 3]) {
        const label = `deformedAround ${name} ${spec.kind} ${around.size} ${longest}`;
        const flags = Float64Array.from(triangles.map((_, i) => (around.has(i) ? 1 : 0)));
        const flatPoints = Float64Array.from(points.flat());
        const flatTris = Float64Array.from(triangles.flat());
        const want = D.deformedAroundTs(face, around, D.mapOf(spec), longest);
        const direct = wasm.strict(1302, [flatPoints, flatTris, flags, D.paramsOf(spec), longest]);
        const routed = D.deformedAround(face, around, spec, longest);
        check(same(Array.from(direct as ArrayLike<number>), want), `module answers ${label}`);
        check(same(routed, want), `routed ${label}`);
        cases++;
        aroundCases++;
        aroundValid++;
        if (want.length > 0) nonEmpty++;
      }
    }
  }
}
console.log(`deformedAround: ${aroundValid} faces and deformations compared`);

// timing: a 10,000-triangle sphere, best of three
{
  const big = sphere(50, 100, 3000, [0, 0, 0]);
  const flat = flatOfTris(big);
  const size = sizeOf(big);
  const spec: D.DeformSpec = { kind: "taper", frame: frames[0], far: 2 * size, amount: 1.5, symmetric: false };
  const longest = size / 24;
  const best = (fn: () => unknown): number => {
    let b = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      fn();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const tsMs = best(() => D.deformedTs(flat, D.mapOf(spec), longest));
  const wasmMs = best(() => D.deformed(flat, spec, longest));
  console.log(`timing, ${big.length.toLocaleString("en")} triangles (taper, best of 3): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  const want = D.deformedTs(flat, D.mapOf(spec), longest);
  check(same(D.deformed(flat, spec, longest), want), "the timed solid matches");
}

console.log(`cases ${cases} (non-empty ${nonEmpty}), deformedAround ${aroundCases}, failures ${failures}`);
console.log(failures ? `${failures} failed` : "deformShapes module ok");
if (failures) process.exit(1);
