// The plug-in's old redraw of a screw (fasteners.ts before the one-call step: carriage, lag, wood and sheet metal screws) against
// screwStep, the same values to the bit. The old redraw did: screw (module op 1502, or its TypeScript body) for the drawing, then
// drawingParts placed each outline and line and each circle's centre with its own step, and the hidden lines dashed by the redraw.
// This check does those steps with the package's own functions, then compares seeded made-up screws (and the standard threads
// with every head kind) with screwStep's drawing (hidden lines in the drawing's own frame, as the step leaves them), in TypeScript
// and with machine.wasm in use. fasteners.ts itself does not load under Node, so its Part mapping is checked by the typecheck and
// by the browser. Run from web/:
//   npx tsx packages/machine/src/screwStepOld.check.ts </dev/null

import { combination, combinationStep, combinationStepTs, screw, screwStep, screwStepTs, type Combination, type HeadKind, type Screw, type ScrewHead, type StackItem, type WoodThread } from "./screwShapes.ts";
import type { NutBody, PlainWasher } from "./fastenerShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";
import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, type BoltThread, type ThumbPoint } from "./boltShapes.ts";
import type { FastenerView } from "./fastenerShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";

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

let skipped = 0;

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

/** drawingParts' placement, point by point, as the old redraw did it. */
const placeOld = (points: readonly Pt[], at: Pt, angle: number): Pt[] => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map((p) => ({ x: at.x + p.x * c - p.y * s, y: at.y + p.x * s + p.y * c }));
};

/** The old redraw of a drawing: its parts placed per part (drawingParts); the hidden lines are the drawing's own. */
function placeDrawing(d: FastenerDrawing, at: Pt, angle: number): FastenerDrawing {
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: placeOld([c.center], at, angle)[0]!, radius: c.radius })),
    arcs: [],
    hidden: d.hidden,
  };
}

/** The old redraw of one screw: the drawing from screw, placed per part. */
function oldRedraw(s: Screw, view: FastenerView, beyond: number | null, at: Pt, angle: number): FastenerDrawing {
  return placeDrawing(screw(s, view, beyond), at, angle);
}

const STANDARD: Screw[] = [];
for (const kind of HEAD_KINDS) {
  for (const t of BOLT_THREADS.slice(0, 12)) {
    const head: ScrewHead = { kind, width: 2 * t.diameter, height: 0.6 * t.diameter, crown: 0.1 * t.diameter, radius: 0.2 * t.diameter, angle: 90, rounded: false, socket: null, slot: null, flange: null, washerFace: null };
    STANDARD.push({ head, thread: t, length: 4 * t.diameter, threadLength: 3 * t.diameter, point: "plain", shoulder: null, display: "asme", fillet: false, wood: null });
  }
}

const r = prng(20262309);
const cases: { s: Screw; view: FastenerView; beyond: number | null; at: Pt; angle: number }[] = [];
for (let i = 0; i < 1500; i++) cases.push({ s: screwOf(r), view: pick(r, VIEW_NAMES), beyond: beyondOf(r), at: { x: r() * 400 - 200, y: r() * 400 - 200 }, angle: (r() - 0.5) * 2 * Math.PI });
for (const s of STANDARD) for (const view of VIEW_NAMES) cases.push({ s, view, beyond: 4.5, at: { x: 5, y: -3 }, angle: 0.7 }, { s, view, beyond: null, at: { x: 0, y: 0 }, angle: 0 });

/** Whether `fn` throws (the TypeScript refuses some made-up screws: a detailed thread with no pitch). */
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

function compare(label: string): void {
  for (const c of cases) {
    const tag = `${label} ${c.s.thread.id} ${c.s.head.kind} ${c.view}`;
    if (throws(() => oldRedraw(c.s, c.view, c.beyond, c.at, c.angle))) {
      // the old redraw refused it, so the step must refuse it too
      skipped++;
      check(throws(() => screwStepTs(c.s, c.view, c.beyond, c.at, c.angle)) && throws(() => screwStep(c.s, c.view, c.beyond, c.at, c.angle)), `${tag}: the old redraw refuses it, the step must too`);
      continue;
    }
    const old = oldRedraw(c.s, c.view, c.beyond, c.at, c.angle);
    compared++;
    check(same(screwStepTs(c.s, c.view, c.beyond, c.at, c.angle), old), `${tag}: TypeScript step differs from the old redraw`);
    check(same(screwStep(c.s, c.view, c.beyond, c.at, c.angle), old), `${tag}: step differs from the old redraw`);
  }
}

/** Combinations (a screw with its washers and nut, op 2309) against the old redraw of combination, placed per part. */
function compareCombo(label: string): void {
  const rc = prng(20262310);
  for (let i = 0; i < 1500; i++) {
    const c = combinationOf(rc);
    const view = pick(rc, VIEW_NAMES);
    const beyond = beyondOf(rc);
    const at = { x: rc() * 400 - 200, y: rc() * 400 - 200 };
    const angle = (rc() - 0.5) * 2 * Math.PI;
    const tag = `${label} combination ${i} ${view}`;
    if (throws(() => combination(c, view, beyond))) {
      skipped++;
      check(throws(() => combinationStepTs(c, view, beyond, at, angle)) && throws(() => combinationStep(c, view, beyond, at, angle)), `${tag}: the old redraw refuses it, the step must too`);
      continue;
    }
    const old = placeDrawing(combination(c, view, beyond), at, angle);
    compared++;
    check(same(combinationStepTs(c, view, beyond, at, angle), old), `${tag}: TypeScript step differs from the old redraw`);
    check(same(combinationStep(c, view, beyond, at, angle), old), `${tag}: step differs from the old redraw`);
  }
}

compare("TypeScript");
compareCombo("TypeScript");
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
compare("module");
compareCombo("module");

// timing, module in use: the old redraw against one step call and the TypeScript, a carriage-head screw, side, centre lines
{
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const s = STANDARD[HEAD_KINDS.indexOf("carriage") * 12]!;
  const at = { x: 5, y: 5 };
  const oldUs = time(() => oldRedraw(s, "side", 3, at, 1).outlines.length);
  const newUs = time(() => screwStep(s, "side", 3, at, 1).outlines.length);
  const tsUs = time(() => screwStepTs(s, "side", 3, at, 1).outlines.length);
  const plate: Combination = {
    screw: s,
    top: [{ kind: "washer", washer: { inside: 8.4, outside: 16, thickness: 1.6 } }],
    bearing: 0,
    bottom: [{ kind: "nut", nut: { shape: "hex", major: 8, minor: 6.5, flats: 13, height: 6.5, chamfered: "both", washer: null, slots: null } }],
  };
  const plateOldUs = time(() => placeDrawing(combination(plate, "side", 3), at, 1).outlines.length);
  const plateNewUs = time(() => combinationStep(plate, "side", 3, at, 1).outlines.length);
  const plateTsUs = time(() => combinationStepTs(plate, "side", 3, at, 1).outlines.length);
  console.log(`time redraw (bolt and nut plate, ${s.thread.id} with a washer and a hex nut, side, centre lines): old module path ${plateOldUs.toFixed(2)} us, one call ${plateNewUs.toFixed(2)} us, TypeScript step ${plateTsUs.toFixed(2)} us`);
  console.log(`time redraw (screw ${s.thread.id}, carriage head, side, centre lines): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} screw redraws compared against the old redraw, ${skipped} left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
