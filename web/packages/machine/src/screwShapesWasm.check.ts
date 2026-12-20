// Checks machine.wasm (the Rust in ../rust, module 15: screw_shapes.rs, op 1502) against screwShapes.ts's TypeScript body
// (combinationTs, which a screw alone calls too), and the bolt's pointed shank it draws (pointedShank, now with its full
// size parameters): the same values to the bit, on seeded made-up screws and stacks: every head kind, view, display,
// point, thread standard, made-up threads (diameter zero, negative, tiny, huge; pitch zero, negative, tiny, 0.5 to 7),
// wood threads, shoulders and undercuts, point sizes given and not, washers, lock washers and nuts with and without
// slots, the beyond options, lengths zero, negative, tiny and huge. A call the TypeScript refuses must be handed over
// (strict); a call the module hands over is counted, not compared. Then times the TypeScript against the module for a
// typical part.
// Run from web/:
//   npx tsx packages/machine/src/screwShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, type BoltThread } from "./boltShapes.ts";
import { combination, combinationTs, screwInput, type Combination, type HeadKind, type Screw, type ScrewHead, type StackItem, type WoodThread } from "./screwShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";
import type { FastenerView, NutBody, PlainWasher } from "./fastenerShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";
import type { ThumbPoint } from "./boltShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function full(d: FastenerDrawing): boolean {
  return d.outlines.length + d.lines.length + d.circles.length + d.hidden.length > 0;
}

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
const POINTS: readonly ThumbPoint[] = ["plain", "cup", "dog", "oval", "cone"];
const CHAMFERS = ["none", "top", "both"] as const;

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

const CASES = 900;

// 1502: a screw with its stacks (and a screw alone, which is the same call with empty stacks)
{
  const name = "combination";
  const r = prng(1502);
  for (let i = 0; i < CASES; i++) {
    const c = i % 3 === 0 ? { ...combinationOf(r), top: [], bottom: [], bearing: 0 } : combinationOf(r);
    const view = pick(r, VIEW_NAMES);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    const tag = `${name} case ${i} (${c.screw.head.kind}, ${view}, ${c.screw.display}, ${c.screw.point}, wood ${c.screw.wood !== null}, beyond ${beyond})`;
    let want: FastenerDrawing | null = null;
    let wantErr = false;
    try {
      want = combinationTs(c, view, beyond);
    } catch {
      wantErr = true;
    }
    let handed = false;
    try {
      wasm.strict(1502, screwInput(c, view, beyond));
    } catch (err) {
      if (err instanceof HandedToTypeScript) handed = true;
      else throw err;
    }
    if (wantErr) {
      row1.handed++;
      check(handed, `${tag}: the TypeScript refuses it, the module must hand it over`);
      continue;
    }
    if (handed) row1.handed++;
    else if (full(want!)) row1.nonEmpty++;
    check(same(combination(c, view, beyond), want), tag);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1502: a screw alone (the TypeScript's screw is combination with no stacks): the same check with its own seed
{
  const name = "screw";
  const r = prng(1501);
  for (let i = 0; i < CASES; i++) {
    const s = screwOf(r);
    const view = pick(r, VIEW_NAMES);
    const beyond = beyondOf(r);
    const c: Combination = { screw: s, top: [], bearing: 0, bottom: [] };
    const row1 = row(name);
    row1.cases++;
    const tag = `${name} case ${i} (${s.head.kind}, ${view}, ${s.display}, ${s.point}, wood ${s.wood !== null}, beyond ${beyond})`;
    let want: FastenerDrawing | null = null;
    let wantErr = false;
    try {
      want = combinationTs(c, view, beyond);
    } catch {
      wantErr = true;
    }
    let handed = false;
    try {
      wasm.strict(1502, screwInput(c, view, beyond));
    } catch (err) {
      if (err instanceof HandedToTypeScript) handed = true;
      else throw err;
    }
    if (wantErr) {
      row1.handed++;
      check(handed, `${tag}: the TypeScript refuses it, the module must hand it over`);
      continue;
    }
    if (handed) row1.handed++;
    else if (full(want!)) row1.nonEmpty++;
    check(same(combination(c, view, beyond), want), tag);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical M16 hex bolt with a nut and a washer under it (detailed display), the TypeScript body against the
// module, per call, best of three.
function time(label: string, ts: () => unknown, mod: () => unknown, n: number): void {
  const best = (f: () => unknown): number => {
    let bestMs = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f();
      bestMs = Math.min(bestMs, (performance.now() - t0) / n);
    }
    return bestMs;
  };
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const m16 = BOLT_THREADS.find((t) => t.diameter === 16) ?? BOLT_THREADS[0]!;
  const bolt: Combination = {
    screw: {
      head: { kind: "hex", width: 24, height: 10, crown: 0, radius: 0, angle: 0, rounded: false, socket: null, slot: null, flange: null, washerFace: null, recess: null, neck: null },
      thread: m16,
      length: 60,
      threadLength: 40,
      point: "plain",
      pointSize: null,
      shoulder: null,
      display: "detailed",
      fillet: false,
      wood: null,
    },
    top: [{ kind: "washer", washer: { inside: 17, outside: 30, thickness: 3 } }],
    bearing: 20,
    bottom: [{ kind: "nut", nut: { shape: "hex", major: 16, minor: 13.8, flats: 24, height: 13, chamfered: "both", washer: null, slots: null } }],
  };
  time("screw M16 hex, washer, nut (front, detailed)", () => combinationTs(bolt, "front", 3), () => combination(bolt, "front", 3), 1000);
  time("screw M16 hex, washer, nut (side, detailed)", () => combinationTs(bolt, "side", 3), () => combination(bolt, "side", 3), 1000);
  time("screw M16 hex, washer, nut (bottom, detailed)", () => combinationTs(bolt, "bottom", 3), () => combination(bolt, "bottom", 3), 1000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
