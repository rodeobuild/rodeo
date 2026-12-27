// Checks the solid booleans on hard cases (csg.ts) for a closed result with the right volume: several cutters in one
// go, a cutter flush with a face, a tangent cylinder, parts 100 km from the origin, an imported mesh flat only to about
// 1e-5, a torus against a cylinder, and a rounded pocket. Run from web/:
//   npx tsx packages/vwx/src/csgHard.check.ts [--wasm]
// With --wasm the same checks run on csg.wasm (the Rust build) instead of the TypeScript. Closed: every edge of the result is shared by exactly two triangles, facing opposite ways. Volume is measured from
// the origin of the part (so 100 km away keeps its size). The expected volumes are of the faceted solids.

import { readFileSync } from "node:fs";
import { intersectMeshes, subtractMeshes, unionMeshes, useCsgWasm } from "./csg.ts";

if (process.argv.includes("--wasm")) await useCsgWasm(readFileSync(new URL("../csg.wasm", import.meta.url)));

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V = [number, number, number];
const P = (x: number, y: number, z: number): V => [x, y, z];

/** a box, twelve triangles, wound outward */
function box(lo: V, hi: V): number[] {
  const [x0, y0, z0] = lo;
  const [x1, y1, z1] = hi;
  const faces: V[][] = [
    [P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), P(x1, y0, z0)],
    [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)],
    [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)],
    [P(x0, y1, z0), P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0)],
    [P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)],
    [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)],
  ];
  const out: number[] = [];
  for (const f of faces) for (const k of [[0, 1, 2], [0, 2, 3]]) for (const i of k) out.push(...f[i]);
  return out;
}

/** a closed n-sided cylinder on the z axis from `base` up `h`, with flat caps */
function cylinder(c: V, r: number, h: number, n: number): number[] {
  const out: number[] = [];
  const at = (a: number, z: number): V => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2] + z];
  const bottom: V = [c[0], c[1], c[2]];
  const top: V = [c[0], c[1], c[2] + h];
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n;
    const a1 = (2 * Math.PI * (i + 1)) / n;
    const [A, B, C, D] = [at(a0, 0), at(a1, 0), at(a1, h), at(a0, h)];
    out.push(...A, ...B, ...C, ...A, ...C, ...D);
    out.push(...bottom, ...B, ...A);
    out.push(...top, ...D, ...C);
  }
  return out;
}

/** a torus about the z axis at the origin: `R` to the tube's centre, `r` the tube */
function torus(R: number, r: number, nu = 32, nv = 16): number[] {
  const out: number[] = [];
  const at = (u: number, v: number): V => [(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const [u0, u1] = [(2 * Math.PI * i) / nu, (2 * Math.PI * (i + 1)) / nu];
      const [v0, v1] = [(2 * Math.PI * j) / nv, (2 * Math.PI * (j + 1)) / nv];
      const [a, b, c, d] = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  return out;
}

/** a rounded rectangle prism: flat sides, quarter-round corners of radius r, each corner `seg` long */
function roundRect(hw: number, hh: number, r: number, z0: number, z1: number, seg = 8): number[] {
  const pts: [number, number][] = [];
  for (const [cx, cy, a0] of [[hw - r, hh - r, 0], [-hw + r, hh - r, Math.PI / 2], [-hw + r, -hh + r, Math.PI], [hw - r, -hh + r, (3 * Math.PI) / 2]] as const) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((Math.PI / 2) * i) / seg;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  const n = pts.length;
  const at = (i: number, z: number): V => [pts[i % n][0], pts[i % n][1], z];
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= n;
  my /= n;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [at(i, z0), at(i + 1, z0), at(i, z1), at(i + 1, z1)];
    out.push(...a, ...b, ...d, ...a, ...d, ...c);
  }
  for (let i = 0; i < n; i++) {
    out.push(mx, my, z0, ...at(i + 1, z0), ...at(i, z0));
    out.push(mx, my, z1, ...at(i, z1), ...at(i + 1, z1));
  }
  return out;
}

/** the solid's triangles moved by `by` */
const moved = (t: number[], by: V): number[] => t.map((v, i) => v + by[i % 3]);

/** the signed volume, measured from `ref`, and the edges not shared by exactly two triangles facing opposite ways */
function measure(t: ArrayLike<number>, ref: V = [0, 0, 0]): { volume: number; open: number } {
  const key = (i: number): string => `${Math.round((t[i] - ref[0]) * 1e6)},${Math.round((t[i + 1] - ref[1]) * 1e6)},${Math.round((t[i + 2] - ref[2]) * 1e6)}`;
  const sides = new Map<string, number>();
  let volume = 0;
  for (let i = 0; i + 8 < t.length; i += 9) {
    const [a, b, c] = [key(i), key(i + 3), key(i + 6)];
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const k = p < q ? `${p}|${q}` : `${q}|${p}`;
      sides.set(k, (sides.get(k) ?? 0) + (p < q ? 1 : -1));
    }
    const u = [t[i] - ref[0], t[i + 1] - ref[1], t[i + 2] - ref[2]];
    const v = [t[i + 3] - ref[0], t[i + 4] - ref[1], t[i + 5] - ref[2]];
    const w = [t[i + 6] - ref[0], t[i + 7] - ref[1], t[i + 8] - ref[2]];
    volume += u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
  }
  let open = 0;
  for (const n of sides.values()) if (n !== 0) open++;
  return { volume: volume / 6, open };
}

/** the area of a regular n-gon of circumradius r */
const polygonArea = (r: number, n: number): number => 0.5 * n * r * r * Math.sin((2 * Math.PI) / n);
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

function expectSolid(what: string, r: { triangles: Float64Array } | null, volume: number, tol: number, ref: V = [0, 0, 0]): void {
  if (!r) return check(false, `${what}: no result`);
  const m = measure(r.triangles, ref);
  check(m.open === 0, `${what}: closed (${m.open} open edges)`);
  check(near(m.volume, volume, tol), `${what}: volume ${m.volume.toFixed(3)}, expected ${volume.toFixed(3)}`);
}

// several cutters in one go, and one at a time: the same solid
const plate = box([0, 0, 0], [100, 60, 10]);
const holes = [0, 1, 2, 3].map((i) => cylinder([15 + i * 25, 30, -5], 4, 20, 32));
const holeArea = polygonArea(4, 32) * 10;
expectSolid("plate, four holes in one subtract", subtractMeshes(plate, holes), 60000 - 4 * holeArea, 1e-6 * 60000);
let one: { triangles: Float64Array } | null = { triangles: Float64Array.from(plate) };
for (const h of holes) one = one && subtractMeshes(one.triangles, [h]);
expectSolid("plate, four holes one by one", one, 60000 - 4 * holeArea, 1e-6 * 60000);

// a cutter flush with the solid's top face (its own top at the face), and one flush with a side wall
expectSolid("cutter flush with the top and open above", subtractMeshes(box([0, 0, 0], [10, 10, 10]), [box([2, 2, 10], [8, 8, 20])]), 1000, 1e-9);
expectSolid("cutter through the top and bottom faces", subtractMeshes(box([0, 0, 0], [10, 10, 10]), [box([2, 2, -1], [8, 8, 11])]), 640, 1e-9);
expectSolid("cutter flush with a side wall", subtractMeshes(box([0, 0, 0], [10, 10, 10]), [box([0, 2, 2], [4, 8, 8])]), 856, 1e-9);
expectSolid("two cutters sharing a face plane", subtractMeshes(box([0, 0, 0], [10, 10, 10]), [box([0, 0, 0], [5, 10, 10]), box([5, 0, 0], [10, 5, 10])]), 250, 1e-9);

// a cylinder touching a side wall from inside, along a line
expectSolid("cylinder tangent to a wall", subtractMeshes(box([0, 0, 0], [10, 10, 10]), [cylinder([0, 5, -1], 5, 12, 48)]), 608.421, 0.01);

// parts 100 km from the origin (the millimetres of a 100 km part are 1e8)
const far: V = [1e8, -2e8, 3e7];
expectSolid("part 100 km away, cylinder cut", subtractMeshes(moved(box([0, 0, 0], [10, 10, 10]), far), [moved(cylinder([5, 5, -1], 2, 12, 32), far)]), 1000 - polygonArea(2, 32) * 10, 1e-3, far);

// an imported mesh flat only to about 1e-5: its corners wobble by that much, the same wobble at a shared corner
const wobble = (t: number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i < t.length; i += 3) {
    const [x, y, z] = [t[i], t[i + 1], t[i + 2]];
    const k = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const d = (k - Math.floor(k) - 0.5) * 1e-5;
    out.push(x + d, y - d, z + d / 2);
  }
  return out;
};
expectSolid("imported box flat to 1e-5, cut", subtractMeshes(wobble(box([0, 0, 0], [10, 10, 10])), [box([2, 2, -5], [8, 8, 5])]), 820, 0.01);

// a torus against a cylinder, both ways, and their union and intersection agree with the volumes
const ring = torus(10, 3);
const post = cylinder([0, 0, -10], 8, 20, 32);
const ringMinusPost = subtractMeshes(ring, [post]);
const postMinusRing = subtractMeshes(post, [ring]);
const both = intersectMeshes([ring, post]);
const either = unionMeshes([ring, post]);
if (ringMinusPost && postMinusRing && both && either) {
  const vr = measure(ring).volume;
  const vp = measure(post).volume;
  const vb = measure(both.triangles).volume;
  expectSolid("torus minus cylinder", ringMinusPost, vr - vb, 1e-3);
  expectSolid("cylinder minus torus", postMinusRing, vp - vb, 1e-3);
  expectSolid("torus union cylinder", either, vr + vp - vb, 1e-3);
} else check(false, "torus and cylinder: a boolean gave no result");

// a rounded pocket (quarter-round corners, flat sides) cut from a box, and a second through a flush bottom
const pocket = roundRect(25, 16.5, 4, -1, 11);
const pocketArea = measure(pocket).volume / 12;
expectSolid("rounded pocket cut from a box", subtractMeshes(box([-58, -37.5, 0], [58, 37.5, 10]), [pocket]), 116 * 75 * 10 - pocketArea * 10, 1);
expectSolid("rounded pocket through a flush bottom", subtractMeshes(box([-58, -37.5, 0], [58, 37.5, 10]), [roundRect(25, 16.5, 4, -1, 4)]), 116 * 75 * 10 - pocketArea * 4, 1);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
