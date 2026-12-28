// Checks the booleans' WebAssembly (../csg.wasm, the Rust in ../rust/csg) against csg.ts. Run from web/:
//   npx tsx packages/vwx/src/csgWasm.check.ts
// - csg.wasm is built from the Rust as it is now (../rust/csg/built.json, written by build.mjs);
// - every operation (subtract, intersect, union, trim, clean, outward, crease edges), on tilted boxes, cylinders,
//   spheres, an open wavy sheet and triangles wound the wrong way, gives the TypeScript's numbers to the bit;
// - solids that touch, share a face or are hollow, and slivers, are turned outward and cut right: the volume and the
//   closed sides expected;
// - with it in use there is no limit: a million triangles are cut, and timed.
// V8's Math.hypot is the Rust's; JavaScriptCore's rounds differently, so under Safari's engine the TypeScript's last
// bits differ from both.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { cleanMesh, creaseEdges, csgLimit, csgWasmInUse, intersectMeshes, MAX_CSG_TRIANGLES, outward, subtractMeshes, trimmedMesh, unionMeshes, useCsgWasm } from "./csg.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// built from the sources as they are: the same hash as build.mjs's
const crate = new URL("../rust/csg/", import.meta.url);
const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const files = ["Cargo.toml", "Cargo.lock", ...readdirSync(new URL("src/", crate)).filter((f) => f.endsWith(".rs")).sort().map((f) => `src/${f}`)];
const h = createHash("sha256");
for (const f of files) h.update(`${f}\n`).update(readFileSync(new URL(f, crate), "utf8").replace(/\r\n/g, "\n")).update("\n");
const built = JSON.parse(readFileSync(new URL("built.json", crate), "utf8")) as { rustc: string; sources: string; wasm: string };
const wasmBytes = readFileSync(new URL("../csg.wasm", import.meta.url));
check(h.digest("hex") === built.sources, "csg.wasm was built from the Rust as it is (else: node packages/vwx/rust/csg/build.mjs)");
check(sha256(wasmBytes) === built.wasm, `csg.wasm is the file build.mjs made (${wasmBytes.length.toLocaleString("en")} bytes, ${built.rustc})`);

let seed = 12345;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
type V = [number, number, number];
/** points turned by angles a, b about x then z, and moved by `at` */
const place = (pts: V[], a: number, b: number, at: V): V[] =>
  pts.map(([x, y, z]) => {
    const [y1, z1] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    const [x2, y2] = [x * Math.cos(b) - y1 * Math.sin(b), x * Math.sin(b) + y1 * Math.cos(b)];
    return [x2 + at[0], y2 + at[1], z1 + at[2]];
  });
/** faces fanned to triangles, a share of them (`wrong`) wound the other way */
const tris = (faces: V[][], wrong = 0): number[] => {
  const out: number[] = [];
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) for (const p of rand() < wrong ? [f[0], f[i + 1], f[i]] : [f[0], f[i], f[i + 1]]) out.push(...p);
  }
  return out;
};
function box(size: V, a: number, b: number, at: V, wrong = 0): number[] {
  const [x, y, z] = size.map((v) => v / 2);
  const c = place([[-x, -y, -z], [x, -y, -z], [x, y, -z], [-x, y, -z], [-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]], a, b, at);
  return tris([[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]].map((q) => q.map((i) => c[i])), wrong);
}
function cylinder(r: number, h: number, n: number, a: number, b: number, at: V, wrong = 0): number[] {
  const ring = (z: number): V[] => Array.from({ length: n }, (_, i): V => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z]);
  const lo = place(ring(-h / 2), a, b, at);
  const hi = place(ring(h / 2), a, b, at);
  const faces: V[][] = [[...lo].reverse(), hi];
  for (let i = 0; i < n; i++) faces.push([lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]]);
  return tris(faces, wrong);
}
function sphere(r: number, n: number, at: V, wrong = 0): number[] {
  const p = (i: number, j: number): V => {
    const [th, ph] = [(Math.PI * i) / n, (Math.PI * j) / n];
    return [at[0] + r * Math.sin(th) * Math.cos(ph), at[1] + r * Math.sin(th) * Math.sin(ph), at[2] + r * Math.cos(th)];
  };
  const faces: V[][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 2 * n; j++) {
      if (i === 0) faces.push([p(0, 0), p(1, j), p(1, j + 1)]);
      else if (i === n - 1) faces.push([p(i, j), p(n, 0), p(i, j + 1)]);
      else faces.push([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)]);
    }
  }
  return tris(faces, wrong);
}
/** an open surface: a wavy sheet of n × n quads */
function sheet(size: number, n: number, z: number): number[] {
  const p = (i: number, j: number): V => [(i / n - 0.5) * size, (j / n - 0.5) * size, z + 30 * Math.sin(i / 2) * Math.cos(j / 3)];
  const faces: V[][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) faces.push([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)]);
  return tris(faces);
}
/** a box from lo to hi with each face a grid of n × n quads, facing out */
function gridBox(lo: V, hi: V, n: number): Float64Array {
  const out: number[] = [];
  const at = (axis: number, side: number, u: number, v: number): number[] => {
    const p = [0, 0, 0];
    const [a, b] = [(axis + 1) % 3, (axis + 2) % 3];
    p[axis] = side ? hi[axis] : lo[axis];
    p[a] = lo[a] + ((hi[a] - lo[a]) * u) / n;
    p[b] = lo[b] + ((hi[b] - lo[b]) * v) / n;
    return p;
  };
  for (let axis = 0; axis < 3; axis++) {
    for (let side = 0; side < 2; side++) {
      for (let u = 0; u < n; u++) {
        for (let v = 0; v < n; v++) {
          const [p, q, r, s] = [at(axis, side, u, v), at(axis, side, u + 1, v), at(axis, side, u + 1, v + 1), at(axis, side, u, v + 1)];
          for (const c of side ? [p, q, r, p, r, s] : [p, r, q, p, s, r]) out.push(...c);
        }
      }
    }
  }
  return Float64Array.from(out);
}

type Result = { triangles: ArrayLike<number>; edges: ArrayLike<number> } | null;
const cases: [string, () => Result][] = [];
for (let round = 0; round < 12; round++) {
  const tilt = (): number => rand() * Math.PI;
  const big = box([800 + rand() * 400, 600, 300 + rand() * 200], tilt(), tilt(), [rand() * 50, rand() * 50, rand() * 50], round % 3 === 0 ? 0.3 : 0);
  const cyl = cylinder(100 + rand() * 60, 1200, 8 + Math.floor(rand() * 40), tilt(), tilt(), [rand() * 200 - 100, rand() * 200 - 100, 0], round % 4 === 1 ? 0.2 : 0);
  const cyl2 = cylinder(60, 1000, 24, tilt(), tilt(), [rand() * 300 - 150, 0, rand() * 100]);
  const ball = sphere(300 + rand() * 200, 6 + Math.floor(rand() * 10), [rand() * 100, rand() * 100, rand() * 100], round % 5 === 2 ? 0.25 : 0);
  const small = box([200, 200, 200], tilt(), tilt(), [300, 100, 100]);
  const s = sheet(1600, 10 + Math.floor(rand() * 20), rand() * 100 - 50);
  const r = `round ${round}:`;
  cases.push(
    [`${r} box less cylinder`, () => subtractMeshes(big, [cyl])],
    [`${r} box less two cylinders and a box`, () => subtractMeshes(big, [cyl, cyl2, small])],
    [`${r} sphere less box`, () => subtractMeshes(ball, [small])],
    [`${r} box and cylinder`, () => unionMeshes([big, cyl])],
    [`${r} box, sphere and box`, () => unionMeshes([big, ball, small])],
    [`${r} sphere within box`, () => intersectMeshes([ball, big])],
    [`${r} within all three`, () => intersectMeshes([big, ball, cyl])],
    [`${r} sheet outside box`, () => trimmedMesh(s, big, false)],
    [`${r} sheet inside sphere`, () => trimmedMesh(s, ball, true)],
    [`${r} box less cylinder, cleaned`, () => ({ triangles: cleanMesh(subtractMeshes(big, [cyl])!.triangles, 5), edges: [] })],
    [`${r} box turned outward`, () => ({ triangles: outward(big, 0.01), edges: creaseEdges(big, 0.01, (35 * Math.PI) / 180) })],
    [`${r} over a limit given`, () => subtractMeshes(big, [cyl], 10)],
  );
}
cases.push(["nothing", () => subtractMeshes([], [])]);

// solids whose windings need care, each with the volume it should have
/** a cube of side `s` from (x, y, z), or wound inside out */
const cube = (x: number, y: number, z: number, s: number, inward = false): number[] => {
  const t = box([s, s, s], 0, 0, [x + s / 2, y + s / 2, z + s / 2]);
  if (inward) for (let i = 0; i < t.length; i += 9) for (let k = 0; k < 3; k++) [t[i + 3 + k], t[i + 6 + k]] = [t[i + 6 + k], t[i + 3 + k]];
  return t;
};
const volume = (t: ArrayLike<number>): number => {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) v += t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6]);
  return v / 6;
};
/** how many sides don't run as often one way as the other */
const openSides = (t: ArrayLike<number>): number => {
  const net = new Map<string, number>();
  const at = (i: number): string => `${t[i].toFixed(5)},${t[i + 1].toFixed(5)},${t[i + 2].toFixed(5)}`;
  for (let i = 0; i < t.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const [a, b] = [at(i + 3 * k), at(i + 3 * ((k + 1) % 3))];
      if (a === b) continue;
      const [key, way] = a < b ? [`${a} ${b}`, 1] : [`${b} ${a}`, -1];
      net.set(key, (net.get(key) ?? 0) + way);
    }
  }
  return [...net.values()].filter((n) => n !== 0).length;
};
// a cube with one corner cut by a sliver: two of its points weld into one
const slivered = (inward: boolean): number[] => {
  const [a, b, c, d, e, f, g, h2]: V[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];
  const m: V = [5, 0, 1e-9];
  const m2: V = [5, 0, 0];
  const faces: V[][] = [[a, d, c], [a, c, m2], [m2, c, b], [a, m2, m], [m2, b, m], [a, m, e], [m, b, f], [m, f, e], [e, f, g], [e, g, h2], [b, c, g], [b, g, f], [c, d, h2], [c, h2, g], [d, a, e], [d, e, h2]];
  return faces.flatMap(([p, q, r]) => (inward ? [...p, ...r, ...q] : [...p, ...q, ...r]));
};
const solids: [string, number, () => Result][] = [
  ["a cube inside out", 1000, () => ({ triangles: outward(cube(0, 0, 0, 10, true), 1e-6), edges: [] })],
  ["cubes that share a side", 2000, () => ({ triangles: outward([...cube(0, 0, 0, 10), ...cube(10, 10, 0, 10)], 1e-6), edges: [] })],
  ["cubes that share a side, one inside out", 2000, () => ({ triangles: outward([...cube(0, 0, 0, 10), ...cube(10, 10, 0, 10, true)], 1e-6), edges: [] })],
  ["cubes that share a face, inside out", 2000, () => ({ triangles: outward([...cube(0, 0, 0, 10, true), ...cube(10, 0, 0, 10, true)], 1e-6), edges: [] })],
  ["a cube beside one inside out", 1064, () => ({ triangles: outward([...cube(0, 0, 0, 10), ...cube(20, 3, 3, 4, true)], 1e-6), edges: [] })],
  ["a hollow cube", 936, () => ({ triangles: outward([...cube(0, 0, 0, 10), ...cube(3, 3, 3, 4, true)], 1e-6), edges: [] })],
  ["a hollow cube inside out", 936, () => ({ triangles: outward([...cube(0, 0, 0, 10, true), ...cube(3, 3, 3, 4)], 1e-6), edges: [] })],
  ["a hollow cube with one in the hollow", 944, () => ({ triangles: outward([...cube(4, 4, 4, 2), ...cube(3, 3, 3, 4, true), ...cube(0, 0, 0, 10)], 1e-6), edges: [] })],
  ["a cube with slivers", 1000, () => ({ triangles: outward(slivered(false), 1e-6), edges: [] })],
  ["a cube with slivers, inside out", 1000, () => ({ triangles: outward(slivered(true), 1e-6), edges: [] })],
  ["a hollow cube less one at its corner", 928, () => subtractMeshes(subtractMeshes(cube(0, 0, 0, 10), [cube(3, 3, 3, 4)])!.triangles, [cube(8, 8, 8, 4)])],
  ["a hollow cube cut into its hollow", 819, () => subtractMeshes(subtractMeshes(cube(0, 0, 0, 10), [cube(3, 3, 3, 4)])!.triangles, [cube(5, 5, 5, 10)])],
  ["cubes that share a side, cut across it", 1750, () => subtractMeshes([...cube(0, 0, 0, 10), ...cube(10, 10, 0, 10)], [cube(5, 5, 5, 10)])],
  ["a hollow cube and one across its wall", 936 + 64 - 32, () => unionMeshes([subtractMeshes(cube(0, 0, 0, 10), [cube(3, 3, 3, 4)])!.triangles, cube(8, 3, 3, 4)])],
];
for (const [name, , run] of solids) cases.push([name, run]);

/** whether two results have the same numbers, -0 apart from 0 */
const sameBits = (a: Result, b: Result): boolean => {
  if (!a || !b) return a === b;
  const same = (x: ArrayLike<number>, y: ArrayLike<number>): boolean => x.length === y.length && Array.from(x).every((v, i) => Object.is(v, y[i]));
  return same(a.triangles, b.triangles) && same(a.edges, b.edges);
};

const wall = gridBox([0, 0, 0], [4000, 200, 2500], 60);
const window = gridBox([1500, -50, 900], [2500, 250, 2100], 1);
const time = (): [Result, number] => {
  const t0 = performance.now();
  const r = subtractMeshes(wall, [window]);
  return [r, performance.now() - t0];
};

check(!csgWasmInUse() && csgLimit() === MAX_CSG_TRIANGLES, `before it is given, the TypeScript does the work, up to ${MAX_CSG_TRIANGLES.toLocaleString("en")} triangles`);
const inTs = cases.map(([, run]) => run());
const [tsWall, tsMs] = time();
for (const [name, want, run] of solids) {
  const r = run()?.triangles ?? [];
  check(Math.abs(volume(r) - want) < 1e-6 && openSides(r) === 0, `${name}: ${volume(r).toFixed(3)} (${want}), ${openSides(r)} open sides`);
}
await useCsgWasm(wasmBytes);
check(csgWasmInUse() && csgLimit() === Infinity, "given it, the booleans run on the WebAssembly, with no limit");
time(); // V8 runs a module's first call unoptimised
const [wasmWall, wasmMs] = time();
const differ = cases.filter(([, run], i) => !sameBits(inTs[i], run()));
check(!differ.length, `${cases.length - differ.length} of ${cases.length} operations give the TypeScript's numbers to the bit${differ.length ? `; not ${differ.map(([name]) => name).join(", ")}` : ""}`);
check(sameBits(tsWall, wasmWall), `a wall of ${(wall.length / 9).toLocaleString("en")} triangles less a window: ${tsMs.toFixed(0)} ms in the TypeScript, ${wasmMs.toFixed(0)} ms in the WebAssembly, the same numbers`);

const million = gridBox([0, 0, 0], [4000, 200, 2500], 290);
const t0 = performance.now();
const cut = subtractMeshes(million, [window]);
const ms = performance.now() - t0;
check(cut?.triangles.length === 972_072 * 9 && cut.edges.length === 5192 * 6, `a wall of ${(million.length / 9).toLocaleString("en")} triangles less a window, past the TypeScript's limit: ${((cut?.triangles.length ?? 0) / 9).toLocaleString("en")} triangles in ${ms.toFixed(0)} ms`);

await useCsgWasm(null);
check(!csgWasmInUse() && subtractMeshes(million, [window]) === null, "given null, the TypeScript is back, and turns a million triangles down");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
