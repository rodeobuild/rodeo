// Checks pageClip.ts's clip of a placed PDF page's shapes (clipShape), its even-odd containment (ringContains) and its
// convexity test (isConvexRing) in Rust (rust/src/clip.rs, operations 88 to 90) against the TypeScript bodies
// (clipShapeTs, ringContainsTs, isConvexRingTs), to the bit, and checks that the exported functions, routed through
// the module, give the TypeScript's answers. Run from web/:
//   npx tsx packages/pdf/src/pageClipWasm.check.ts
// Made-up input: rings of 0 to 9 corners (regular polygons, random clouds, convex and not, with NaN and infinities);
// lines, open and closed polygons (0 to 6 points), texts and images that cross, touch, sit inside or lie outside each
// ring; the boundary wholly inside a shape; kinds the clip keeps as they are. A trap or a difference is a failure; a
// hand-off to the TypeScript is counted, not failed.

import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { clipShape, clipShapeTs, isConvexRing, isConvexRingTs, ringContains, ringContainsTs } from "./pageClip.ts";

const MODULE = await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url)));
await wasm.use(MODULE);

type Outcome = { ok: true; value: unknown } | { ok: false; error: string };
let cases = 0;
let compared = 0;
let failures = 0;
let handed = 0;
let answered = 0;
const handedWhy = new Map<string, number>();

/** The module's outcome, or null when it handed the input to the TypeScript (counted). */
function rustOutcome(op: number, input: unknown): Outcome | null {
  try {
    return { ok: true, value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      handedWhy.set(e.message, (handedWhy.get(e.message) ?? 0) + 1);
      return null;
    }
    return { ok: false, error: (e as Error).message };
  }
}

/** Typed arrays as plain arrays, so the two sides compare in one form. */
function plain(v: unknown): unknown {
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>, (x) => x);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

function compare(what: string, ts: Outcome, rs: Outcome | null): void {
  if (rs === null) return;
  compared++;
  if (ts.ok && ts.value !== null) answered++;
  const fail = (diff: string): void => {
    failures++;
    if (failures <= 40) console.log(`FAIL ${what}: ${diff}`);
  };
  if (ts.ok !== rs.ok) fail(`${ts.ok ? "value" : `error ${ts.error}`} is not ${rs.ok ? "value" : `error ${rs.error}`}`);
  else if (ts.ok && rs.ok) {
    const d = differ(plain(ts.value), plain(rs.value));
    if (d) fail(d);
  } else if (!ts.ok && !rs.ok && ts.error.replace(/#\d+/g, "#N") !== rs.error.replace(/#\d+/g, "#N")) {
    // polygon-clipping numbers its segments across calls, so a thrown message carries a different number on each side
    fail(`error ${ts.error} is not ${rs.error}`);
  }
}

/** Checks one TypeScript body against the module's operation on the same input. */
function check(what: string, ts: () => unknown, op: number, input: unknown): void {
  cases++;
  const t = syncOutcome(ts);
  const r = rustOutcome(op, input);
  compare(what, t, r);
}

function syncOutcome(f: () => unknown): Outcome {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ---- made-up input ---------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const EDGE = [0, 1, -1, 0.5, 2, -0.5, 1e-9, 1e9, NaN, Infinity, -Infinity, -0];

/** The module's wire form of a shape (line, polygon, text, image; the rest by kind only). */
function wireOf(s: NewShape): unknown[] {
  if (s.kind === "line") return ["line", s.a.x, s.a.y, s.b.x, s.b.y];
  if (s.kind === "polygon") return ["polygon", s.closed, s.points.flatMap((p) => [p.x, p.y])];
  if (s.kind === "text") return ["text", s.at.x, s.at.y];
  if (s.kind === "image") return ["image", s.x0, s.y0, s.x1, s.y1];
  return [s.kind];
}

const ptsOf = (flat: number[]): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
};

/** The TypeScript clip's result as the module's answer has it. */
function wireResult(res: { parts: NewShape[]; outcome: string }): unknown {
  return { parts: res.parts.map(wireOf), outcome: res.outcome };
}

/** A lightly decorated NewShape-to-wire compare of the routed export against the TypeScript body. */
function routedCheck(what: string, shape: NewShape, ring: Pt[], convex: boolean): void {
  cases++;
  const t = syncOutcome(() => wireResult(clipShapeTs(shape, ring, convex)));
  const r = syncOutcome(() => wireResult(clipShape(shape, ring, convex)));
  // polygon-clipping numbers its segments across calls, so a thrown message carries a different segment number in each run
  const unnumbered = (o: Outcome): Outcome => (o.ok ? o : { ok: false, error: o.error.replace(/#\d+/g, "#N") });
  compare(what, unnumbered(t), unnumbered(r));
}

async function run(seed: number, n: number): Promise<void> {
  const r = rng(seed);
  const rand = (): number => (r() < 0.05 ? pick(r, EDGE) : r() * 4 - 2);
  const cloud = (count: number): number[] => Array.from({ length: 2 * count }, rand);
  for (let k = 0; k < n; k++) {
    const corners = Math.floor(r() * 10);
    const ring = r() < 0.4
      ? Array.from({ length: corners }, (_, i) => [Math.cos((2 * Math.PI * i) / Math.max(corners, 1)) * 1.5, Math.sin((2 * Math.PI * i) / Math.max(corners, 1)) * 1.5]).flat()
      : cloud(corners);
    const ringPts = ptsOf(ring);
    const convex = isConvexRingTs(ringPts);
    const flagged = r() < 0.2 ? !convex : convex;
    const shapes: NewShape[] = [
      { kind: "line", a: { x: rand(), y: rand() }, b: { x: rand(), y: rand() } },
      { kind: "polygon", points: ptsOf(cloud(Math.floor(r() * 7))), closed: r() < 0.5 },
      { kind: "polygon", points: ptsOf(cloud(1 + Math.floor(r() * 5))), closed: true },
      { kind: "text", at: { x: rand(), y: rand() }, text: "t", height: 1 } as NewShape,
      { kind: "image", x0: -1, y0: -1, x1: rand(), y1: rand(), bytes: new Uint8Array(0), mime: "image/png", width: 1, height: 1 } as NewShape,
      { kind: "rect", x0: 0, y0: 0, x1: 1, y1: 1 } as NewShape,
    ];
    const shape = shapes[k % shapes.length];
    const wire = [wireOf(shape), flatOf(ringPts), flagged];
    check(`clipShape ${k}`, () => wireResult(clipShapeTs(shape, ringPts, flagged)), 88, wire);
    routedCheck(`routed clipShape ${k}`, shape, ringPts, flagged);
    const point = [rand(), rand()];
    check(`ringContains ${k}`, () => ringContainsTs(ringPts, { x: point[0], y: point[1] }), 89, [ring, point]);
    check(`isConvexRing ${k}`, () => isConvexRingTs(ringPts), 90, [ring]);
    cases++;
    compare(`routed ringContains ${k}`, syncOutcome(() => ringContainsTs(ringPts, { x: point[0], y: point[1] })), syncOutcome(() => ringContains(ringPts, { x: point[0], y: point[1] })));
    cases++;
    compare(`routed isConvexRing ${k}`, syncOutcome(() => isConvexRingTs(ringPts)), syncOutcome(() => isConvexRing(ringPts)));
  }
}

function flatOf(pts: Pt[]): number[] {
  const out = new Array<number>(2 * pts.length);
  pts.forEach((p, i) => {
    out[2 * i] = p.x;
    out[2 * i + 1] = p.y;
  });
  return out;
}

const t0 = performance.now();
await run(21, 1200);
const ms = performance.now() - t0;
// timing, warm: one clip of a crossing six-point polygon by an eight-corner ring, 20000 cuts each way
const ring8: Pt[] = Array.from({ length: 8 }, (_, i) => ({ x: Math.cos((2 * Math.PI * i) / 8) * 1.5, y: Math.sin((2 * Math.PI * i) / 8) * 1.5 }));
const cross: NewShape = { kind: "polygon", points: Array.from({ length: 6 }, (_, i) => ({ x: Math.cos(i) * 2, y: Math.sin(2 * i) * 2 })), closed: true };
const timeIt = (f: () => unknown): number => {
  for (let i = 0; i < 2000; i++) f();
  const start = performance.now();
  for (let i = 0; i < 20000; i++) f();
  return performance.now() - start;
};
const tsMs = timeIt(() => clipShapeTs(cross, ring8, false));
const rsMs = timeIt(() => clipShape(cross, ring8, false));
console.log(`timing, 20000 cuts: clipShape TypeScript ${tsMs.toFixed(1)} ms, module ${rsMs.toFixed(1)} ms`);
for (const [why, count] of [...handedWhy].sort((a, b) => b[1] - a[1])) console.log(`  handed (${count}): ${why}`);
console.log(`${answered} compared outcomes gave a value, of ${compared} compared`);
console.log(`${cases} cases (${compared} compared), ${handed} handed to the TypeScript, ${failures} failures, ${ms.toFixed(0)} ms`);
if (failures > 0) process.exit(1);
