// Checks stage.wasm (the Rust in ../rust, module 14: cable_sheet.rs, op 1401) against cableSheetShapes.ts's cablingMarksTs:
// the marks of cabling sheets give the same answer to the bit and in the same order, on seeded made-up pairs of places:
// spans from zero (the same place) to 900 mm, places level, plumb or sharing an x (ties in the arc's bow), every mix of
// which ends are shown, arcs from -20 to 130 percent (clamped), and arms from 0 to 60 mm (a zero arm too). Pairs carry 1 to 3
// kinds of cable and their counts. Each call must reach the module (checked strictly). Then times the TypeScript against
// the module for a typical sheet of 12 pairs. Run from web/:
//   npx tsx packages/stage/src/cableSheetWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { cablingMarks, cablingMarksTs, pathTag, pathTagTs, type EndPair } from "./cableSheetShapes.ts";

let failures = 0;
let cases = 0;
const counted = { marks: 0, arcs: 0, homes: 0 };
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ; Maps by entries in order). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v], i) => [...b][i]![0] === k && Object.is([...b][i]![1], v));
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** The module's wire for the pairs, as the wrapper builds it (seven numbers a pair). */
function wire(pairs: readonly EndPair[]): number[] {
  return pairs.flatMap((p) => [p.span, p.shown[0] ? 1 : 0, p.shown[1] ? 1 : 0, p.at[0].x, p.at[0].y, p.at[1].x, p.at[1].y]);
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

const r = prng(1401);
const KINDS = ["SDI", "HDMI", "", "Cat6", "Fibre"];
const NAMES = ["Rack A", "Rack B", "Stage L", "Stage R", "Booth", "Control", "Café", "室"];

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
/** A place: sometimes on the line of the other end (level, plumb or sharing x), sometimes apart, sometimes the same. */
function place(base?: Pt): Pt {
  if (base && r() < 0.15) return { x: base.x, y: base.y };
  if (base && r() < 0.25) return { x: base.x, y: base.y + Math.round(num(-900, 900)) };
  if (base && r() < 0.25) return { x: base.x + Math.round(num(-900, 900)), y: base.y };
  return { x: r() < 0.3 ? Math.round(num(-900, 900)) : num(-900, 900), y: r() < 0.3 ? Math.round(num(-900, 900)) : num(-900, 900) };
}
function pair(): EndPair {
  const a = place();
  const b = place(a);
  const ends: [string, string] = [NAMES[Math.floor(r() * NAMES.length)]!, NAMES[Math.floor(r() * NAMES.length)]!];
  const counts = new Map<string, number>();
  const kinds = 1 + Math.floor(r() * 3);
  for (let k = 0; k < kinds; k++) counts.set(KINDS[Math.floor(r() * KINDS.length)]!, 1 + Math.floor(r() * 4));
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  return { ends, at: [a, b], shown: [r() < 0.75, r() < 0.75], counts, span };
}

for (let i = 0; i < 400; i++) {
  const n = r() < 0.1 ? 0 : 1 + Math.floor(r() * 14);
  const pairs = Array.from({ length: n }, pair);
  const arcs = r() < 0.1 ? -20 : r() < 0.1 ? 130 : num(0, 100);
  const arm = r() < 0.05 ? 0 : num(0, 60);
  cases++;
  check(!handedBy(1401, [wire(pairs), arcs, arm]), `cablingMarks ${i}: handed to TypeScript`);
  const got = cablingMarks(pairs, arcs, arm);
  const want = cablingMarksTs(pairs, arcs, arm);
  counted.marks += want.length;
  counted.arcs += want.filter((m) => m.kind === "arc").length;
  counted.homes += want.filter((m) => m.kind === "home").length;
  check(same(got, want), `cablingMarks ${i} (${n} pairs, arcs ${arcs.toFixed(1)}, arm ${arm.toFixed(2)}): module and TypeScript differ`);
}

// ---- pathTag (1402): a cable path's leader and writing; runs of none, one, two and many points, repeated points, a path
// running every way (the leader leans to the side that crosses it squarely), and sizes from 0 to 40 mm
const tagText = "Cable A";
let tagNonEmpty = 0;
for (let i = 0; i < 400; i++) {
  const n = [0, 1, 2, 2, 3, 5, 9][Math.floor(r() * 7)]!;
  const pts: Pt[] = [];
  for (let k = 0; k < n; k++) {
    if (pts.length && r() < 0.15) pts.push({ ...pts[pts.length - 1]! });
    else pts.push({ x: r() < 0.3 ? Math.round(num(-900, 900) / 10) * 10 : num(-900, 900), y: r() < 0.3 ? Math.round(num(-900, 900) / 10) * 10 : num(-900, 900) });
  }
  const size = r() < 0.05 ? 0 : num(0, 40);
  cases++;
  check(!handedBy(1402, [pts.flatMap((p) => [p.x, p.y]), size]), `pathTag ${i}: handed to TypeScript`);
  const got = pathTag(pts, tagText, size);
  const want = pathTagTs(pts, tagText, size);
  if (want.note.hAlign !== 2 || want.note.vAlign !== 3) tagNonEmpty++;
  check(same(got, want), `pathTag ${i} (${n} points, size ${size.toFixed(2)}): module and TypeScript differ`);
}
// a non-finite size is handed to the TypeScript, and its answer is the TypeScript's
cases++;
check(same(pathTag([{ x: 0, y: 0 }, { x: 100, y: 0 }], tagText, NaN), pathTagTs([{ x: 0, y: 0 }, { x: 100, y: 0 }], tagText, NaN)), "pathTag with a NaN size: module path and TypeScript differ");
console.log(`pathTag: 400 made-up paths, ${tagNonEmpty} with a writing that leans (not centred)`);

// timing: a typical sheet of 12 pairs, arcs at 40 percent
const sheet: EndPair[] = Array.from({ length: 12 }, (_, k) => {
  const a: Pt = { x: 0, y: k * 60 };
  const b: Pt = { x: 900 + k * 20, y: 400 - k * 30 };
  return { ends: ["Rack A", `Stage ${k}`], at: [a, b], shown: [true, true], counts: new Map([["SDI", 2]]), span: Math.hypot(b.x - a.x, b.y - a.y) };
});
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => cablingMarksTs(sheet, 40, 14), 2000);
const wasmMs = time(() => cablingMarks(sheet, 40, 14), 2000);

console.log(
  `cableSheet: cases ${cases}, marks ${counted.marks} (arcs ${counted.arcs}, home runs ${counted.homes}), failures ${failures}`,
);
console.log(`timing (ms per call): cablingMarks 12 pairs TypeScript ${tsMs.toFixed(5)}, module ${wasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("cableSheet: all checks passed");
