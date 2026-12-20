// The plug-in's old redraw of a swing eye bolt (fasteners.ts before the one-call step) against swingEyeBoltStep, the same
// values to the bit. The old redraw did: swingEyeBolt (module op 1303) for the drawing, then drawingParts placed each outline
// and line and each circle's centre, and the locus, with its own step per part. This check does those steps with the
// package's own functions and places them the old way, then compares each standard and made-up swing eye bolt with
// swingEyeBoltStep's, in TypeScript and with machine.wasm in use. fasteners.ts itself does not load under Node, so its Part
// mapping is checked by the typecheck and by the browser. Run from web/:
//   npx tsx packages/machine/src/swingEyeBoltStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, SWING_EYE_THREADS, swingEyeBolt, swingEyeBoltStep, swingEyeBoltStepTs, swingEyeProblem, swingEyeSizes, type BoltThread, type BoltView, type SwingEyeBolt } from "./boltShapes.ts";

let failures = 0;
let compared = 0;
let skipped = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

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

/** drawingParts' placement, point by point, as the old redraw did it. */
const placeOld = (points: readonly Pt[], at: Pt, angle: number): Pt[] => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map((p) => ({ x: at.x + p.x * c - p.y * s, y: at.y + p.x * s + p.y * c }));
};

/** The old redraw of one swing eye bolt: the drawing from swingEyeBolt, placed per part; the hidden lines are the drawing's own (dashed by the redraw). */
function oldRedraw(s: SwingEyeBolt, view: BoltView, beyond: number | null, at: Pt, angle: number) {
  const d = swingEyeBolt(s, view, beyond);
  const move = (p: Pt): Pt => placeOld([p], at, angle)[0]!;
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
    arcs: [],
    hidden: d.hidden,
    locus: move(d.locus),
  };
}

const VIEWS: BoltView[] = ["front", "side", "top", "bottom"];
const DISPLAYS = ["asme", "iso", "schematic", "detailed"] as const;

function bolts(seed: number, n: number): SwingEyeBolt[] {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const out: SwingEyeBolt[] = [];
  for (let i = 0; i < n; i++) {
    if (i % 3 === 0) {
      const t = SWING_EYE_THREADS[Math.floor(r() * SWING_EYE_THREADS.length)]!;
      const s = swingEyeSizes(t);
      out.push({ shank: { thread: t, length: 5 * t.diameter, threadLength: Math.min(s.threadLength, 5 * t.diameter), display: pick(DISPLAYS) }, inside: s.inside, outside: s.outside, thickness: s.thickness });
      continue;
    }
    const thread: BoltThread = i % 2 === 0 ? { id: "made-up", diameter: r() * 34 + 6, pitch: r() * 6.5 + 0.5, inch: false } : BOLT_THREADS[Math.floor(r() * BOLT_THREADS.length)]!;
    const length = r() * 200 + 1;
    out.push({ shank: { thread, length, threadLength: r() * length, display: pick(DISPLAYS) }, inside: r() * 40, outside: r() * 80 + 1, thickness: r() * 30 });
  }
  return out;
}

function compare(label: string, list: readonly SwingEyeBolt[], seed: number): void {
  const r = prng(seed);
  for (const s of list) {
    if (swingEyeProblem(s) !== null) {
      skipped++;
      continue;
    }
    const view = VIEWS[Math.floor(r() * 4)]!;
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(s, view, beyond, at, angle);
    compared++;
    check(same(swingEyeBoltStepTs(s, view, beyond, at, angle), old), `${label} ${s.shank.thread.id} ${view}: TypeScript step differs from the old redraw`);
    check(same(swingEyeBoltStep(s, view, beyond, at, angle), old), `${label} ${s.shank.thread.id} ${view}: step differs from the old redraw`);
  }
}

const list = bolts(9601, 3000);
compare("TypeScript", list, 9602);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
compare("module", list, 9603);

// timing, module in use: the old redraw against one step call and the TypeScript, a DIN 444 M12 eye, side with centre lines
{
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const t = SWING_EYE_THREADS.find((u) => u.id === "M12 × 1.75") ?? SWING_EYE_THREADS[0]!;
  const s = swingEyeSizes(t);
  const e: SwingEyeBolt = { shank: { thread: t, length: 5 * t.diameter, threadLength: Math.min(s.threadLength, 5 * t.diameter), display: "detailed" }, inside: s.inside, outside: s.outside, thickness: s.thickness };
  const at = { x: 5, y: 5 };
  const oldUs = time(() => oldRedraw(e, "side", 3, at, 1).outlines.length);
  const newUs = time(() => swingEyeBoltStep(e, "side", 3, at, 1).outlines.length);
  const tsUs = time(() => swingEyeBoltStepTs(e, "side", 3, at, 1).outlines.length);
  console.log(`time redraw (swing eye ${t.id}, side, centre lines): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} swing eye bolts compared against the old redraw, ${skipped} with a problem left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
