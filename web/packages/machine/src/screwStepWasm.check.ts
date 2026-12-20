// Checks machine.wasm (the Rust in ../rust, module 23: screw_shapes.rs call_step, op 2308) against screwShapes.ts's
// screwStepTs (a screw's drawing, combinationTs, placed in TypeScript) to the bit: seeded made-up screws of every head kind,
// view, display, point, thread standard and made-up thread, wood threads, shoulders and undercuts, point sizes given and not,
// the beyond options, placements and turns, non-finite placements. A call the module hands over is counted, not compared.
// Run from web/:
//   npx tsx packages/machine/src/screwStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { HandedToTypeScript } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, type BoltThread, type ThumbPoint } from "./boltShapes.ts";
import type { FastenerView } from "./fastenerShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";
import { combinationStep, combinationStepTs, screwInput, screwStep, screwStepTs, type Combination, type HeadKind, type Screw, type ScrewHead, type StackItem, type WoodThread } from "./screwShapes.ts";
import type { NutBody, PlainWasher } from "./fastenerShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";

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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
let handedCount = 0;
let refused = 0;

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number, huge = 1e5): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return huge * (1 + r());
  return Math.round(r() * 8000) / 100;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function beyondOf(r: () => number): number | null {
  return r() < 0.4 ? null : size(r);
}
/** A pitch: usually 0.5 to 7; sometimes zero, negative or tiny (a detailed or schematic thread or a wood thread refuses those). */
function pitchOf(r: () => number): number {
  const k = r();
  if (k < 0.03) return 0;
  if (k < 0.05) return -(r() * 2);
  if (k < 0.06) return 0.01 * (1 + r());
  return 0.5 + r() * 6.5;
}
const DISPLAY_NAMES: readonly ThreadDisplay[] = ["asme", "iso", "schematic", "detailed"];
const VIEW_NAMES: readonly FastenerView[] = ["front", "side", "top", "bottom"];
const HEAD_KINDS: readonly HeadKind[] = ["hex", "square", "hexFlange", "socket", "flatSocket", "buttonSocket", "flat", "oval", "round", "pan", "truss", "fillister", "carriage", "none"];
const CHAMFERS = ["none", "top", "both"] as const;
const POINTS: readonly ThumbPoint[] = ["plain", "cup", "dog", "oval", "cone"];

/** A made-up or tabled thread. */
function thread(r: () => number): BoltThread {
  if (r() < 0.5) return pick(r, BOLT_THREADS);
  return { id: "made-up", diameter: size(r), pitch: pitchOf(r), inch: r() < 0.5 };
}

/** A made-up screw head of any kind, its options sometimes given and sometimes not. */
function head(r: () => number): ScrewHead {
  const kind = pick(r, HEAD_KINDS);
  const h: ScrewHead = {
    kind,
    width: size(r, 60),
    height: size(r, 30),
    crown: size(r, 20),
    radius: size(r, 20),
    angle: r() < 0.05 ? 0 : 60 + r() * 60,
    rounded: r() < 0.5,
    socket: r() < 0.4 ? { flats: size(r, 30), depth: size(r, 30), spline: r() < 0.3 } : null,
    slot: r() < 0.3 ? { width: size(r, 30), depth: size(r, 30) } : null,
    flange: r() < 0.2 ? { diameter: size(r, 60), thickness: size(r, 10) } : null,
    washerFace: r() < 0.15 ? { diameter: size(r, 60), height: size(r, 10) } : null,
    recess: r() < 0.2 ? { kind: r() < 0.5 ? "cross" : "square", width: size(r, 20), depth: size(r, 20) } : null,
    neck: r() < 0.15 ? { flats: size(r, 30), depth: size(r, 30) } : null,
  };
  if (r() < 0.3) return { ...h, edge: size(r, 10) };
  return h;
}

function wood(r: () => number): WoodThread | null {
  if (r() > 0.15) return null;
  return { root: size(r, 20), pitch: pitchOf(r), taper: size(r, 30), point: r() < 0.5 ? "gimlet" : "blunt", end: r() < 0.5 ? size(r, 20) : undefined, threads: r() < 0.5 };
}

function screwOf(r: () => number): Screw {
  const t = thread(r);
  const shoulder = r() < 0.25 ? { diameter: size(r, 40), length: size(r, 30), undercut: r() < 0.5 ? { diameter: size(r, 30), width: size(r, 5) } : null } : null;
  const pointSize = r() < 0.3 ? { diameter: r() < 0.5 ? size(r, 30) : undefined, length: r() < 0.5 ? size(r, 30) : undefined, tip: r() < 0.5 ? size(r, 20) : undefined, angle: 30 + r() * 120, radius: r() < 0.5 ? size(r, 40) : undefined } : null;
  return {
    head: head(r),
    thread: t,
    length: size(r, 200),
    threadLength: size(r, 200),
    point: pick(r, POINTS),
    pointSize,
    shoulder,
    display: pick(r, DISPLAY_NAMES),
    fillet: r() < 0.3,
    wood: wood(r),
  };
}



/** A stack item: a nut (hex or square, with or without its washer and slots) or a plain or lock washer. */
function itemOf(r: () => number): StackItem {
  const k = r();
  if (k < 0.4) {
    const nut: NutBody = {
      shape: r() < 0.5 ? "hex" : "square",
      major: size(r, 30),
      minor: size(r, 30),
      flats: size(r, 40),
      height: size(r, 15),
      chamfered: pick(r, CHAMFERS),
      washer: r() < 0.3 ? { diameter: size(r, 50), height: size(r, 5) } : null,
      slots: r() < 0.2 ? { width: size(r, 10), floor: size(r, 10), crown: r() < 0.5 ? size(r, 20) : null } : null,
    };
    return { kind: "nut", nut };
  }
  const w: PlainWasher = { inside: size(r, 20), outside: size(r, 40), thickness: size(r, 8) };
  return { kind: k < 0.7 ? "washer" : "lock", washer: w };
}

function combinationOf(r: () => number): Combination {
  const stack = (): StackItem[] => Array.from({ length: Math.floor(r() * 3) }, () => itemOf(r));
  return { screw: screwOf(r), top: stack(), bearing: size(r, 60), bottom: stack() };
}

/** One screw step against the TypeScript step, to the bit. The TypeScript refuses some made-up screws (a detailed thread with no pitch): the module must hand those over. */
function run(label: string, s: Screw, view: FastenerView, beyond: number | null, at: Pt, angle: number): void {
  compared++;
  let want: FastenerDrawing | null = null;
  let wantErr = false;
  try {
    want = screwStepTs(s, view, beyond, at, angle);
  } catch {
    wantErr = true;
  }
  let handed = false;
  try {
    wasm.strict(2308, [...screwInput({ screw: s, top: [], bearing: 0, bottom: [] }, view, beyond), at.x, at.y, angle]);
  } catch (err) {
    if (err instanceof HandedToTypeScript) handed = true;
    else throw err;
  }
  if (wantErr) {
    refused++;
    check(handed, `${label} ${view}: the TypeScript refuses it, the module must hand it over`);
    return;
  }
  if (handed) handedCount++;
  check(same(screwStep(s, view, beyond, at, angle), want), `${label} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: step differs from TypeScript`);
}

/** One combination step (a screw with its washers and nut) against the TypeScript step, to the bit; a call the module hands over is counted. */
function runCombo(label: string, c: Combination, view: FastenerView, beyond: number | null, at: Pt, angle: number): void {
  compared++;
  let want: FastenerDrawing | null = null;
  let wantErr = false;
  try {
    want = combinationStepTs(c, view, beyond, at, angle);
  } catch {
    wantErr = true;
  }
  let handed = false;
  try {
    wasm.strict(2309, [...screwInput(c, view, beyond), at.x, at.y, angle]);
  } catch (err) {
    if (err instanceof HandedToTypeScript) handed = true;
    else throw err;
  }
  if (wantErr) {
    refused++;
    check(handed, `${label} ${view}: the TypeScript refuses it, the module must hand it over`);
    return;
  }
  if (handed) handedCount++;
  check(same(combinationStep(c, view, beyond, at, angle), want), `${label} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: combination step differs from TypeScript`);
}

await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");

const r = prng(20262308);
for (let i = 0; i < 2500; i++) {
  const s = screwOf(r);
  const at = r() < 0.2 ? { x: 0, y: 0 } : { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run(`made-up ${i}`, s, pick(r, VIEW_NAMES), beyondOf(r), at, angle);
}
// the standard threads with each head kind, every view, centre lines on and off
for (const kind of HEAD_KINDS) {
  for (const t of BOLT_THREADS.slice(0, 12)) {
    const head: ScrewHead = { kind, width: 2 * t.diameter, height: 0.6 * t.diameter, crown: 0.1 * t.diameter, radius: 0.2 * t.diameter, angle: 90, rounded: false, socket: null, slot: null, flange: null, washerFace: null };
    const s: Screw = { head, thread: t, length: 4 * t.diameter, threadLength: 3 * t.diameter, point: "plain", shoulder: null, display: "asme", fillet: false, wood: null };
    for (const view of VIEW_NAMES) for (const beyond of [null, 4.5]) run(`${t.id} ${kind}`, s, view, beyond, { x: 0, y: 0 }, 0);
  }
}
// bad placements go to the TypeScript
const base = screwOf(prng(7));
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "side", 3, { x: 0, y: 0 }, bad);
}

// screws with washers and nuts above and below (op 2309), made-up
const rc = prng(20262309);
for (let i = 0; i < 1500; i++) {
  const c = combinationOf(rc);
  runCombo(`combination ${i}`, c, pick(rc, VIEW_NAMES), beyondOf(rc), { x: rc() * 400 - 200, y: rc() * 400 - 200 }, (rc() - 0.5) * 2 * Math.PI);
}

console.log(`${compared} screw steps compared, ${handedCount} handed to the TypeScript, ${refused} refused by the TypeScript and handed over`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
