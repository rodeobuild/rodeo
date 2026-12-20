// Checks building.wasm's ops 2801 (the whole wall) and 2802 (the cuts across the ends, rust/src/curved_wall.rs, module 28) against
// curvedWallShapes.ts's TypeScript bodies (curvedWallGeometryTs, curvedCutsTs): the same solids by layer (every face, to the bit)
// and the same plan (in order, to the bit), and the same cuts, on seeded made-up walls: arcs from a few degrees to nearly a full
// turn, one to four layers with offsets, openings (doors with a zero sill, windows with a sill, some at the ends), cut lines at
// both ends (some that miss the wall), both sides, marks and blanks, piece lengths from fine to coarse. Degenerate numbers (NaN,
// a zero piece length) must be handed to the TypeScript, not answered. Then times the TypeScript against the module on a typical
// wall (a 90 degree arc, three layers, two openings) and on a long wall. Run from web/:
//   npx tsx packages/building/src/curvedWallWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  curvedCutsOfWasm,
  curvedCutsTs,
  curvedWallGeometry,
  curvedWallGeometryTs,
  curvedWallGeometryWasm,
  type CurvedArc,
  type CurvedCut,
  type CurvedLayer,
  type CurvedOpening,
  type CurvedWallInput,
} from "./curvedWallShapes.ts";

let failures = 0;
let cases = 0;
let handed = 0;
let cutCases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const FILLS = ["#e3d6c8", "#d9e2ec", "#f2efe9", "#cfd8c4"];

/** A made-up line through a point near the arc, with a unit direction, or null for none. */
function randomCut(r: () => number, arc: CurvedArc, len: number): CurvedCut | null {
  if (r() < 0.45) return null;
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const s = f(-0.3, 1.3) * len;
  const a = arc.a0 + (arc.sweep * s) / len;
  const rad = arc.r + f(-600, 600);
  const p = { x: arc.c.x + rad * Math.cos(a) + f(-150, 150), y: arc.c.y + rad * Math.sin(a) + f(-150, 150) };
  const th = f(0, 2 * Math.PI);
  return { p, d: { x: Math.cos(th), y: Math.sin(th) } };
}

/** A made-up curved wall, mostly valid, with its cuts worked out by the TypeScript. */
function randomWall(r: () => number): CurvedWallInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const c = { x: f(-5000, 5000), y: f(-5000, 5000) };
  const radius = f(800, 9000);
  const a0 = f(-Math.PI, Math.PI);
  const sweep = (r() < 0.5 ? 1 : -1) * f(0.05, 5.8);
  const len = Math.abs(sweep) * radius;
  const arc: CurvedArc = { c, r: radius, a0, sweep };
  const side = r() < 0.5 ? 1 : -1;
  const layerCount = i(1, 4);
  const layers: CurvedLayer[] = [];
  for (let k = 0; k < layerCount; k++) {
    layers.push({
      thickness: Math.round(f(20, 300) / 5) * 5,
      topOffset: r() < 0.3 ? Math.round(f(0, 40)) : 0,
      bottomOffset: r() < 0.3 ? Math.round(f(0, 40)) : 0,
      fill: FILLS[i(0, FILLS.length - 1)],
    });
  }
  const thickness = layers.reduce((s, l) => s + l.thickness, 0);
  const openings: CurvedOpening[] = [];
  const openingCount = len > 1000 && r() < 0.7 ? i(0, 3) : 0;
  let at = 0;
  for (let k = 0; k < openingCount; k++) {
    const width = Math.round(f(400, 1600) / 5) * 5;
    const centre = at + width / 2 + f(50, 1500);
    if (centre + width / 2 > len - 50) break;
    const door = r() < 0.4;
    openings.push({ at: centre, width, height: Math.round(f(900, 2400)), sill: door ? 0 : Math.round(f(300, 1000)) });
    at = centre + width / 2;
  }
  const startCut = randomCut(r, arc, len);
  const endCut = randomCut(r, arc, len);
  const cuts = curvedCutsTs(arc, len, thickness, side, startCut, endCut);
  cutCases += (cuts.start ? 1 : 0) + (cuts.end ? 1 : 0);
  return {
    arc,
    len,
    thickness,
    height: Math.round(f(500, 4000) / 5) * 5,
    bottom: Math.round(f(-200, 200) / 5) * 5,
    side,
    layers,
    openings,
    cuts,
    smooth: r() < 0.1 ? f(1, 20) : f(80, 900),
    scale: f(0.5, 2),
    mark: r() < 0.5 ? `Wall ${i(1, 99)}` : r() < 0.1 ? "" : "North",
  };
}

function compare(w: CurvedWallInput, what: string): void {
  cases++;
  let wire;
  try {
    wire = curvedWallGeometryWasm(w);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    check(false, `${what}: the module threw (${String(e).slice(0, 120)})`);
    return;
  }
  check(same(curvedWallGeometryTs(w), wire), `${what}: the module and TypeScript differ`);
}

function compareCuts(arc: CurvedArc, len: number, thickness: number, side: number, s: CurvedCut | null, e: CurvedCut | null, what: string): void {
  let wire;
  try {
    wire = curvedCutsOfWasm(arc, len, thickness, side, s, e);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    check(false, `${what}: the cuts module threw (${String(err).slice(0, 120)})`);
    return;
  }
  cutCases++;
  check(same(curvedCutsTs(arc, len, thickness, side, s, e), wire), `${what}: the cuts differ`);
}

const N = 1500;
const r = prng(0xc0ffee);
for (let k = 0; k < N; k++) {
  const w = randomWall(r);
  compare(w, `seed wall ${k}`);
  // the cuts alone, from the raw lines the wall was made with, both sides
  const s = r() < 0.5 ? null : { p: { x: w.arc.c.x + w.arc.r, y: w.arc.c.y }, d: { x: 0, y: 1 } };
  compareCuts(w.arc, w.len, w.thickness, w.side, w.cuts.start ?? s, w.cuts.end, `seed cuts ${k}`);
}
check(cases >= 1000, `at least 1000 valid curved walls compared (${cases - handed} compared)`);
check(cutCases >= 1000, `at least 1000 cut lines compared`);

// the module is taken by the editor's own path too: the strict answers equal the routed ones
const probe = randomWall(prng(7));
check(same(curvedWallGeometry(probe), curvedWallGeometryWasm(probe)), "the routed wall equals the strict module wall");

// degenerate numbers go to the TypeScript (handed), never answered by the module
const base = randomWall(prng(11));
const nanWall: CurvedWallInput = { ...base, height: Number.NaN };
let nanHanded = false;
try {
  curvedWallGeometryWasm(nanWall);
} catch (e) {
  nanHanded = e instanceof HandedToTypeScript;
}
check(nanHanded, "a NaN height is handed to the TypeScript");
handed++;
// a zero piece length is finite (the pieces are capped at 128): the module answers it, and must answer it as the TypeScript does
compare({ ...base, smooth: 0 }, "a zero piece length");
const nanCut: CurvedCut = { p: { x: Number.NaN, y: 0 }, d: { x: 1, y: 0 } };
compareCuts(base.arc, base.len, base.thickness, base.side, nanCut, null, "a NaN cut line");
// a cut that misses the wall, and one that lies along the whole wall: both sides give the same
compareCuts(base.arc, base.len, base.thickness, base.side, { p: { x: 1e7, y: 1e7 }, d: { x: 1, y: 0 } }, null, "a cut that misses the wall");
compareCuts(base.arc, base.len, base.thickness, base.side, null, { p: { x: base.arc.c.x, y: base.arc.c.y }, d: { x: 1, y: 0 } }, "a cut through the centre");
check(handed >= 2, `degenerate numbers were handed to the TypeScript (${handed})`);

console.log(`compared ${cases - handed} curved walls and ${cutCases} cut sets, handed ${handed}, failures ${failures}`);

/** A typical wall: a 90 degree arc of 3000 radius, three layers, two openings (a door and a window). */
const typical: CurvedWallInput = (() => {
  const len = (Math.PI / 2) * 3000;
  const arc = { c: { x: 0, y: 0 }, r: 3000, a0: 0, sweep: Math.PI / 2 };
  const openings = [
    { at: 800, width: 900, height: 2100, sill: 0 },
    { at: 2600, width: 1200, height: 1200, sill: 900 },
  ];
  const cuts = curvedCutsTs(arc, len, 200, -1, null, null);
  return {
    arc,
    len,
    thickness: 200,
    height: 2700,
    bottom: 0,
    side: -1,
    layers: [
      { thickness: 102, topOffset: 0, bottomOffset: 0, fill: "#e3d6c8" },
      { thickness: 50, topOffset: 0, bottomOffset: 0, fill: "#d9e2ec" },
      { thickness: 100, topOffset: 0, bottomOffset: 0, fill: "#f2efe9" },
    ],
    openings,
    cuts,
    smooth: 150,
    scale: 1,
    mark: "North",
  };
})();
const longLen = Math.PI * 1.9 * 9000;
const longArc = { c: { x: 0, y: 0 }, r: 9000, a0: 0, sweep: Math.PI * 1.9 };
const long: CurvedWallInput = { ...typical, arc: longArc, len: longLen, openings: [{ at: 4000, width: 1500, height: 2100, sill: 0 }], cuts: curvedCutsTs(longArc, longLen, 200, -1, null, null), mark: "" };

function time(label: string, input: CurvedWallInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) curvedWallGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) curvedWallGeometryWasm(input);
    wasmBest = Math.min(wasmBest, (performance.now() - t0) / calls);
  }
  console.log(`${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${wasmBest.toFixed(3)} ms (best of 3 x ${calls})`);
}
check(same(curvedWallGeometryTs(typical), curvedWallGeometryWasm(typical)), "the typical wall: module and TypeScript agree");
check(same(curvedWallGeometryTs(long), curvedWallGeometryWasm(long)), "the long wall: module and TypeScript agree");
time("typical 90 degree wall", typical);
time("long 340 degree wall", long);

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
