// Checks stage.wasm (the Rust in ../rust, module 12: external_shapes.rs, ops 1201 and 1202) against externalShapes.ts's *Ts
// bodies: arrayPlaces and externalSockets give the same answer to the bit and in the same key order, on seeded made-up
// inputs: arrays from a point toward another (the same point, and far apart; boxes from none to 400 mm; pitches from 0 to 60);
// externals of 0 to 70 sockets (the 64-circuit cap among them) with ids, slots and sides from every kind, names from the
// numbers counted on (unicode and repeated names among them), and edits that change any mix of facing, type, signal and
// connector; circuits from -3 to 80 (fractions and zero among them). Each call must reach the module (checked strictly).
// Then times the TypeScript against the module for a typical external. Run from web/:
//   npx tsx packages/stage/src/externalWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import type { Socket, SocketType, Side } from "./ccadShapes.ts";
import {
  arrayPlaces,
  arrayPlacesTs,
  externalSockets,
  externalSocketsTs,
  type Facing,
  type ExternalField,
  type ExternalFields,
} from "./externalShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { places: 0, sockets: 0, capped: 0 };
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

const r = prng(1201);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-/.0123456789";
const UNICODE = ["Küche", "室内", "🏠", "Åhus"];
const TYPES: SocketType[] = ["IN", "OUT", "IO"];
const SIDES: Side[] = ["L", "R", "T", "B"];
const FACINGS: Facing[] = ["Left", "Right"];
const FIELDS: ExternalField[] = ["type", "signal", "connector", "facing"];

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.05 ? UNICODE[Math.floor(r() * UNICODE.length)]! : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}
function pt(): Pt {
  return { x: num(-2000, 2000), y: num(-2000, 2000) };
}

// arrayPlaces: a line from a click toward another point, boxes and pitches from none to 400 and 60 mm
for (let i = 0; i < 400; i++) {
  const a = r() < 0.1 ? { x: 0, y: 0 } : pt();
  const b = r() < 0.1 ? { ...a } : pt();
  const box = { x0: 0, y0: 0, x1: num(0, 400), y1: num(0, 400), width: num(0, 400), height: r() < 0.1 ? 0 : num(0, 400) };
  const pitch = r() < 0.2 ? 0 : num(0, 60);
  cases++;
  check(!handedBy(1201, [a.x, a.y, b.x, b.y, box.width, box.height, pitch]), `arrayPlaces ${i}: handed to TypeScript`);
  const got = arrayPlaces(a, b, box, pitch);
  const want = arrayPlacesTs(a, b, box, pitch);
  if (want.length > 1) nonEmpty.places++;
  check(same(got, want), `arrayPlaces ${i} (box ${box.width} by ${box.height}, pitch ${pitch}): module and TypeScript differ`);
}

// externalSockets: an external of 0 to 70 sockets, edited in any mix of its fields
function socket(id: number): Socket {
  return {
    id,
    name: r() < 0.6 ? String(1 + Math.floor(r() * 12)) : r() < 0.1 ? text(6) : UNICODE[Math.floor(r() * UNICODE.length)]!,
    tag: text(3),
    type: TYPES[Math.floor(r() * 3)]!,
    side: SIDES[Math.floor(r() * 4)]!,
    slot: Math.floor(r() * 25) - 1,
    signal: text(10),
    connector: text(8),
    terminated: r() < 0.5,
  };
}
for (let i = 0; i < 400; i++) {
  const n = r() < 0.1 ? 0 : r() < 0.2 ? Math.floor(r() * 3) : Math.floor(r() * 71);
  const existing: Socket[] = Array.from({ length: n }, (_, k) => socket(r() < 0.1 ? Math.floor(r() * 30) : k + 1));
  const fields: ExternalFields = {
    type: TYPES[Math.floor(r() * 3)]!,
    signal: text(10),
    connector: text(8),
    facing: FACINGS[Math.floor(r() * 2)]!,
    circuits: r() < 0.05 ? 0 : r() < 0.05 ? -3 : r() < 0.05 ? 80 : r() < 0.1 ? num(1, 20) : Math.floor(num(1, 66)),
  };
  const changed = new Set<ExternalField>(FIELDS.filter(() => r() < 0.4));
  cases++;
  const side: Side = fields.facing === "Left" ? "R" : "L";
  const flat = existing.flatMap((k) => [k.id, k.slot, (changed.has("facing") ? side : k.side) === side ? 1 : 0]);
  check(!handedBy(1202, [flat, existing.map((k) => k.name), fields.circuits]), `externalSockets ${i}: handed to TypeScript`);
  const got = externalSockets(existing, fields, changed);
  const want = externalSocketsTs(existing, fields, changed);
  if (want.length > 0) nonEmpty.sockets++;
  if (Math.round(fields.circuits) > 64) nonEmpty.capped++;
  check(same(got, want), `externalSockets ${i} (${n} in, circuits ${fields.circuits}, changed ${[...changed].join("/")}): module and TypeScript differ`);
}

// timing: the TypeScript bodies against the module (through the routed wrappers) for a typical external
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const typical: Socket[] = Array.from({ length: 6 }, (_, k): Socket => ({
  id: k + 1,
  name: String(k + 1),
  tag: String(k + 1),
  type: "IN",
  side: "L",
  slot: k,
  signal: "Mic",
  connector: "XLR",
  terminated: false,
}));
const typicalFields: ExternalFields = { type: "IN", signal: "Mic", connector: "XLR", facing: "Left", circuits: 8 };
const typicalChanged = new Set<ExternalField>(["signal"]);
const placesTs = time(() => arrayPlacesTs({ x: 0, y: 0 }, { x: 900, y: 0 }, { width: 60, height: 60 }, 6), 2000);
const placesWasm = time(() => arrayPlaces({ x: 0, y: 0 }, { x: 900, y: 0 }, { width: 60, height: 60 }, 6), 2000);
const socketsTs = time(() => externalSocketsTs(typical, typicalFields, typicalChanged), 2000);
const socketsWasm = time(() => externalSockets(typical, typicalFields, typicalChanged), 2000);

console.log(
  `externalShapes: cases ${cases}, non-empty arrayPlaces ${nonEmpty.places}, externalSockets ${nonEmpty.sockets} (capped at 64 circuits: ${nonEmpty.capped}), failures ${failures}`,
);
console.log(`timing (ms per call): arrayPlaces 15 points TypeScript ${placesTs.toFixed(5)}, module ${placesWasm.toFixed(5)}`);
console.log(`timing (ms per call): externalSockets 6 in, 8 circuits TypeScript ${socketsTs.toFixed(5)}, module ${socketsWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("externalShapes: all checks passed");
