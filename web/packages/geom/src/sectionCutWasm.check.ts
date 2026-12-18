// Checks geom.wasm (the Rust in ../rust, module 0: section.rs) against sectionCut.ts's TypeScript bodies (sectionViewTs,
// nearestHitTs): the same drawing to the bit, on seeded made-up meshes (cubes, random soups, degenerate triangles, and
// planes through vertices and edges exactly), with the frames a section line makes and horizontal frames, hidden lines on
// and off. Then times both on a 100,000-triangle mesh. Run from web/:
//   npx tsx packages/geom/src/sectionCutWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { lineFrame, nearestHit, nearestHitTs, sectionView, sectionViewTs, type CutMesh, type SectionFrame, type SectionPlane } from "./sectionCut.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values are the same to the bit (NaN and -0 included), and objects have the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A closed box of triangles around a centre, with its 12 edges. */
function cube(cx: number, cy: number, cz: number, s: number, id: string, color: string): CutMesh {
  const v = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ].map(([x, y, z]) => [cx + (x! - 0.5) * s, cy + (y! - 0.5) * s, cz + (z! - 0.5) * s]);
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
  const tris: number[] = [];
  for (const f of faces) for (const i of f) tris.push(...v[i]!);
  const edgePairs = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const edges: number[] = [];
  for (const [a, b] of edgePairs) edges.push(...v[a!]!, ...v[b!]!);
  return { id, triangles: new Float32Array(tris), edges: new Float32Array(edges), color };
}

/** Random triangles in a box, some with their corners on a half-unit grid (so planes meet vertices and edges exactly), some degenerate. */
function soup(rnd: () => number, n: number, id: string, grid: boolean, span: number): CutMesh {
  const pt = (): number[] => {
    if (grid) return [Math.round((rnd() * 2 - 1) * span * 2) / 2, Math.round((rnd() * 2 - 1) * span * 2) / 2, Math.round((rnd() * 2 - 1) * span * 2) / 2];
    return [(rnd() * 2 - 1) * span, (rnd() * 2 - 1) * span, (rnd() * 2 - 1) * span];
  };
  const tris: number[] = [];
  const edges: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pt();
    const degenerate = rnd() < 0.08;
    const b = degenerate ? a.slice() : pt();
    const c = degenerate ? a.slice() : pt();
    tris.push(...a, ...b, ...c);
    if (rnd() < 0.5) edges.push(...a, ...b);
  }
  return { id, triangles: new Float32Array(tris), edges: new Float32Array(edges), color: `c${id}` };
}

/** A line section's frame for a plane standing on a line a→b, looking to the line's left or right. */
function frameFor(plane: SectionPlane): SectionFrame {
  const f = lineFrame(plane);
  if (!f) throw new Error("a frame of a line with length");
  return f;
}

/** A horizontal frame looking down on the plane z = h, over the box of the given size, with its origin at a grid point. */
function horizontal(h: number, look: number): SectionFrame {
  const right: [number, number, number] = look ? [1, 0, 0] : [-1, 0, 0];
  return { origin: [0, 0, h], right, up: [0, 1, 0], toward: [0, 0, -1], depth: Infinity, across: { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity } };
}

function compareDrawings(what: string, a: unknown, b: unknown): void {
  cases++;
  const ok = same(a, b);
  check(ok, what);
  if (ok && (a as { pieces: unknown[] }).pieces.length) nonEmpty++;
}

// ---- sectionView: the routed export against the TypeScript body, bit for bit
const rnd = prng(20261218);
const meshSets: { name: string; meshes: CutMesh[] }[] = [];
for (let k = 0; k < 40; k++) {
  const n = 1 + Math.floor(rnd() * 3);
  const meshes: CutMesh[] = [];
  for (let j = 0; j < n; j++) meshes.push(cube(Math.round(rnd() * 8 - 4), Math.round(rnd() * 8 - 4), Math.round(rnd() * 4) / 2, [1, 2, 3, 0.5][j % 4]!, `cube${k}-${j}`, `#${(k * 7 + j).toString(16).padStart(6, "0")}`));
  meshSets.push({ name: `cubes ${k}`, meshes });
}
for (let k = 0; k < 40; k++) {
  const meshes = [soup(rnd, 30 + k, `soup${k}`, k % 2 === 0, 4), soup(rnd, 15, `soupb${k}`, true, 3)];
  meshSets.push({ name: `soup ${k}`, meshes });
}
for (let k = 0; k < 20; k++) {
  // one object split over two meshes (same id), degenerate-heavy
  const m1 = soup(rnd, 20, "one", true, 2);
  const m2 = soup(rnd, 20, "one", true, 2);
  meshSets.push({ name: `split ${k}`, meshes: [m1, m2] });
}

const lines: { a: { x: number; y: number }; b: { x: number; y: number } }[] = [];
for (let k = 0; k < 40; k++) {
  // lines through the grid, so the plane passes through vertices and edges
  const g = () => Math.round((rnd() * 2 - 1) * 8) / 2;
  let a = { x: g(), y: g() };
  let b = { x: g(), y: g() };
  if (a.x === b.x && a.y === b.y) b = { x: a.x + 1, y: a.y };
  lines.push({ a, b });
}

for (const { name, meshes } of meshSets) {
  for (const [li, line] of lines.entries()) {
    const look = li % 2 === 0 ? "left" : "right";
    const depth = [Infinity, 0, 3, 10][li % 4]!;
    const plane: SectionPlane = { a: line.a, b: line.b, look, depth, ...(li % 5 === 0 ? { bottom: -2, top: 3 } : {}) };
    const frame = frameFor(plane);
    for (const hidden of [false, true]) {
      if (li % 3 !== 0 && hidden) continue;
      const want = sectionViewTs(meshes, frame, { hidden });
      const got = sectionView(meshes, frame, { hidden });
      compareDrawings(`sectionView ${name}, line ${li}, hidden ${hidden}`, got, want);
      // the module itself (strict: a module that fails is not hidden by its TypeScript)
      const direct = wasm.strict(1, [meshes.map((m) => [m.id, m.triangles, m.edges, m.color]), [...frame.origin, ...frame.right, ...frame.up, ...frame.toward, frame.depth, frame.across.x0, frame.across.y0, frame.across.x1, frame.across.y1], hidden]) as { pieces: unknown[]; box: unknown };
      compareDrawings(`sectionView module ${name}, line ${li}, hidden ${hidden}`, { pieces: direct.pieces, box: direct.box, frame }, want);
    }
  }
  for (let h = -2; h <= 2; h += 1) {
    for (const look of [0, 1]) {
      const frame = horizontal(h, look);
      compareDrawings(`horizontal sectionView ${name}, h ${h}, look ${look}`, sectionView(meshes, frame), sectionViewTs(meshes, frame));
    }
  }
}

// ---- nearestHit: rays from grid points in random directions, against the TypeScript
const rayRnd = prng(7);
for (const { name, meshes } of meshSets) {
  for (let r = 0; r < 12; r++) {
    const from: [number, number, number] = [Math.round((rayRnd() * 2 - 1) * 6) / 2, Math.round((rayRnd() * 2 - 1) * 6) / 2, Math.round((rayRnd() * 2 - 1) * 4) / 2];
    const len = Math.hypot(rayRnd() - 0.5, rayRnd() - 0.5, rayRnd() - 0.5) || 1;
    const dir: [number, number, number] = [(rayRnd() - 0.5) / len, (rayRnd() - 0.5) / len, (rayRnd() - 0.5) / len];
    const want = nearestHitTs(meshes, from, dir);
    const got = nearestHit(meshes, from, dir);
    cases++;
    check(Object.is(got, want), `nearestHit ${name}, ray ${r}: ${got} vs ${want}`);
  }
}

// ---- timings: a 100,000-triangle mesh (made-up cubes in a field), TypeScript against the module
const field: CutMesh[] = [];
const frng = prng(99);
for (let i = 0; i < 8334; i++) field.push(cube(Math.round(frng() * 60) - 30, Math.round(frng() * 60) - 30, Math.round(frng() * 6) / 2, 0.9, `f${i % 40}`, `#${(i % 256).toString(16).padStart(6, "0")}`));
const triangles = field.reduce((n, m) => n + m.triangles.length / 9, 0);
const planeField = frameFor({ a: { x: -40, y: 0.25 }, b: { x: 40, y: 0.25 }, look: "left", depth: Infinity });
let t0 = performance.now();
const tsDrawing = sectionViewTs(field, planeField);
const tsMs = performance.now() - t0;
t0 = performance.now();
const wasmDrawing = wasm.strict(1, [field.map((m) => [m.id, m.triangles, m.edges, m.color]), [...planeField.origin, ...planeField.right, ...planeField.up, ...planeField.toward, planeField.depth, planeField.across.x0, planeField.across.y0, planeField.across.x1, planeField.across.y1], false]) as { pieces: unknown[] };
const wasmMs = performance.now() - t0;
check(same(wasmDrawing.pieces, tsDrawing.pieces), "the 100,000-triangle drawing is the same");
t0 = performance.now();
nearestHitTs(field, [-40, 0.1, 0.1], [1, 0, 0]);
const tsHitMs = performance.now() - t0;
t0 = performance.now();
wasm.strict(2, [field.map((m) => [m.id, m.triangles, m.edges, m.color]), [-40, 0.1, 0.1], [1, 0, 0]]);
const wasmHitMs = performance.now() - t0;
console.log(`timing, ${triangles.toLocaleString("en")} triangles (made-up cubes), warm, one run each: sectionView TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms; nearestHit TypeScript ${tsHitMs.toFixed(2)} ms, module ${wasmHitMs.toFixed(2)} ms`);

console.log(`${cases} cases compared, ${nonEmpty} drawings non-empty`);
console.log(failures ? `${failures} failed` : "sectionCutWasm.check: all checks passed");
if (failures) process.exit(1);
