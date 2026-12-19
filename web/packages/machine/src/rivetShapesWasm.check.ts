// Checks machine.wasm (the Rust in ../rust, module 10: rivet_shapes.rs, ops 1001 and 1002) against rivetShapes.ts's
// TypeScript bodies (rivetTs, tubularRivetTs): the same values to the bit, on seeded made-up rivets: every head type,
// the standard heads and random ones (some fields missing), with and without a second head, both views, the beyond
// options, tiny, huge, zero and negative sizes, every tubular size and form. A call the module hands over (strict) is
// counted, not compared. Then times the TypeScript against the module for a typical rivet of each kind. Run from web/:
//   npx tsx packages/machine/src/rivetShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  dinHead,
  largeHead,
  rivet,
  rivetTs,
  smallHead,
  tubularRivet,
  tubularRivetTs,
  TUBULAR_DIN,
  type FastenerDrawing,
  type Head,
  type HeadType,
  type Rivet,
  type RivetView,
  type TubularRivet,
  type TubularView,
} from "./rivetShapes.ts";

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

/** Whether a drawing has anything in it. */
function full(d: FastenerDrawing): boolean {
  return d.outlines.length + d.lines.length + d.circles.length + d.arcs.length + d.hidden.length > 0;
}

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return 1e5 * (1 + r());
  return Math.round(r() * 8000) / 100;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

const TYPES: readonly HeadType[] = ["button", "highbutton", "cone", "pan", "smallpan", "flat", "truss", "countersunk", "oval", "round", "flatround", "mushroom"];

/** A head: a standard one now and then, else a made-up one (complete, or with fields missing). */
function head(r: () => number, d: number): Head {
  const type = pick(r, TYPES);
  const k = r();
  if (k < 0.1) return largeHead(type, Math.abs(d) || 1);
  if (k < 0.15) return smallHead(type, Math.abs(d) || 1);
  if (k < 0.2) {
    const dh = dinHead(pick(r, ["round", "countersunk", "mushroom", "flatround"] as const), pick(r, [1, 1.6, 2, 3, 4, 5, 6, 8]));
    if (dh) return dh;
  }
  const complete = r() < 0.7;
  const h: Head = {
    type,
    across: size(r),
    height: size(r),
    radius: complete || r() < 0.7 ? size(r) : undefined,
    top: complete || r() < 0.7 ? size(r) : undefined,
    small: complete || r() < 0.7 ? size(r) : undefined,
    rise: complete || r() < 0.7 ? size(r) : undefined,
  };
  return h;
}

/** The arguments machine.wasm takes for a head: type, across, height, then radius, top, small, rise (null when absent). */
function headArgs(h: Head | null): unknown[] {
  if (h === null) return ["", 0, 0, null, null, null, null];
  return [h.type, h.across, h.height, h.radius ?? null, h.top ?? null, h.small ?? null, h.rise ?? null];
}

const CASES = 900;

// 1001: rivet
{
  const name = "rivet";
  const r = prng(1001);
  for (let i = 0; i < CASES; i++) {
    const d = size(r);
    const rv: Rivet = {
      diameter: d,
      length: size(r),
      head: head(r, d),
      second: r() < 0.3 ? head(r, d) : null,
    };
    const view: RivetView = flag(r) ? "front" : "top";
    const beyond = r() < 0.4 ? null : size(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1001, [rv.diameter, rv.length, view, beyond, rv.second ? 1 : 0, ...headArgs(rv.head), ...headArgs(rv.second)]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = rivetTs(rv, view, beyond);
    const routed = rivet(rv, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, second ${rv.second !== null}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1002: tubularRivet
{
  const name = "tubularRivet";
  const r = prng(1002);
  for (let i = 0; i < CASES; i++) {
    const sized = r() < 0.5;
    const s = sized
      ? pick(r, TUBULAR_DIN)
      : { id: "made-up", outside: size(r), flange: size(r), wall: size(r), height: size(r) };
    const t: TubularRivet = { size: s as TubularRivet["size"], length: size(r), form: flag(r) ? "a" : "b", uncompressed: flag(r) };
    const view: TubularView = flag(r) ? "side" : "top";
    const beyond = r() < 0.4 ? null : size(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1002, [s.outside, s.flange, s.wall, s.height, t.length, t.form, t.uncompressed ? 1 : 0, view, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = tubularRivetTs(t, view, beyond);
    const routed = tubularRivet(t, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, form ${t.form}, uncompressed ${t.uncompressed}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical part of each kind, the TypeScript body against the module (per call, best of three).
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
  const rv: Rivet = { diameter: 6, length: 14, head: { type: "countersunk", across: 10.86, height: 2.43 }, second: null };
  time("rivet (countersunk, front, 6 mm)", () => rivetTs(rv, "front", 4), () => rivet(rv, "front", 4), 20000);
  const rb: Rivet = { diameter: 5, length: 20, head: { type: "round", across: 9.0, height: 3.0 }, second: { type: "round", across: 9.0, height: 3.0 } };
  time("rivet (two round heads, front, 5 mm)", () => rivetTs(rb, "front", null), () => rivet(rb, "front", null), 20000);
  const tr: TubularRivet = { size: TUBULAR_DIN[12]!, length: 9, form: "b", uncompressed: true };
  time("tubularRivet (form b, side)", () => tubularRivetTs(tr, "side", 3), () => tubularRivet(tr, "side", 3), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
