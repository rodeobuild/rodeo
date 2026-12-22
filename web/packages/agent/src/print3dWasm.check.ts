// Checks agent.wasm (the Rust in ../rust, module print3d: op 404 printCheck) against print3d.ts's printCheckTs: the same
// values to the bit, every field, on seeded made-up solids: nothing, one triangle, boxes, tubes, thin plates and fins,
// pins, spheres, a T, leaning faces, hollows, overlapping, touching and far-apart solids, open and degenerate meshes,
// soups of random triangles, pieces that close only in a group, large coordinates, every up and limit the caller can
// give, and inputs the module hands to the TypeScript (a coordinate that is not finite, numbers that are not whole
// triangles). Then times the TypeScript against the module on a typical and a large model. Run from web/:
//   npx tsx packages/agent/src/print3dWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { printCheck, printCheckTs, type PrintLimits, type PrintSolid, type Up } from "./print3d.ts";

let failures = 0;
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

// counts the calls the module answered (not NO_WASM), so the check shows the module ran and did not hand over
let answered = 0;
const realCall = wasm.call.bind(wasm);
(wasm as { call: typeof wasm.call }).call = (op: number, args: unknown[]) => {
  const out = realCall(op, args as never);
  if (op === 404 && out !== NO_WASM) answered++;
  return out;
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

type V = [number, number, number];
type Tris = number[];

const quad = (a: V, b: V, c: V, d: V): number[] => [...a, ...b, ...c, ...a, ...c, ...d];

/** a box, its faces outward */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Tris {
  return prism(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    z0,
    z1,
  );
}

/** a convex outline (counter-clockwise from above) drawn up from z0 to z1 */
function prism(p: [number, number][], z0: number, z1: number): Tris {
  const out: number[] = [];
  for (let i = 1; i + 1 < p.length; i++) {
    out.push(...p[0], z1, ...p[i], z1, ...p[i + 1], z1);
    out.push(...p[0], z0, ...p[i + 1], z0, ...p[i], z0);
  }
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    out.push(...quad([...a, z0], [...b, z0], [...b, z1], [...a, z1]));
  });
  return out;
}

const circle = (r: number, n: number): [number, number][] => Array.from({ length: n }, (_, i) => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)]);

/** a ring's outline drawn up from z0 to z1: a tube, closed */
function tube(outer: number, inner: number, z0: number, z1: number, n = 24): Tris {
  const [o, q] = [circle(outer, n), circle(inner, n)];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    out.push(...quad([...o[i], z0], [...o[j], z0], [...o[j], z1], [...o[i], z1]));
    out.push(...quad([...q[j], z0], [...q[i], z0], [...q[i], z1], [...q[j], z1]));
    out.push(...quad([...o[i], z1], [...o[j], z1], [...q[j], z1], [...q[i], z1]));
    out.push(...quad([...o[j], z0], [...o[i], z0], [...q[i], z0], [...q[j], z0]));
  }
  return out;
}

/** a UV sphere of `r`, its faces outward */
function sphere(r: number, rings: number, seg: number, c: V = [0, 0, 0]): Tris {
  const p = (i: number, j: number): V => {
    const th = (i * Math.PI) / rings;
    const ph = (j * 2 * Math.PI) / seg;
    return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * Math.cos(th)];
  };
  const out: number[] = [];
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < seg; j++) {
      const [a, b, cc, d] = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
      if (i > 0) out.push(...a, ...b, ...d);
      if (i < rings - 1) out.push(...b, ...cc, ...d);
    }
  return out;
}

/** an open-topped box: outside w × d × h, walls `side` thick but the one at x = 0, which is `thin`, and a floor `side` thick */
function tray(w: number, d: number, h: number, side: number, thin: number): Tris {
  const [a, b, c, e] = [thin, side, w - side, d - side];
  const out: number[] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number, z: number): number[] => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
  out.push(...rect(0, 0, w, d, 0), ...rect(a, b, c, e, side));
  const outer: V[] = [
    [0, 0, h],
    [w, 0, h],
    [w, d, h],
    [0, d, h],
  ];
  const inner: V[] = [
    [a, b, h],
    [c, b, h],
    [c, e, h],
    [a, e, h],
  ];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    out.push(...quad(outer[i], outer[j], inner[j], inner[i]));
    out.push(...quad([outer[i][0], outer[i][1], 0], [outer[j][0], outer[j][1], 0], outer[j], outer[i]));
    out.push(...quad([inner[i][0], inner[i][1], side], [inner[j][0], inner[j][1], side], inner[j], inner[i]));
  }
  return out;
}

const moved = (t: Tris, x: number, y: number, z: number): Tris => t.map((v, i) => v + [x, y, z][i % 3]);
/** every other triangle turned inside out */
const muddled = (t: Tris): Tris => {
  const out = [...t];
  for (let i = 0; i < t.length; i += 18) for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k], out[i + 3 + k]];
  return out;
};
/** the triangles from `from` (a multiple of 9) on, taking every `every`th one out */
const dropped = (t: Tris, every: number): Tris => t.filter((_, i) => Math.floor(i / 9) % every !== 0 || i % 9 !== 0);

/** a random soup of triangles in a box of `size` */
function soup(rand: () => number, n: number, size: number): Tris {
  const out: number[] = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out.push((rand() - 0.5) * size);
  return out;
}

const solid = (id: string, t: Tris, group?: string): PrintSolid => ({ id, triangles: Float32Array.from(t), ...(group !== undefined ? { group } : {}) });

const UPS: Up[] = ["x", "-x", "y", "-y", "z", "-z"];

// the comparison: the TypeScript's answer and the routed one (the module, when it is in use), every field
let cases = 0;
let routedCases = 0;
let differing = 0;
let bothThrew = 0;
function same(what: string, solids: PrintSolid[], limits: PrintLimits = {}): void {
  cases++;
  const before = answered;
  let ts: unknown;
  let mod: unknown;
  let tsErr: string | undefined;
  let modErr: string | undefined;
  try {
    ts = printCheckTs(solids, limits);
  } catch (err) {
    tsErr = String(err);
  }
  try {
    mod = printCheck(solids, limits);
  } catch (err) {
    modErr = String(err);
  }
  if (answered > before) routedCases++;
  if (tsErr !== undefined || modErr !== undefined) {
    if (tsErr === modErr) bothThrew++;
    else {
      differing++;
      console.log(`FAIL ${what}: TypeScript threw ${tsErr ?? "nothing"}, module ${modErr ?? "nothing"}`);
    }
    return;
  }
  const d = differ(ts, mod);
  if (d !== "") {
    differing++;
    console.log(`FAIL ${what}: ${d}`);
  }
}

// nothing, and a single triangle
same("no solids", []);
same("a single triangle", [solid("tri", [0, 0, 0, 10, 0, 0, 0, 10, 0])]);
same("a solid with fewer than nine numbers", [solid("short", [1, 2, 3, 4, 5, 6])]);
same("an empty solid next to a block", [solid("empty", []), solid("block", box(0, 0, 0, 40, 30, 20))]);

// a plain block, a tray with its thin wall, the same wound both ways, and its walls at 2 mm and 3 mm
same("a plain block", [solid("block", box(0, 0, 0, 40, 30, 20))]);
for (const [what, turn] of [
  ["", (t: Tris) => t],
  [", wound both ways", muddled],
] as const) {
  same(`a tray with a 1 mm side${what}`, [solid("tray", turn(tray(60, 40, 30, 3, 1)))]);
}
same("2 mm walls at 3 mm", [solid("tray", tray(60, 40, 30, 2, 2))], { wall: 3 });
same("2 mm walls at 2 mm", [solid("tray", tray(60, 40, 30, 2, 2))]);
same("two fins", [solid("fins", [...box(0, 0, 0, 100, 40, 10), ...box(5, 20, 9, 45, 21, 40), ...box(55, 20, 9, 95, 21, 40)])]);
same("a tray 250 km out", [solid("tray", moved(tray(60, 40, 30, 3, 1), 250_000, -90_000, 0))]);
same("a 1.2 mm pin", [solid("pin", prism(circle(0.6, 24), 0, 20))]);

// a T, its overhangs and turned over
{
  const t: V[] = [
    [-5, 0, 0],
    [5, 0, 0],
    [5, 0, 30],
    [20, 0, 30],
    [20, 0, 36],
    [-20, 0, 36],
    [-20, 0, 30],
    [-5, 0, 30],
  ];
  const cap = (y: number): Tris => {
    const v = t.map((p): V => [p[0], y, p[2]]);
    return [...quad(v[0], v[1], v[2], v[7]), ...quad(v[7], v[2], [5, y, 36], [-5, y, 36]), ...quad(v[2], v[3], v[4], [5, y, 36]), ...quad(v[6], v[7], [-5, y, 36], v[5])];
  };
  const sides = t.flatMap((a, i) => {
    const b = t[(i + 1) % t.length];
    return quad(a, b, [b[0], 25, b[2]], [a[0], 25, a[2]]);
  });
  const T = [...cap(0), ...cap(25), ...sides];
  for (const up of [undefined, ...UPS] as (Up | undefined)[]) same(`a T, up ${up ?? "default"}`, [solid("T", T)], up === undefined ? {} : { up });
  same("a T at 30°", [solid("T", T)], { overhang: 30 });
  same("a T at 89°", [solid("T", T)], { overhang: 89 });
}

// faces leaning out at several angles, on the bed and upright
for (const angle of [10, 30, 40, 44, 45, 46, 60, 75, 89]) {
  const out = 20 * Math.tan((angle * Math.PI) / 180);
  const lean: Tris = box(0, 0, 0, 20, 20, 20).map((v, i, all) => (i % 3 === 0 && all[i + 2] > 0 ? v + out : v));
  same(`a face leaning out ${angle}°`, [solid("lean", lean)]);
}

// overlapping, touching, far apart, and a pin in a hole
same("two blocks overlapping, one touching", [solid("a", box(0, 0, 0, 20, 20, 20)), solid("b", box(15, 15, 5, 40, 40, 15)), solid("c", box(20, 0, 0, 40, 10, 20))]);
same("two blocks touching", [solid("a", box(0, 0, 0, 20, 20, 20)), solid("b", box(20, 0, 0, 40, 20, 20))]);
same("blocks far apart", [solid("a", box(0, 0, 0, 20, 20, 20)), solid("b", box(400_000, 0, 0, 400_020, 20, 20))]);
{
  const tube10 = tube(20, 5, 0, 10);
  same("a pin that clears its hole", [solid("plate", tube10), solid("pin", prism(circle(4.8, 24), -5, 15))]);
  same("a pin that doesn't", [solid("plate", tube10), solid("pin", prism(circle(5.3, 24), -5, 15))]);
}
// a hollow: a box in a box, and a ball inside a hollow (not a clash)
same("a hollow", [solid("hollow", [...box(0, 0, 0, 30, 30, 30), ...box(1.5, 1.5, 1.5, 28.5, 28.5, 28.5)])]);
same("a ball inside a hollow", [solid("hollow", [...box(0, 0, 0, 30, 30, 30), ...box(5, 5, 5, 25, 25, 25)]), solid("ball", box(10, 10, 10, 20, 20, 20))]);
same("a bar crossing a bar", [solid("cross", [...box(0, 0, 0, 30, 10, 10), ...box(29, 0, 0, 60, 10, 10)])]);
same("an open box and a block", [solid("open", box(0, 0, 0, 10, 10, 1).slice(18)), solid("block", box(5, 5, 0, 30, 30, 20))]);
same("a dropped face", [solid("holed", dropped(box(0, 0, 0, 30, 30, 30), 5))]);
same("a dropped face, with a block", [solid("holed", dropped(box(0, 0, 0, 30, 30, 30), 7)), solid("block", box(10, 10, 10, 50, 50, 50))]);

// spheres and tubes, and many small solids
same("a sphere", [solid("ball", sphere(15, 12, 16))]);
same("two spheres overlapping", [solid("a", sphere(15, 10, 14)), solid("b", sphere(15, 10, 14, [20, 0, 0]))]);
same("a sphere in a sphere", [solid("out", sphere(30, 10, 14)), solid("in", sphere(10, 8, 12))]);
same("a tube", [solid("tube", tube(10, 8, 0, 20))]);
same(
  "200 small blocks",
  [solid("sheet", sphere(3, 4, 6)), ...Array.from({ length: 200 }, (_, i) => solid(`b${i}`, box(i * 9, 500, 0, i * 9 + 10, 520, 20)))],
);

// pieces of one solid: closed only together, or as they are (each open on its own)
{
  const block = box(0, 0, 0, 60, 40, 20);
  const pieceA = block.slice(0, 36 * 6);
  const pieceB = block.slice(36 * 6);
  same("pieces that close in their group", [solid("red", pieceA, "part"), solid("blue", pieceB, "part")]);
  same("pieces with no group", [solid("red", pieceA), solid("blue", pieceB)]);
  same("a lone open piece with a group", [solid("red", pieceA, "part")]);
  same("pieces with one far away", [solid("red", pieceA, "part"), solid("blue", pieceB, "part"), solid("far", moved(box(0, 0, 0, 9, 9, 9), 300, 0, 0), "other")]);
  same("pieces that don't close", [solid("red", pieceA, "part"), solid("hole", pieceA, "other")]);
}

// deep trees: 277 closed tetrahedra at scales 2^-149 to 2^127, which the midpoint split peels one at a time, so the tree is
// 201 levels deep, past the TypeScript's stack of 128 (its ray casts then lose the subtrees it cannot stack, and the module
// does the same), with coincident copies, and nested shells
{
  const tetra = (x: number, s: number, out: number[]): void => {
    const [A, B, C, D]: V[] = [[x, 0, 0], [x + s, 0, 0], [x, s, 0], [x, 0, s]];
    for (const f of [[A, B, C], [A, D, B], [A, C, D], [B, D, C]] as V[][]) for (const v of f) out.push(...v);
  };
  const deep: number[] = [];
  for (let k = -149; k <= 127; k++) {
    const x = Math.fround(Math.pow(2, k));
    tetra(x, Math.fround(x / 10), deep);
  }
  // mirrored to negative coordinates, the light halves are the ones pending: the stack's peak is 277 entries
  const mirrored: number[] = [];
  for (let k = -149; k <= 127; k++) {
    const x = -Math.fround(Math.pow(2, k));
    tetra(x, Math.fround(-x / 10), mirrored);
  }
  same("277 tetrahedra in a 276-level tree, the stack's peak 277", [solid("mirrored", mirrored)]);
  // the same scales strung along the first probe direction, so the rays cast along it pass through the far ones
  const line: number[] = [];
  const P: V = [0.267261, 0.534897, 0.801521];
  for (let k = -149; k <= 127; k++) {
    const r = Math.pow(2, k);
    const [x, y, z] = [r * P[0], r * P[1], r * P[2]].map(Math.fround) as V;
    const s = Math.fround(r / 10);
    const [A, B, C, D]: V[] = [[x, y, z], [x + s, y, z], [x, y + s, z], [x, y, z + s]];
    for (const f of [[A, B, C], [A, D, B], [A, C, D], [B, D, C]] as V[][]) for (const v of f) line.push(...v);
  }
  same("277 tetrahedra along a probe direction", [solid("line", line)]);
  same("277 tetrahedra in a 201-level tree", [solid("deep", deep)]);
  same("the same, with a block at the origin", [solid("deep", deep), solid("block", box(-1, -1, -1, 1, 1, 1))]);
  const copies: number[] = [];
  for (let k = 0; k < 40; k++) tetra(1, 0.5, copies);
  same("40 coincident tetrahedra", [solid("copies", copies)]);
  const nested: number[] = [];
  for (let k = 0; k < 40; k++) nested.push(...box(k, k, k, 100 - k, 100 - k, 100 - k));
  same("40 nested shells", [solid("nested", nested)]);
}

// random soups, with degenerate and collinear triangles
for (let seed = 1; seed <= 25; seed++) {
  const rand = prng(seed);
  const n = 1 + Math.floor(rand() * 60);
  same(`a soup of ${n} random triangles (${seed})`, [solid("soup", soup(rand, n, 40))]);
}
for (let seed = 1; seed <= 12; seed++) {
  const rand = prng(1000 + seed);
  const solids = Array.from({ length: 2 + Math.floor(rand() * 4) }, (_, i) => {
    const c: V = [rand() * 30, rand() * 30, rand() * 30];
    const s = 2 + rand() * 20;
    return solid(`s${i}`, box(c[0], c[1], c[2], c[0] + s, c[1] + s, c[2] + s * (0.2 + rand())));
  });
  same(`boxes scattered (${seed})`, solids);
}
same("degenerate triangles", [solid("zero", new Array(45).fill(0))]);
same("collinear triangles", [solid("line", [0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 3, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
same("a solid with a NaN corner", [solid("nan", [...box(0, 0, 0, 10, 10, 10).slice(0, 9 * 11), NaN, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
same("a solid with a non-whole triangle", [solid("odd", [...box(0, 0, 0, 10, 10, 10), 1, 2])]);
same("up code not one of six", [solid("block", box(0, 0, 0, 40, 30, 20))], { up: "q" as Up });
same("overhang limit 0", [solid("T", box(0, 0, 0, 40, 30, 20))], { overhang: 0 });
same("wall of 0 (the default)", [solid("tray", tray(60, 40, 30, 3, 1))], { wall: 0 });

// the time: the TypeScript against the module, on a model like the worker is given
function timed(fn: () => unknown, reps: number): number {
  const times: number[] = [];
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((p, q) => p - q);
  return times[Math.floor(reps / 2)];
}
const rand = prng(7);
const big: PrintSolid[] = [solid("sheet", sphere(200, 200, 400)), ...Array.from({ length: 200 }, (_, i) => solid(`b${i}`, box(i * 9, 500, 0, i * 9 + 10, 520, 20)))];
const bigTris = big.reduce((n, s) => n + s.triangles.length / 9, 0);
const tsMs = timed(() => printCheckTs(big), 3);
const modMs = timed(() => printCheck(big), 3);
const same2 = differ(printCheckTs(big), printCheck(big)) === "";
check(same2, "the large model answers the same");
console.log(`time: ${bigTris.toLocaleString("en")} triangles, 201 solids: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms (median of 3)`);
void rand;

console.log(`${cases - differing - bothThrew} of ${cases} cases the same (${routedCases} answered by the module, ${bothThrew} threw the same in both, ${differing} differ)`);
check(routedCases > 0, "the module answered some cases");
check(differing === 0, "no case differs");
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("print3d's module answers to the bit");
