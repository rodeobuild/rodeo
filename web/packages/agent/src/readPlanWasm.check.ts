// Checks readPlan's whole reading in agent.wasm (operation 22, ../rust/src/readplan.rs: the head, the bands and the
// notes; the stages are read.rs' operation 21) against readPlanTs, the same reading in TypeScript. The whole reading is
// compared: walls, openings, rooms with their labels and areas, the bounds and every note. Made-up plans only: rooms
// with doors and windows, dimensions, ladders, odd angles, unclosed walls, overlapping lines, empty and junk input, and
// one of 5,000 lines, with thickness options. Also compares on the sample plans of plan.check.ts (samplePlans). Then
// times the TypeScript against the module on a 2,000-line plan. Run from web/:
//   npx tsx packages/agent/src/readPlanWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { readPlanTs, type PlanInput, type PlanOptions, type PlanReading } from "./plan.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(20261219);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const P = (x: number, y: number): Pt => ({ x, y });

type Seg = PlanInput["segments"][number];
type Arc = PlanInput["arcs"][number];

/** a made-up plan: segments and arcs, with ids, turned by angle and nudged a few millimetres */
class Sketch {
  segments: Seg[] = [];
  arcs: Arc[] = [];
  texts: PlanInput["texts"][number][] = [];
  fills: PlanInput["fills"][number][] = [];
  private n = 0;
  constructor(private angle: number) {}
  id(): string {
    return `o${this.n++}`;
  }
  line(a: Pt, b: Pt, className = ""): void {
    this.segments.push({ a: this.turn(a), b: this.turn(b), id: this.id(), className });
  }
  rect(x0: number, y0: number, x1: number, y1: number, className = ""): void {
    this.line(P(x0, y0), P(x1, y0), className);
    this.line(P(x1, y0), P(x1, y1), className);
    this.line(P(x1, y1), P(x0, y1), className);
    this.line(P(x0, y1), P(x0, y0), className);
  }
  arc(c: Pt, r: number, start: number, sweep: number, className = ""): void {
    this.arcs.push({ center: this.turn(c), radius: r, start: start + (this.angle * 180) / Math.PI, sweep, id: this.id(), className });
  }
  text(at: Pt, text: string): void {
    this.texts.push({ at: this.turn(at), text, id: this.id() });
  }
  private turn(p: Pt): Pt {
    const c = Math.cos(this.angle);
    const s = Math.sin(this.angle);
    const j = () => between(-3, 3);
    return P(p.x * c - p.y * s + j(), p.x * s + p.y * c + j());
  }
  input(): PlanInput {
    return { segments: this.segments, arcs: this.arcs, fills: this.fills, texts: this.texts };
  }
}

/** a house of rooms: walls of two lines (or three or four for a cavity), openings with door swings, windows, stairs, dims */
function house(rng: () => number): PlanInput {
  const angle = rng() < 0.5 ? 0 : between(-0.6, 0.6);
  const sk = new Sketch(angle);
  const t = pick([100, 120, 150, 200, 300]);
  const w = between(3000, 12000);
  const h = between(3000, 9000);
  const cols = 1 + Math.floor(rng() * 3);
  const xs: number[] = [0];
  for (let i = 1; i < cols; i++) xs.push((w * i) / cols);
  xs.push(w);
  const cavity = rng() < 0.2;
  const wallLines = (a: Pt, b: Pt, out: boolean): void => {
    const u = { x: b.x - a.x, y: b.y - a.y };
    const L = Math.hypot(u.x, u.y);
    const n = { x: -u.y / L, y: u.x / L };
    const offs = cavity ? [-t / 2, -t / 6, t / 6, t / 2] : [-t / 2, t / 2];
    for (const o of offs) sk.line(P(a.x + n.x * o, a.y + n.y * o), P(b.x + n.x * o, b.y + n.y * o));
    void out;
  };
  const gapAt = rng() < 0.6 ? Math.floor(rng() * 2) : -1;
  // outer walls
  const corners = [P(0, 0), P(w, 0), P(w, h), P(0, h)];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    if (rng() < 0.05) {
      // a wall left unclosed
      continue;
    }
    if (i === gapAt) {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      const g0 = L * between(0.2, 0.5);
      const g = between(800, 1100);
      const ux = (b.x - a.x) / L;
      const uy = (b.y - a.y) / L;
      const p0 = P(a.x + ux * g0, a.y + uy * g0);
      const p1 = P(a.x + ux * (g0 + g), a.y + uy * (g0 + g));
      wallLines(a, p0, true);
      wallLines(p1, b, true);
      if (rng() < 0.6) {
        // a door: a swing hinged at p0 as wide as the gap, drawn as a quarter arc
        sk.arc(p0, g, (Math.atan2(uy, ux) * 180) / Math.PI, 90);
      } else {
        // a plain opening, with a window line across it
        sk.line(p0, p1, "window");
      }
    } else {
      wallLines(a, b, true);
    }
  }
  // an interior wall across the rooms
  if (rng() < 0.7) {
    const x = xs[1] ?? w / 2;
    wallLines(P(x, 0), P(x, h * between(0.5, 1)), false);
  }
  if (rng() < 0.5) {
    // windows: jamb lines and a glazing line in a gap of the far wall
    const x0 = w * between(0.2, 0.4);
    sk.line(P(x0, h), P(x0, h + t), "");
    sk.line(P(x0 + 1200, h), P(x0 + 1200, h + t), "");
    sk.line(P(x0, h + t / 2), P(x0 + 1200, h + t / 2), "window");
  }
  if (rng() < 0.4) {
    // a dimension string below and furniture
    sk.line(P(0, -800), P(w, -800), "dim");
    for (let k = 0; k <= 3; k++) sk.line(P((w * k) / 3 - 80, -880), P((w * k) / 3 + 80, -720), "dim");
    sk.line(P(0, -700), P(0, -900));
    sk.line(P(w, -700), P(w, -900));
  }
  if (rng() < 0.4) {
    // furniture against a wall
    const fx = w * between(0.1, 0.5);
    sk.rect(fx, 0, fx + 800, 300, "Furniture");
  }
  if (rng() < 0.3) {
    // a stair: equal treads
    for (let k = 0; k < 8; k++) sk.line(P(w * 0.6, 200 + k * 250), P(w * 0.6 + 900, 200 + k * 250), "Stair");
  }
  if (rng() < 0.5) sk.text(P(w / 3, h / 2), rng() < 0.5 ? "Kitchen" : "12.5 m²");
  if (rng() < 0.2) sk.text(P(w * 0.7, h * 0.3), "Bed\nroom");
  // overlapping and stray lines
  if (rng() < 0.3) for (let k = 0; k < 3; k++) sk.line(P(between(0, w), between(0, h)), P(between(0, w), between(0, h)));
  return sk.input();
}

/** a stray kind of input: odd angles, lines crossing at random, short bits, junk coordinates */
function scatter(rng: () => number, n: number): PlanInput {
  const sk = new Sketch(0);
  for (let k = 0; k < n; k++) {
    const a = P(between(0, 9000), between(0, 9000));
    const ang = between(0, Math.PI);
    const L = between(20, 4000);
    sk.line(a, P(a.x + L * Math.cos(ang), a.y + L * Math.sin(ang)), rng() < 0.1 ? "Dimension" : "");
  }
  return sk.input();
}

/** a plan of many parallel lines side by side: the huge case */
function huge(): PlanInput {
  const sk = new Sketch(0);
  for (let i = 0; i < 2500; i++) {
    const x = i * 60;
    sk.line(P(x, 0), P(x, 4000));
    sk.line(P(0, i * 60), P(4000, i * 60));
  }
  return sk.input();
}

/** the whole reading in the module (operation 22); strict, so a hand-off to the TypeScript fails the check */
function viaModule(input: PlanInput, opts: PlanOptions = {}): PlanReading {
  cases++;
  const got = wasm.strict(22, [input, opts]) as PlanReading;
  if (got.walls.length) nonEmpty++;
  return got;
}

// the cases
const cases_list: { label: string; input: PlanInput; opts?: PlanOptions }[] = [];
for (let k = 0; k < 420; k++) cases_list.push({ label: `house ${k}`, input: house(rnd) });
for (let k = 0; k < 60; k++) cases_list.push({ label: `scatter ${k}`, input: scatter(rnd, 20 + Math.floor(rnd() * 200)) });
cases_list.push({ label: "empty", input: { segments: [], arcs: [], fills: [], texts: [] } });
cases_list.push({ label: "junk", input: { segments: [{ a: P(NaN, 0), b: P(1, 1), id: "x", className: "" }, { a: P(0, 0), b: P(100, 0), id: "y", className: "" }], arcs: [], fills: [], texts: [] } });
cases_list.push({ label: "huge 5,000 lines", input: huge() });

// the thickness options as well
const thinOpts: PlanOptions[] = [{ minThickness: 80, maxThickness: 400 }, { minThickness: 10 }, { maxThickness: 90 }, { minThickness: 150, maxThickness: 120 }];
for (let k = 0; k < 20; k++) cases_list.push({ label: `house thin ${k}`, input: house(rnd), opts: thinOpts[k % thinOpts.length] });

const withWasm: PlanReading[] = [];
for (const c of cases_list) withWasm.push(viaModule(c.input, c.opts));

await wasm.use(null);
let mismatches = 0;
cases_list.forEach((c, k) => {
  const ts = readPlanTs(c.input, c.opts);
  const d = differ(withWasm[k], ts, c.label);
  if (d) {
    mismatches++;
    console.log(`FAIL ${c.label}: ${d.slice(0, 200)}`);
  }
});
check(mismatches === 0, "whole readings agree with the module");
console.log(`cases ${cases}, non-empty ${nonEmpty}, mismatches ${mismatches}`);

// the sample plans of plan.check.ts
await wasm.use(bytes);
const { samplePlans } = await import("./plan.check.ts");
{
  const samples = samplePlans(7);
  let sMismatch = 0;
  for (const s of samples) {
    const a = viaModule(s.input);
    await wasm.use(null);
    const b = readPlanTs(s.input);
    await wasm.use(bytes);
    if (differ(a, b, "sample")) sMismatch++;
  }
  check(sMismatch === 0, "sample plans agree");
  console.log(`samples ${samples.length}, mismatches ${sMismatch}`);
}

// timing on a 2,000-line plan
const timed = house(rnd);
const bigSegs: Seg[] = [...timed.segments];
const big: PlanInput = { segments: bigSegs, arcs: timed.arcs, fills: timed.fills, texts: timed.texts };
for (let i = 0; bigSegs.length < 2000; i++) {
  const x = 20000 + i * 40;
  bigSegs.push({ a: P(x, 0), b: P(x, 6000), id: `t${i}a`, className: "" });
  bigSegs.push({ a: P(x + 10, 0), b: P(x + 10, 6000), id: `t${i}b`, className: "" });
}
const timeIt = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let r = 0; r < 3; r++) f();
  return (performance.now() - t0) / 3;
};
await wasm.use(null);
const tsMs = timeIt(() => readPlanTs(big));
await wasm.use(bytes);
const modMs = timeIt(() => wasm.strict(22, [big, {}]));
console.log(`timing, ${bigSegs.length} lines: TS ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
