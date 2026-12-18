// Checks building.wasm (the Rust in ../rust, module 3: wall_framer.rs, ops 301 to 303) against wallFramerShapes.ts's
// TypeScript bodies (frameWallTs, wallInfoTs, countPiecesTs): the same values to the bit, on seeded made-up walls of
// tiny to huge lengths and several heights, with 0 to 30 openings (doors and windows, at the ends, overlapping, the same
// start twice, zero-width, inverted), every lumber and option combination the dialog gives, and the TypeScript's own
// refusals. Then times the TypeScript against the module: a 50 m wall with 30 openings, frameWall and then wallInfo and
// countPieces on its pieces. Run from web/:
//   npx tsx packages/building/src/wallFramerShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  countPiecesTs,
  flatOpenings,
  flatPieces,
  frameWallTs,
  LUMBER,
  optionsOf,
  wallInfoTs,
  type ClassOptions,
  type Opening,
  type Piece,
} from "./wallFramerShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
const answers: Record<string, number> = {};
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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws (the case is then left out: the TypeScript has no answer). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** Options as the dialog gives them: a lumber, a spacing (some tight), a sheet, a plate length, and the flags. */
function randomOptions(rand: () => number): ClassOptions {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const lumber = pick(LUMBER);
  const spacings = [400, 600, 300, 610, 1200, lumber.size * 1.2, lumber.size];
  const plates = [2400, 4800, 1200, 300, 6000, 12000];
  return {
    spacing: pick(spacings),
    sheetWidth: pick([1220, 1200, 900]),
    sheetHeight: pick([2440, 1200, 3000, 2400]),
    maxPlate: pick(plates),
    lumber,
    fireBlocking: rand() < 0.5,
    doubleEnd: rand() < 0.3,
    doubleTop: rand() < 0.3,
    doubleBottom: rand() < 0.2,
  };
}

/** Openings for a wall of `length`: doors (sill 0) and windows, some at the ends, some overlapping or zero-width. */
function randomOpenings(rand: () => number, length: number, n: number, height: number): Opening[] {
  const out: Opening[] = [];
  for (let i = 0; i < n; i++) {
    const kind = rand();
    const from = kind < 0.1 ? 0 : kind < 0.2 && out.length ? out[out.length - 1]!.from : rand() * length;
    const width = kind < 0.05 ? 0 : 300 + rand() * 2400;
    const sill = rand() < 0.4 ? 0 : 500 + rand() * 1200;
    const head = rand() < 0.1 ? sill - 100 : Math.min(height + 200, sill + 900 + rand() * 1500);
    out.push({ from, to: from + width, sill, head });
  }
  return out;
}

/** Each check of one wall: the TypeScript's pieces against building.wasm's, and the counts that come from them. */
function checkWall(length: number, height: number, openings: Opening[], o: ClassOptions, label: string): void {
  const want = tsOr(() => frameWallTs(length, height, openings, o));
  if (want === undefined) return;
  cases++;
  const frame = [length, height, flatOpenings(openings), optionsOf(o)];
  const got = strictOr(301, frame);
  if (got === HANDED) {
    handed++;
    return;
  }
  check(same(got, want), `frameWall ${label}`);
  if (typeof want === "string") {
    refused++;
    answers[want] = (answers[want] ?? 0) + 1;
    return;
  }
  if (want.length) nonEmpty++;
  const info = wallInfoTs(length, height, openings, want, o);
  const gotInfo = strictOr(302, [length, height, flatOpenings(openings), flatPieces(want), optionsOf(o)]);
  if (gotInfo === HANDED) handed++;
  else check(same(gotInfo, info), `wallInfo ${label}`);
  const counts = countPiecesTs(want);
  const gotCounts = strictOr(303, [flatPieces(want)]);
  if (gotCounts === HANDED) handed++;
  else check(same(gotCounts, counts), `countPieces ${label}`);
}

const rand = prng(0x5eed);
const lengths = [0.5, 300, 1200, 2000, 3000, 4800, 9750, 12000, 50000, 200000];
const heights = [1500, 2400, 2700, 3000, 3600, 9000];
for (const length of lengths) {
  for (const height of heights) {
    for (let k = 0; k < 4; k++) {
      const o = randomOptions(rand);
      const n = Math.floor(rand() * 31);
      checkWall(length, height, randomOpenings(rand, length, n, height), o, `L${length} H${height} #${k}`);
    }
  }
}
// the fixed cases: no openings, a door at the start, a window at the end, a run of openings at one spot
const plain: ClassOptions = { spacing: 600, sheetWidth: 1220, sheetHeight: 2440, maxPlate: 2400, lumber: LUMBER[0]!, fireBlocking: true, doubleEnd: false, doubleTop: true, doubleBottom: false };
checkWall(4800, 2400, [], plain, "plain");
checkWall(4800, 2400, [{ from: 0, to: 900, sill: 0, head: 2100 }], plain, "door at start");
checkWall(4800, 2400, [{ from: 3600, to: 4800, sill: 900, head: 2100 }], plain, "window at end");
checkWall(4800, 2400, [{ from: 1000, to: 1900, sill: 0, head: 2100 }, { from: 1000, to: 1900, sill: 0, head: 2100 }, { from: 1500, to: 2400, sill: 900, head: 2100 }], plain, "overlap");
checkWall(4800, 2400, [{ from: 1000, to: 1000, sill: 0, head: 2100 }], plain, "zero width");
checkWall(4800, 2400, [{ from: 2400, to: 1000, sill: 0, head: 2100 }], plain, "inverted");
checkWall(3000, 2400, [{ from: 500, to: 1500, sill: 0, head: 2100 }], { ...plain, fireBlocking: true, sheetHeight: 1200 }, "fire block mid");
checkWall(10, 2400, [], plain, "too short");
checkWall(4800, 100, [], plain, "too low");
checkWall(4800, 2400, [], { ...plain, spacing: 40 }, "tight spacing");
checkWall(4800, 2400, [], { ...plain, lumber: LUMBER[2]! }, "2 x 10");
// refusals and hand-offs, as the TypeScript gives them
checkWall(4800, 2400, [], { ...plain, lumber: { name: "none", size: 0, by: 0 } }, "no lumber");
checkWall(4800, 2400, [], { ...plain, spacing: 1 }, "spacing under a stud");
// the lengths of a run: the TypeScript's own answers for the ones it cannot give
checkWall(4800, 2400, [], { ...plain, maxPlate: 0 }, "no plate length");

// The pieces' round trip: frameWall, then countPieces, on a wall with a door and two windows.
{
  const o = { ...plain, fireBlocking: true };
  const ops: Opening[] = [
    { from: 600, to: 1500, sill: 0, head: 2100 },
    { from: 2400, to: 3300, sill: 900, head: 2100 },
    { from: 3900, to: 4500, sill: 900, head: 2100 },
  ];
  checkWall(6000, 2700, ops, o, "round trip");
}

console.log(`frameWall: ${cases} walls checked (${nonEmpty} with pieces, ${refused} refused, ${handed} handed to the TypeScript); answers ${JSON.stringify(answers)}`);

// Timing: a 50 m wall with 30 openings, TypeScript against the module, each best of five, 200 calls a round.
{
  const o = { ...plain, fireBlocking: true };
  const ops: Opening[] = [];
  for (let i = 0; i < 30; i++) ops.push({ from: 1000 + i * 1500, to: 1000 + i * 1500 + 900, sill: i % 2 ? 900 : 0, head: 2100 });
  const L = 50000;
  const H = 2700;
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 200; i++) f();
      best = Math.min(best, (performance.now() - t0) / 200);
    }
    return best;
  };
  const pieces = frameWallTs(L, H, ops, o) as Piece[];
  const tsFrame = time(() => frameWallTs(L, H, ops, o));
  const wasmFrame = time(() => wasm.strict(301, [L, H, flatOpenings(ops), optionsOf(o)]));
  const tsInfo = time(() => wallInfoTs(L, H, ops, pieces, o));
  const wasmInfo = time(() => wasm.strict(302, [L, H, flatOpenings(ops), flatPieces(pieces), optionsOf(o)]));
  const tsCount = time(() => countPiecesTs(pieces));
  const wasmCount = time(() => wasm.strict(303, [flatPieces(pieces)]));
  console.log(`timing, a 50 m wall with 30 openings (${pieces.length} pieces): frameWall ${(tsFrame * 1000).toFixed(1)} µs TypeScript, ${(wasmFrame * 1000).toFixed(1)} µs module; wallInfo ${(tsInfo * 1000).toFixed(1)} µs against ${(wasmInfo * 1000).toFixed(1)} µs; countPieces ${(tsCount * 1000).toFixed(1)} µs against ${(wasmCount * 1000).toFixed(1)} µs`);
}

console.log(failures ? `${failures} failures` : `wall framer: all ${cases} walls agree with the TypeScript`);
process.exit(failures ? 1 : 0);
