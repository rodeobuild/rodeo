// Checks building.wasm's op 2801 (rust/src/curved_wall.rs, module 28) against curvedWallShapes.ts's TypeScript body (curvedWallGeometryTs):
// the same solids by layer (every face, to the bit) and the same plan (in order, to the bit), on seeded made-up curved walls: arcs of
// a few degrees to nearly a full turn, one to four layers with offsets, openings (doors with a zero sill and windows with a sill, some
// at the wall's ends), both sides, marks and blanks, piece lengths from fine to coarse. Then times the TypeScript against the module on
// a typical wall (a 90 degree arc, three layers, two openings) and on a long wall. Run from web/:
//   npx tsx packages/building/src/curvedWallWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { curvedMarks, curvedWallGeometryTs, curvedWallGeometryWasm, type CurvedWallInput } from "./curvedWallShapes.ts";

let failures = 0;
let cases = 0;
let handed = 0;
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
const MATERIALS = ["Brick Red", "Render White", "Insulation", "Plasterboard"];

/** A made-up curved wall, mostly valid: an arc (centre, radius, start, sweep), layers, openings and the cut into pieces. */
function randomWall(r: () => number): CurvedWallInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const c = { x: f(-5000, 5000), y: f(-5000, 5000) };
  const radius = f(800, 9000);
  const a0 = f(-Math.PI, Math.PI);
  const sweep = (r() < 0.5 ? 1 : -1) * f(0.05, 5.8);
  const len = Math.abs(sweep) * radius;
  const layerCount = i(1, 4);
  const layers = [];
  for (let k = 0; k < layerCount; k++) {
    const thickness = Math.round(f(20, 300) / 5) * 5;
    const topOffset = r() < 0.3 ? Math.round(f(0, 40)) : 0;
    const bottomOffset = r() < 0.3 ? Math.round(f(0, 40)) : 0;
    layers.push({ name: `Layer ${k + 1}`, material: MATERIALS[i(0, MATERIALS.length - 1)], fill: FILLS[i(0, FILLS.length - 1)], thickness, topOffset, bottomOffset });
  }
  const thickness = layers.reduce((s, l) => s + l.thickness, 0);
  // openings in order along the wall, non-overlapping, some with a zero sill (doors)
  const openingCount = len > 1000 && r() < 0.7 ? i(0, 3) : 0;
  const openings = [];
  let at = 0;
  for (let k = 0; k < openingCount; k++) {
    const width = Math.round(f(400, 1600) / 5) * 5;
    const centre = at + width / 2 + f(50, 1500);
    if (centre + width / 2 > len - 50) break;
    const door = r() < 0.4;
    openings.push({ at: centre, width, height: Math.round(f(900, 2400)), sill: door ? 0 : Math.round(f(300, 1000)) });
    at = centre + width / 2;
  }
  const smooth = r() < 0.1 ? f(1, 20) : f(80, 900);
  const intervals = curvedMarks(len, smooth, openings);
  const mark = r() < 0.5 ? `Wall ${i(1, 99)}` : r() < 0.1 ? "  " : "";
  return {
    c,
    r: radius,
    a0,
    sweep,
    len,
    thickness,
    height: Math.round(f(500, 4000) / 5) * 5,
    bottom: Math.round(f(-200, 200) / 5) * 5,
    side: r() < 0.5 ? 1 : -1,
    layers,
    openings,
    intervals,
    scale: f(0.5, 2),
    mark,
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
  const ts = curvedWallGeometryTs(w);
  check(same(ts, wire), `${what}: the module and TypeScript differ`);
}

const N = 1500;
const r = prng(0xc0ffee);
for (let k = 0; k < N; k++) compare(randomWall(r), `seed case ${k}`);
check(cases >= 1000, `at least 1000 valid curved walls compared (${cases - handed} compared)`);
console.log(`compared ${cases - handed} curved walls, handed ${handed}, failures ${failures}`);

/** A typical wall: a 90 degree arc of 3000 radius, three layers, two openings (a door and a window). */
const typical: CurvedWallInput = (() => {
  const len = (Math.PI / 2) * 3000;
  const openings = [
    { at: 800, width: 900, height: 2100, sill: 0 },
    { at: 2600, width: 1200, height: 1200, sill: 900 },
  ];
  return {
    c: { x: 0, y: 0 },
    r: 3000,
    a0: 0,
    sweep: Math.PI / 2,
    len,
    thickness: 200,
    height: 2700,
    bottom: 0,
    side: -1,
    layers: [
      { name: "Brick", material: "Brick Red", fill: "#e3d6c8", thickness: 102, topOffset: 0, bottomOffset: 0 },
      { name: "Cavity", material: "Insulation", fill: "#d9e2ec", thickness: 50, topOffset: 0, bottomOffset: 0 },
      { name: "Block", material: "Render White", fill: "#f2efe9", thickness: 100, topOffset: 0, bottomOffset: 0 },
    ],
    openings,
    intervals: curvedMarks(len, 150, openings),
    scale: 1,
    mark: "North",
  };
})();
const longLen = (Math.PI * 1.9) * 9000;
const longOpenings = [{ at: 4000, width: 1500, height: 2100, sill: 0 }];
const long: CurvedWallInput = { ...typical, r: 9000, sweep: Math.PI * 1.9, len: longLen, openings: longOpenings, intervals: curvedMarks(longLen, 150, longOpenings), mark: "" };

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
compare(typical, "typical wall");
compare(long, "long wall");
time("typical 90 degree wall", typical);
time("long 340 degree wall", long);

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
