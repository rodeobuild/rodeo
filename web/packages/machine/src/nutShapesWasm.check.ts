// Checks machine.wasm (the Rust in ../rust, module 12: nut_shapes.rs, ops 1201 and 1202) against nutShapes.ts's TypeScript
// bodies (crownedNutTs, knurledNutTs): the same values to the bit, on seeded made-up nuts: the acorn and hex cap sizes
// of the tables and made-up ones, the crown profiles of both (and made-up crowns of any length), every view, the
// knurl with and without its detail, the beyond options, tiny, huge, zero and negative sizes. A call the module hands
// over (strict) is counted, not compared. Then times the TypeScript against the module for a typical nut of each kind.
// Run from web/:
//   npx tsx packages/machine/src/nutShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  ACORN_INCH,
  HEX_CAP_DIN,
  KNURLED_DIN,
  KNURLED_INCH,
  acornNut,
  crownedNut,
  crownedNutTs,
  hexCapNut,
  knurledNut,
  knurledNutTs,
  type CrownStyle,
  type HexView,
  type KnurledSize,
} from "./nutShapes.ts";
import type { FastenerDrawing } from "./rivetShapes.ts";

type CrownedNutValue = ReturnType<typeof hexCapNut>;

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
  return d.outlines.length + d.lines.length + d.circles.length > 0;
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
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function beyondOf(r: () => number): number | null {
  return r() < 0.4 ? null : size(r);
}

const CASES = 900;

// 1201: crownedNut
{
  const name = "crownedNut";
  const r = prng(1201);
  for (let i = 0; i < CASES; i++) {
    const k = r();
    let n: CrownedNutValue;
    if (k < 0.4) {
      n = acornNut(pick(r, ACORN_INCH), pick<CrownStyle>(r, ["low", "high"]));
    } else if (k < 0.7) {
      n = hexCapNut(pick(r, HEX_CAP_DIN));
    } else {
      const len = Math.floor(r() * 12);
      const crown = Array.from({ length: len }, () => ({ x: size(r), y: size(r) }));
      n = { body: { flats: size(r), height: size(r) }, across: size(r), crown, height: size(r) } as CrownedNutValue;
    }
    const view = pick<HexView>(r, ["front", "side", "top"]);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1201, [n.body.flats, n.body.height, n.across, n.height, view, beyond, n.crown.flatMap((q) => [q.x, q.y])]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = crownedNutTs(n, view, beyond);
    const routed = crownedNut(n, view, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, beyond ${beyond}, crown ${n.crown.length})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// 1202: knurledNut
{
  const name = "knurledNut";
  const r = prng(1202);
  for (let i = 0; i < CASES; i++) {
    const s: KnurledSize =
      r() < 0.6
        ? pick(r, [...KNURLED_INCH, ...KNURLED_DIN])
        : ({ id: "made-up", label: "made-up", thread: size(r), pitch: size(r), knurl: size(r, 1e3), collar: size(r), height: size(r), head: size(r) } as KnurledSize);
    const view = pick<"front" | "top">(r, ["front", "top"]);
    const detail = flag(r);
    const beyond = beyondOf(r);
    const row1 = row(name);
    row1.cases++;
    try {
      wasm.strict(1202, [s.knurl, s.thread, s.pitch, s.collar, s.height, s.head, view, detail ? 1 : 0, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    const want = knurledNutTs(s, view, detail, beyond);
    const routed = knurledNut(s, view, detail, beyond);
    if (full(want)) row1.nonEmpty++;
    check(same(routed, want), `${name} case ${i} (${view}, detail ${detail}, beyond ${beyond})`);
  }
  const r1 = row(name);
  console.log(`${name}: ${r1.cases} cases, ${r1.nonEmpty} non-empty, ${r1.handed} handed`);
}

// Timing: a typical nut of each kind, the TypeScript body against the module (per call, best of three).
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
  const n = acornNut(ACORN_INCH[4]!, "high");
  time("crownedNut (acorn, front)", () => crownedNutTs(n, "front", 3), () => crownedNut(n, "front", 3), 20000);
  const h = hexCapNut(HEX_CAP_DIN[5]!);
  time("crownedNut (hex cap, side)", () => crownedNutTs(h, "side", null), () => crownedNut(h, "side", null), 20000);
  const k = KNURLED_INCH[3]!;
  time("knurledNut (front, detail)", () => knurledNutTs(k, "front", true, 2), () => knurledNut(k, "front", true, 2), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
