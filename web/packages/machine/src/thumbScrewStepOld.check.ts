// The plug-in's old redraw of a thumb screw (fasteners.ts before the one-call step) against thumbScrewStep, the same values
// to the bit. The old redraw did: thumbScrew (module op 1307, or its TypeScript body) for the drawing, then drawingParts
// placed each outline and line and each circle's centre, with its own step per part, and the hidden lines dashed by the
// redraw. This check does those steps with the package's own functions and places them the old way, then compares each
// standard and made-up thumb screw with thumbScrewStep's (the locus, which the redraw does not use, left out), in TypeScript
// and with machine.wasm in use. fasteners.ts itself does not load under Node, so its Part mapping is checked by the typecheck
// and by the browser. Run from web/:
//   npx tsx packages/machine/src/thumbScrewStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { BOLT_THREADS, THUMB_SIZES, thumbProblem, thumbScrew, thumbScrewStep, thumbScrewStepTs, type BoltThread, type ThumbPoint, type ThumbSize, type ThumbType, type ThumbView} from "./boltShapes.ts";
import type { ThreadDisplay } from "./shaftShapes.ts";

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

/** The old redraw of one thumb screw: the drawing from thumbScrew, placed per part; the hidden lines are the drawing's own. */
function oldRedraw(type: ThumbType, s: ThumbSize, length: number, point: ThumbPoint, display: ThreadDisplay, view: ThumbView, beyond: number | null, at: Pt, angle: number) {
  const d = thumbScrew(type, s, length, point, display, view, beyond);
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: placeOld([c.center], at, angle)[0]!, radius: c.radius })),
    arcs: [],
    hidden: d.hidden,
  };
}

/** The step's drawing without its locus (the redraw places no locus for a thumb screw). */
function withoutLocus(d: { outlines: unknown; lines: unknown; circles: unknown; arcs: unknown; hidden: unknown }) {
  return { outlines: d.outlines, lines: d.lines, circles: d.circles, arcs: d.arcs, hidden: d.hidden };
}

const TYPES: ThumbType[] = ["aRegular", "aHeavy", "bRegular", "bHeavy"];
const POINTS: ThumbPoint[] = ["plain", "cup", "dog", "oval", "cone"];
const VIEWS: ThumbView[] = ["front", "side", "top"];
const DISPLAYS: ThreadDisplay[] = ["asme", "iso", "schematic", "detailed"];

interface Case {
  readonly type: ThumbType;
  readonly size: ThumbSize;
  readonly length: number;
  readonly point: ThumbPoint;
}

function cases(seed: number, n: number): Case[] {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const out: Case[] = [];
  for (let i = 0; i < n; i++) {
    if (i % 3 === 0) {
      const type = pick(TYPES);
      const size = pick(THUMB_SIZES[type]);
      out.push({ type, size, length: size.shortest + 0.5 * size.thread.diameter, point: pick(POINTS) });
      continue;
    }
    const thread: BoltThread = i % 2 === 0 ? { id: "made-up", diameter: r() * 34 + 6, pitch: r() * 6.5 + 0.5, inch: false } : BOLT_THREADS[Math.floor(r() * BOLT_THREADS.length)]!;
    out.push({
      type: pick(TYPES),
      size: { thread, head: r() * 60 + 10, height: r() * 30 + 1, thickness: r() * 12 + 1, middle: r() < 0.5 ? null : r() * 12 + 1, shoulder: r() < 0.5 ? null : r() * 20 + 1, shortest: 0, longest: 0 },
      length: r() * 150 + 5,
      point: pick(POINTS),
    });
  }
  return out;
}

function compare(label: string, list: readonly Case[], seed: number): void {
  const r = prng(seed);
  for (const c of list) {
    if (thumbProblem(c.size, c.length, c.point) !== null) {
      skipped++;
      continue;
    }
    const view = VIEWS[Math.floor(r() * 3)]!;
    const display = DISPLAYS[Math.floor(r() * 4)]!;
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(c.type, c.size, c.length, c.point, display, view, beyond, at, angle);
    compared++;
    const tag = `${label} ${c.size.thread.id} ${c.type} ${c.point} ${view}`;
    check(same(withoutLocus(thumbScrewStepTs(c.type, c.size, c.length, c.point, display, view, beyond, at, angle)), old), `${tag}: TypeScript step differs from the old redraw`);
    check(same(withoutLocus(thumbScrewStep(c.type, c.size, c.length, c.point, display, view, beyond, at, angle)), old), `${tag}: step differs from the old redraw`);
  }
}

const list = cases(10001, 3000);
compare("TypeScript", list, 10002);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
compare("module", list, 10003);

// timing, module in use: the old redraw against one step call and the TypeScript, a 1/4-20 type A regular screw, side, centre lines
{
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const size = THUMB_SIZES.aRegular[0]!;
  const length = size.shortest + 0.5 * size.thread.diameter;
  const at = { x: 5, y: 5 };
  const oldUs = time(() => oldRedraw("aRegular", size, length, "plain", "asme", "side", 3, at, 1).outlines.length);
  const newUs = time(() => thumbScrewStep("aRegular", size, length, "plain", "asme", "side", 3, at, 1).outlines.length);
  const tsUs = time(() => thumbScrewStepTs("aRegular", size, length, "plain", "asme", "side", 3, at, 1).outlines.length);
  console.log(`time redraw (thumb screw ${size.thread.id}, type A regular, side, centre lines): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} thumb screws compared against the old redraw, ${skipped} with a problem left out`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
