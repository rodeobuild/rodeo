// Checks agent.wasm (the Rust in ../rust, module check3d: op 401 closureOf) against check3d.ts's closureOfTs: the same
// values to the bit, on seeded made-up meshes: empty, a single triangle, closed boxes and spheres, open boxes and
// patches, T junctions, three faces on one edge, degenerate and collinear triangles, repeated corners, soups of random
// triangles, tiny and huge coordinates, every weld the caller gives, and non-finite coordinates (which the module hands
// to the TypeScript). Then times the TypeScript against the module on a 100,000 triangle sphere. Run from web/:
//   npx tsx packages/agent/src/check3dWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { closureOfTs, type Closure } from "./check3d.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let tsThrew = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// the differ must tell two different answers apart, or every comparison below passes for nothing
check(differ({ a: [1, 2] }, { a: [1, 2] }) === "", "differ: equal answers read equal");
check(differ({ a: [1, 2] }, { a: [1, 3] }) !== "", "differ: a changed number is seen");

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

type Tris = number[];
const HANDED: symbol = Symbol("handed");

/** The module's answer on `tris` (and weld), or HANDED where it hands the input to the TypeScript. */
function strictOr(tris: ArrayLike<number>, weld?: number): Closure | typeof HANDED {
  try {
    return wasm.strict(401, weld === undefined ? [tris] : [tris, weld]) as Closure;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws (the case is then left out). */
function tsOr(tris: ArrayLike<number>, weld?: number): Closure | undefined {
  try {
    return closureOfTs(tris, weld);
  } catch {
    return undefined;
  }
}

function compare(name: string, tris: ArrayLike<number>, weld?: number): void {
  cases++;
  const ts = tsOr(tris, weld);
  const wa = strictOr(tris, weld);
  if (wa === HANDED) {
    handed++;
    return;
  }
  if (ts === undefined) {
    tsThrew++;
    check(false, `${name}: the module answered where the TypeScript throws`);
    return;
  }
  const d = differ(ts, wa);
  check(d === "", `${name}: ${d}`);
  if (ts.edges > 0 || ts.holes.length > 0) nonEmpty++;
}

/** A closed box of 12 triangles from a corner `o` and sides `s`; `drop` leaves out one of its six faces (0 to 5). */
function box(o: [number, number, number], s: [number, number, number], drop = -1): Tris {
  const [x0, y0, z0] = o;
  const [x1, y1, z1] = [o[0] + s[0], o[1] + s[1], o[2] + s[2]];
  const faces: number[][] = [
    [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y0, z0, x1, y1, z0, x0, y1, z0],
    [x0, y0, z1, x1, y1, z1, x1, y0, z1, x0, y0, z1, x0, y1, z1, x1, y1, z1],
    [x0, y0, z0, x1, y0, z1, x1, y0, z0, x0, y0, z0, x0, y0, z1, x1, y0, z1],
    [x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z0, x1, y1, z1, x0, y1, z1],
    [x0, y0, z0, x0, y1, z0, x0, y1, z1, x0, y0, z0, x0, y1, z1, x0, y0, z1],
    [x1, y0, z0, x1, y1, z1, x1, y1, z0, x1, y0, z0, x1, y0, z1, x1, y1, z1],
  ];
  const out: Tris = [];
  faces.forEach((f, i) => {
    if (i !== drop) out.push(...f);
  });
  return out;
}

/** A closed sphere of lat by lon quads, two triangles each, about radius r around c. */
function sphere(lat: number, lon: number, r: number, c: [number, number, number]): Tris {
  const pt = (i: number, j: number): [number, number, number] => {
    const th = (i / lat) * Math.PI;
    const ph = (j / lon) * Math.PI * 2;
    return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * Math.cos(th)];
  };
  const out: Tris = [];
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = pt(i, j);
      const b = pt(i + 1, j);
      const d = pt(i, j + 1);
      const e = pt(i + 1, j + 1);
      out.push(...a, ...b, ...e, ...a, ...e, ...d);
    }
  }
  return out;
}

/** A flat grid of `n` by `n` squares at height z: open at its rim. */
function patch(n: number, step: number, z: number): Tris {
  const out: Tris = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x = i * step;
      const y = j * step;
      out.push(x, y, z, x + step, y, z, x + step, y + step, z, x, y, z, x + step, y + step, z, x, y + step, z);
    }
  }
  return out;
}

const rand = prng(20261219);
const rnd = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const origin = (): [number, number, number] => [rnd(-500, 500), rnd(-500, 500), rnd(-500, 500)];
const size = (): [number, number, number] => [rnd(1, 900), rnd(1, 900), rnd(1, 900)];
const asF32 = (t: Tris): Float32Array => Float32Array.from(t);

// the empty and the smallest
compare("empty", []);
compare("empty typed", new Float32Array(0));
compare("single triangle", [0, 0, 0, 1, 0, 0, 0, 1, 0]);
compare("a triangle, shorter than a corner", [0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]);
compare("a partial triangle (an odd number of coordinates)", [0, 0, 0, 1, 0, 0, 0, 1, 0, 5]);
compare("repeated corners", [0, 0, 0, 0, 0, 0, 1, 1, 1]);
compare("collinear", [0, 0, 0, 1, 1, 1, 2, 2, 2]);
compare("collinear and repeated", [0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 5, 5, 5, 1, 2, 3]);

// closed solids, at ordinary sizes and at the extremes
for (let k = 0; k < 40; k++) {
  const b = box(origin(), size());
  compare(`box ${k}`, b);
  compare(`box ${k} typed`, asF32(b));
  compare(`box ${k} weld 0.5`, b, 0.5);
  compare(`box ${k} weld 0.01`, b, 0.01);
}
for (let k = 0; k < 6; k++) {
  const b = box([rnd(-1e6, 1e6), rnd(-1e6, 1e6), rnd(-1e6, 1e6)], [rnd(1e5, 1e6), rnd(1e5, 1e6), rnd(1e5, 1e6)]);
  compare(`huge box ${k}`, asF32(b));
  const t = box([rnd(-1e-3, 1e-3), 0, 0], [rnd(1e-4, 1e-2), rnd(1e-4, 1e-2), rnd(1e-4, 1e-2)]);
  compare(`tiny box ${k}`, t);
}
for (let k = 0; k < 6; k++) {
  const s = sphere(6 + k * 3, 8 + k * 4, rnd(10, 800), origin());
  compare(`sphere ${k}`, asF32(s));
  compare(`sphere ${k} weld 2`, s, 2);
}

// open solids: a box with one face left out (rims round the gap), several gaps
for (let k = 0; k < 30; k++) {
  const b = box(origin(), size(), k % 6);
  compare(`open box ${k}`, asF32(b));
  compare(`open box ${k} loose`, b, rnd(0.2, 5));
}
for (let k = 0; k < 8; k++) {
  const p = patch(2 + k, rnd(5, 80), rnd(-50, 50));
  compare(`patch ${k}`, p);
  compare(`patch ${k} typed`, asF32(p));
}

// T junctions: a square's edge split by a corner lying on it, so the faces meet a longer edge part way along
for (let k = 0; k < 20; k++) {
  const s = rnd(10, 500);
  const o = origin();
  const mid = [o[0] + s / 2, o[1], o[2]];
  const big = [o[0], o[1], o[2], o[0] + s, o[1], o[2], o[0] + s, o[1] + s, o[2], o[0], o[1] + s, o[2]];
  const tris = [...big.slice(0, 3), ...big.slice(3, 6), ...big.slice(6, 9), ...big.slice(0, 3), ...big.slice(6, 9), ...big.slice(9, 12)];
  // the bottom edge split at its middle, by a face on the far side
  const split = [...mid, o[0] + s, o[1], o[2], o[0] + s, o[1] + s, o[2], ...mid, o[0] + s, o[1] + s, o[2], o[0], o[1] + s, o[2]];
  compare(`T junction ${k}`, [...tris, ...split]);
  compare(`T junction ${k} typed`, asF32([...tris, ...split]));
}

// three or more faces on one edge (overlaps), and random soups of triangles
for (let k = 0; k < 10; k++) {
  const b = box(origin(), size());
  const extra = [...b.slice(0, 9)];
  compare(`overlap ${k}`, [...b, ...extra, ...extra]);
}
for (let k = 0; k < 40; k++) {
  const n = 1 + Math.floor(rnd(0, 60));
  const soup: Tris = [];
  for (let i = 0; i < n * 9; i++) soup.push(Math.round(rnd(-4, 4)) * (k % 3 === 0 ? 1 : 25));
  compare(`soup ${k}`, soup);
  compare(`soup ${k} weld 1`, soup, 1);
}

// degenerate and collinear triangles mixed into a closed box
for (let k = 0; k < 10; k++) {
  const b = box(origin(), size());
  const o = [rnd(-100, 100), rnd(-100, 100), rnd(-100, 100)];
  const line = [o[0], o[1], o[2], o[0] + 1, o[1], o[2], o[0] + 2, o[1], o[2]];
  compare(`degenerate ${k}`, [...b, ...line]);
}

// weld values the caller may give, including those the module hands back
const b0 = box([0, 0, 0], [100, 200, 300]);
for (const w of [0, -1, 0.5, 1e-9, 1e6, NaN, Infinity]) compare(`weld ${w}`, b0, w);

// non-finite coordinates: the module hands these to the TypeScript (counted, not compared)
compare("NaN corner", [0, 0, 0, 1, 0, 0, NaN, 1, 0]);
compare("infinite corner", [0, 0, 0, Infinity, 0, 0, 0, 1, 0]);

check(cases > 0 && nonEmpty > 0, "some cases have a non-empty closure");
console.log(`closureOf: ${cases} cases, ${nonEmpty} non-empty (${handed} handed to the TypeScript, ${tsThrew} where the TypeScript throws)`);

// timing: a 100,000 triangle sphere, best of three, each side warm
const big = asF32(sphere(224, 224, 500, [0, 0, 0]));
const triangles = big.length / 9;
const best = (f: () => unknown): number => {
  f();
  let m = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
};
const tsMs = best(() => closureOfTs(big));
const wasmMs = best(() => wasm.strict(401, [big]));
const same = differ(closureOfTs(big), wasm.strict(401, [big])) === "";
check(same, "the 100,000 triangle sphere reads the same both ways");
console.log(`closureOf on a ${triangles.toLocaleString("en")} triangle sphere: TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
process.exit(failures ? 1 : 0);
