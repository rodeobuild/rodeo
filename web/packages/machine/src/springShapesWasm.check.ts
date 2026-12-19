// Checks machine.wasm (the Rust in ../rust, module 18: spring_shapes.rs, ops 1801 to 1805) against springShapes.ts's
// TypeScript bodies (springDrawingTs, extensionFrontTs, extensionEndTs, bellevilleSideTs, bellevilleFrontTs): the same
// values to the bit, on seeded made-up springs: round and rectangular wire, every display (and a word that is none of
// them), every end and gap, left-hand coils, few and many coils, tiny, huge, zero and negative sizes, and stacks of every
// kind. A call the module hands over (strict) is counted, not compared. A call the TypeScript throws on must be one the
// module hands over. Then times the TypeScript against the module for a typical spring of each kind. Run from web/:
//   npx tsx packages/machine/src/springShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  bellevilleFront,
  bellevilleFrontTs,
  bellevilleSide,
  bellevilleSideTs,
  extensionEnd,
  extensionEndTs,
  extensionFront,
  extensionFrontTs,
  springDrawing,
  springDrawingTs,
  type Belleville,
  type Coils,
  type ExtensionSpring,
  type SpringDisplay,
  type SpringDrawing,
  type Wire,
} from "./springShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number; threw: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0, threw: 0 };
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

function full(d: SpringDrawing): boolean {
  return d.lines.length + d.solid.length + d.cuts.length > 0;
}

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
/** A made-up scale: a typical millimetre figure, or tiny or huge (the ratios stay the same). */
function scaleOf(r: () => number): number {
  const k = r();
  if (k < 0.7) return 1;
  if (k < 0.8) return 1e-4;
  if (k < 0.9) return 1e4;
  return 0.25;
}
/** A beyond: none, or a reach that is zero, negative, or a few millimetres. */
function beyondOf(r: () => number, s: number): number | null {
  const k = r();
  if (k < 0.3) return null;
  if (k < 0.4) return 0;
  if (k < 0.45) return -s * (1 + r());
  return s * (1 + r() * 10);
}
const DISPLAYS: SpringDisplay[] = ["front", "rear", "both", "section", "simple"];

/** A spring's coils, seeded: round or rectangular wire, few or many coils, either end, gaps, left-hand. */
function coilsOf(r: () => number): Coils {
  const s = scaleOf(r);
  const round = r() < 0.6;
  const w = (0.5 + r() * 3) * s;
  const h = (0.5 + r() * 2) * s;
  const wire: Wire = round ? { kind: "round", width: w } : { kind: "rect", width: w, height: h };
  const n = pick(r, [1, 2, 3, 4, 6, 9, 12, 20, 40]);
  let total = r() < 0.2 ? n + 0.5 : n;
  if (r() < 0.02) total = -(1 + r() * 3);
  const length = (total * w * (1.1 + r()) + 2 * w) * (r() < 0.02 ? 0 : 1);
  const twoEnds = r() < 0.5;
  const along = twoEnds
    ? [
        { u: 0, s: w / 2 },
        { u: total, s: length - w / 2 },
      ]
    : [
        { u: 0, s: 0 },
        { u: 1, s: w },
        { u: total - 1, s: length - w },
        { u: total, s: length },
      ];
  const r0 = (2 + r() * 8) * s * (r() < 0.02 ? 0 : 1);
  const r1 = r() < 0.5 ? r0 : r0 * (0.5 + r());
  const c: Coils = { wire, total, along, r0, r1, length, ground: r() < 0.3, leftHand: r() < 0.3 };
  if (total > 8 && r() < 0.3) return { ...c, gap: { from: 3, to: Math.floor(total) - 3 } };
  return c;
}

/** The arguments machine.wasm takes for coils, as springShapes.ts's routed export sends them. */
function coilArgs(c: Coils): unknown[] {
  return [
    c.wire.kind,
    c.wire.width,
    c.wire.kind === "rect" ? c.wire.height : 0,
    c.total,
    c.along.flatMap((a) => [a.u, a.s]),
    c.r0,
    c.r1,
    c.length,
    c.ground ? 1 : 0,
    c.leftHand ? 1 : 0,
    c.gap ? c.gap.from : null,
    c.gap ? c.gap.to : null,
  ];
}

function bellevilleArgs(b: Belleville): unknown[] {
  return [b.inside, b.outside, b.thickness, b.rise, b.count, b.stack, b.down, b.up, b.firstUp ? 1 : 0];
}

/** One builder case: the module strict (a hand-off is counted), the TypeScript body (a throw must be a hand-off), then the
 * routed export compared with the TypeScript body to the bit. */
function probe(name: string, op: number, args: unknown[], ts: () => SpringDrawing, routed: () => SpringDrawing, label: string): void {
  const r = row(name);
  r.cases++;
  let handed = false;
  try {
    wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed = true;
      r.handed++;
    } else throw err;
  }
  let want: SpringDrawing;
  try {
    want = ts();
  } catch {
    r.threw++;
    check(handed, `${name} ${label}: the TypeScript throws, so the module must hand over`);
    return;
  }
  if (full(want)) r.nonEmpty++;
  check(same(routed(), want), `${name} ${label}`);
}

const CASES = 900;

// 1801: springDrawing (coils, display, beyond)
{
  const name = "springDrawing";
  const r = prng(1801);
  for (let i = 0; i < CASES; i++) {
    const c = coilsOf(r);
    const display = r() < 0.04 ? ("word" as SpringDisplay) : pick(r, DISPLAYS);
    // a zero wire in every view: the hidden outlines of both and section have nothing to show (they used to step for ever)
    if (r() < 0.03) {
      const z: Coils = { ...c, wire: { kind: "round", width: 0 } };
      for (const zd of DISPLAYS) probe(name, 1801, [...coilArgs(z), zd, 0], () => springDrawingTs(z, zd, 0), () => springDrawing(z, zd, 0), `case ${i} zero wire (${zd})`);
      continue;
    }
    const beyond = beyondOf(r, 1);
    probe(name, 1801, [...coilArgs(c), display, beyond], () => springDrawingTs(c, display, beyond), () => springDrawing(c, display, beyond), `case ${i} (${display})`);
  }
  const rr = row(name);
  console.log(`${name}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
}

// 1802: extensionFront (e, display, beyond)
{
  const name = "extensionFront";
  const r = prng(1802);
  for (let i = 0; i < CASES; i++) {
    const s = scaleOf(r);
    const wire = (0.5 + r() * 3) * s;
    const coils = pick(r, [1, 2, 3, 5, 8, 9, 12, 20, 35]) + (r() < 0.2 ? 0.5 : 0);
    let hook = (2.5 + r() * 3) * wire;
    if (r() < 0.04) hook = wire * 0.5;
    const free = 2 * hook + wire * (coils + 1);
    const length = free * (1 + r() * 0.5);
    const e: ExtensionSpring = {
      outside: wire * (3 + r() * 6),
      wire,
      free,
      length,
      hook,
      style: flag(r) ? "hook" : "loop",
      view: flag(r) ? "edgewise" : "facing",
      allCoils: r() < 0.3,
      leftHand: r() < 0.3,
    };
    const display = pick(r, DISPLAYS);
    const beyond = beyondOf(r, s);
    const args = [e.outside, e.wire, e.free, e.length, e.hook, e.style, e.view, e.allCoils ? 1 : 0, e.leftHand ? 1 : 0, display, beyond];
    probe(name, 1802, args, () => extensionFrontTs(e, display, beyond), () => extensionFront(e, display, beyond), `case ${i} (${display}, ${e.view}, ${e.style})`);
  }
  const rr = row(name);
  console.log(`${name}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
}

// 1803: extensionEnd (outside, wire, rightAngles, beyond)
{
  const name = "extensionEnd";
  const r = prng(1803);
  for (let i = 0; i < CASES; i++) {
    const s = scaleOf(r);
    const outside = (4 + r() * 20) * s * (r() < 0.02 ? 0 : 1);
    const wire = (0.3 + r() * 3) * s * (r() < 0.02 ? 0 : 1);
    const rightAngles = flag(r);
    const beyond = beyondOf(r, s);
    probe(name, 1803, [outside, wire, rightAngles ? 1 : 0, beyond], () => extensionEndTs(outside, wire, rightAngles, beyond), () => extensionEnd(outside, wire, rightAngles, beyond), `case ${i}`);
  }
  const rr = row(name);
  console.log(`${name}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
}

// 1804 and 1805: bellevilleSide and bellevilleFront (stack, beyond)
{
  const r = prng(1804);
  const sideName = "bellevilleSide";
  const frontName = "bellevilleFront";
  for (let i = 0; i < CASES; i++) {
    const s = scaleOf(r);
    const inside = (4 + r() * 10) * s;
    const b: Belleville = {
      inside,
      outside: inside + (2 + r() * 12) * s,
      thickness: (0.2 + r() * 1.5) * s,
      rise: (0.5 + r() * 3) * s,
      count: pick(r, [1, 2, 3, 4, 6, 10, 30, 100, 0]),
      stack: flag(r) ? "nested" : "alternate",
      down: pick(r, [1, 2, 3, 4, 5, 0]),
      up: pick(r, [1, 2, 3, 4, 5]),
      firstUp: flag(r),
    };
    const beyond = beyondOf(r, s);
    probe(sideName, 1804, [...bellevilleArgs(b), beyond], () => bellevilleSideTs(b, beyond), () => bellevilleSide(b, beyond), `case ${i}`);
    probe(frontName, 1805, [...bellevilleArgs(b), beyond], () => bellevilleFrontTs(b, beyond), () => bellevilleFront(b, beyond), `case ${i}`);
  }
  for (const n of [sideName, frontName]) {
    const rr = row(n);
    console.log(`${n}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
  }
}

// Timing: a typical spring of each kind, the TypeScript body against the module (per call, best of three).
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
  const coils: Coils = {
    wire: { kind: "round", width: 2 },
    total: 10,
    along: [
      { u: 0, s: 1 },
      { u: 10, s: 21 },
    ],
    r0: 10,
    r1: 10,
    length: 22,
    ground: false,
    leftHand: false,
  };
  time("springDrawing (10 coils, both)", () => springDrawingTs(coils, "both", 0), () => springDrawing(coils, "both", 0), 200);
  time("springDrawing (10 coils, simple)", () => springDrawingTs(coils, "simple", 0), () => springDrawing(coils, "simple", 0), 2000);
  const e: ExtensionSpring = { outside: 20, wire: 2, free: 50, length: 55, hook: 6, style: "hook", view: "facing", allCoils: false, leftHand: false };
  time("extensionFront (hook, facing, both)", () => extensionFrontTs(e, "both", 0), () => extensionFront(e, "both", 0), 200);
  time("extensionEnd (right angles)", () => extensionEndTs(20, 2, true, 0), () => extensionEnd(20, 2, true, 0), 2000);
  const b: Belleville = { inside: 10, outside: 20, thickness: 1, rise: 1.5, count: 6, stack: "alternate", down: 2, up: 2, firstUp: true };
  time("bellevilleSide (6 discs)", () => bellevilleSideTs(b, 0), () => bellevilleSide(b, 0), 2000);
  time("bellevilleFront (6 discs)", () => bellevilleFrontTs(b, 0), () => bellevilleFront(b, 0), 2000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
