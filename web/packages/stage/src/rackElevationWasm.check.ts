// Checks stage.wasm (the Rust in ../rust, module 8: rack_elevation.rs, ops 801 to 803) against rackElevationShapes.ts's *Ts
// bodies: rackRows, rackElevation and equipmentDetail give the same answer to the bit and in the same key order, on seeded
// made-up racks: 0 to 25 racks in rows (side by side, turned, far apart), rows of 0 to 6 racks with styles from four-post to
// enclosure (zero and fractional-looking sizes among them), 0 to 8 pieces each of every kind with names from none to 60
// characters (unicode among them) and corners in either order, the front and the rear, and text heights from 0 to 30. Each
// call must reach the module (a hand-off is counted as a failure here: nothing in these inputs is refused). Then times the
// TypeScript against the module for a typical view: 12 racks in rows, and an equipment detail of 8 pieces.
// Run from web/:
//   npx tsx packages/stage/src/rackElevationWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { SIDE_BY_SIDE } from "./cableLengthShapes.ts";
import {
  detailWire,
  equipmentDetail,
  equipmentDetailTs,
  rackElevation,
  rackElevationTs,
  rackElevationWire,
  rackRows,
  rackRowsTs,
  rackRowsWire,
  type FacePiece,
  type PickedRack,
  type RowRack,
} from "./rackElevationShapes.ts";
import type { Mounting, RackSize, RackStyle } from "./rackShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { rows: 0, elevation: 0, detail: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(801);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-/.";
const UNICODE = ["Küche", "室内", "🏠", "Åhus", "Straße"];
const STYLES: RackStyle[] = ["Rack (4-post)", "Rack (2-post)", "Console", "Enclosure"];
const KINDS: FacePiece["kind"][] = ["frame", "item", "ear", "psu", "slot", "module", "adapter"];

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.05 ? UNICODE[Math.floor(r() * UNICODE.length)]! : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}
function rackSize(): RackSize {
  const style = STYLES[Math.floor(r() * STYLES.length)]!;
  return {
    style,
    units: r() < 0.05 ? 0 : Math.floor(r() * 48),
    enclosureHeight: r() < 0.1 ? 0 : num(300, 2400),
    opening: r() < 0.05 ? 0 : num(300, 620),
    depth: num(300, 1000),
    postWidth: num(10, 60),
    postDepth: num(10, 60),
    top: r() < 0.2 ? 0 : num(0, 200),
    base: r() < 0.2 ? 0 : num(0, 300),
    slope: style === "Console" ? num(0, 30) : 0,
    panel: num(0, 80),
  };
}
function piece(w: number, h: number): FacePiece {
  const pick = (lo: number, hi: number): number => (r() < 0.1 ? 0 : num(lo, hi));
  const name = r() < 0.2 ? "" : r() < 0.08 ? text(60) : text(18);
  return {
    kind: KINDS[Math.floor(r() * KINDS.length)]!,
    name,
    cross: r() < 0.15,
    x0: pick(-w, w),
    x1: pick(-w, w),
    z0: pick(0, h),
    z1: pick(0, h),
  };
}
function pieces(max: number, w: number, h: number): FacePiece[] {
  const n = r() < 0.1 ? 0 : Math.floor(r() * (max + 1));
  return Array.from({ length: n }, () => piece(w, h));
}
function rowRack(): RowRack {
  const size = rackSize();
  return {
    rackId: r() < 0.3 ? "" : text(12),
    size,
    rails: r() < 0.5,
    offset: num(-1500, 1500),
    pieces: pieces(8, size.opening / 2 + 60, size.enclosureHeight + size.units * 44.45 + 200),
  };
}

// rackRows: racks in rows (side by side and turned, or far apart), 0 to 25 of them, near the default or not
for (let i = 0; i < 400; i++) {
  const n = r() < 0.1 ? 0 : Math.floor(r() * 26);
  const racks: PickedRack[] = Array.from({ length: n }, (_, k) => {
    const cell = Math.floor(r() * 6);
    const row = Math.floor(r() * 2);
    const at = { x: cell * (600 + num(-80, 80)), y: row * 900 + num(-30, 30) };
    const half = { x: num(250, 330), y: num(350, 450) };
    const ring: Pt[] = [
      { x: at.x - half.x, y: at.y - half.y },
      { x: at.x + half.x, y: at.y - half.y },
      { x: at.x + half.x, y: at.y + half.y },
      { x: at.x - half.x, y: at.y + half.y },
    ];
    const angle = r() < 0.6 ? 0 : r() < 0.7 ? 180 : r() < 0.5 ? 90 : num(-180, 180);
    return { id: `rack${k}`, ring, at, angle };
  });
  const near = r() < 0.5 ? SIDE_BY_SIDE : num(0, 400);
  cases++;
  check(!handedBy(801, rackRowsWire(racks, near)), `rackRows ${i}: handed to TypeScript`);
  const got = rackRows(racks, near);
  const want = rackRowsTs(racks, near);
  if (want.length > 0) nonEmpty.rows++;
  check(same(got, want), `rackRows ${i} (${n} racks, near ${near}): module and TypeScript differ`);
}

// rackElevation: rows of 0 to 6 racks, each with pieces, the front or the rear, text heights from 0 to 30
for (let i = 0; i < 400; i++) {
  const n = r() < 0.1 ? 0 : Math.floor(r() * 7);
  const row: RowRack[] = Array.from({ length: n }, () => rowRack());
  const side: Mounting = r() < 0.5 ? "Front" : "Rear";
  const height = r() < 0.05 ? 0 : num(0.5, 30);
  cases++;
  check(!handedBy(802, rackElevationWire(row, side, height)), `rackElevation ${i}: handed to TypeScript`);
  const got = rackElevation(row, side, height);
  const want = rackElevationTs(row, side, height);
  if (want.racks.some((k) => k.rects.length > 0)) nonEmpty.elevation++;
  check(same(got, want), `rackElevation ${i} (${n} racks, ${side}, text ${height}): module and TypeScript differ`);
}

// equipmentDetail: a piece's pieces on its own face, with or without a name, 0 to 8 pieces
for (let i = 0; i < 300; i++) {
  const size = rackSize();
  const ps = pieces(8, size.opening / 2 + 60, 1200);
  const name = r() < 0.3 ? "" : text(40);
  const height = r() < 0.05 ? 0 : num(0.5, 30);
  cases++;
  check(!handedBy(803, detailWire(name, ps, height)), `equipmentDetail ${i}: handed to TypeScript`);
  const got = equipmentDetail(name, ps, height);
  const want = equipmentDetailTs(name, ps, height);
  if (want.racks[0]!.rects.length > 0) nonEmpty.detail++;
  check(same(got, want), `equipmentDetail ${i} (${ps.length} pieces, name ${name.length}, text ${height}): module and TypeScript differ`);
}

// timing: the TypeScript bodies against the module (through the routed wrappers) for a typical view
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const twelve: PickedRack[] = Array.from({ length: 12 }, (_, k) => {
  const at = { x: k * 620, y: 0 };
  return {
    id: `rack${k}`,
    ring: [
      { x: at.x - 300, y: -400 },
      { x: at.x + 300, y: -400 },
      { x: at.x + 300, y: 400 },
      { x: at.x - 300, y: 400 },
    ],
    at,
    angle: 0,
  };
});
const rowOf: RowRack[] = Array.from({ length: 4 }, (_, k): RowRack => ({
  rackId: `R${k}`,
  size: { style: "Rack (4-post)", units: 42, enclosureHeight: 0, opening: 482.6, depth: 800, postWidth: 19, postDepth: 40, top: 0, base: 0, slope: 0, panel: 0 },
  rails: true,
  offset: k * 620,
  pieces: [0, 1, 2, 3, 4, 5].map((j) => ({ kind: KINDS[j]!, name: `Device ${j}`, cross: false, x0: -200, x1: 200, z0: 40 + j * 80, z1: 100 + j * 80 })),
}));
const eightPieces: FacePiece[] = Array.from({ length: 8 }, (_, j): FacePiece => ({ kind: "item", name: `Piece ${j}`, x0: -200, x1: 200, z0: 40 + j * 90, z1: 120 + j * 90 }));
const rowsTs = time(() => rackRowsTs(twelve, SIDE_BY_SIDE), 2000);
const rowsWasm = time(() => rackRows(twelve, SIDE_BY_SIDE), 2000);
const elevTs = time(() => rackElevationTs(rowOf, "Front", 3), 2000);
const elevWasm = time(() => rackElevation(rowOf, "Front", 3), 2000);
const detTs = time(() => equipmentDetailTs("Amp", eightPieces, 3), 2000);
const detWasm = time(() => equipmentDetail("Amp", eightPieces, 3), 2000);

console.log(
  `rackElevation: cases ${cases}, non-empty rackRows ${nonEmpty.rows}, rackElevation ${nonEmpty.elevation}, equipmentDetail ${nonEmpty.detail}, failures ${failures}`,
);
console.log(`timing (ms per call): rackRows 12 racks TypeScript ${rowsTs.toFixed(5)}, module ${rowsWasm.toFixed(5)}`);
console.log(`timing (ms per call): rackElevation 4 racks TypeScript ${elevTs.toFixed(5)}, module ${elevWasm.toFixed(5)}`);
console.log(`timing (ms per call): equipmentDetail 8 pieces TypeScript ${detTs.toFixed(5)}, module ${detWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("rackElevation: all checks passed");
