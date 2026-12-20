// Checks machine.wasm's hex cap nut step (module 21, op 2101: rust/src/nut_shapes.rs's hex_cap_step) against
// nutShapes.ts's hexCapNutStepTs, the same values to the bit, on the DIN 1587 sizes and seeded made-up ones: the three
// views, beyond on and off, a placement at any point and angle, and very low, very high and zero heads. A call the module
// hands over (NO_WASM: a number that is not finite) is counted, not compared. Run from web/:
//   npx tsx packages/machine/src/hexCapNutStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { HEX_CAP_DIN, hexCapNutStep, hexCapNutStepTs, type CapNutSize } from "./nutShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");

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

const VIEWS = ["front", "side", "top"] as const;

function run(label: string, s: CapNutSize, view: (typeof VIEWS)[number], beyond: number | null, at: Pt, angle: number): void {
  compared++;
  const ts = hexCapNutStepTs(s, view, beyond, at, angle);
  const mod = hexCapNutStep(s, view, beyond, at, angle);
  const raw = wasm.call(2101, [s.dome, s.height, s.hex, s.flats, view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    handed++;
    check(same(mod, ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(mod, ts), `${label} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

const r = prng(20261221);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
// the standard sizes first, every view, with and without centre lines
for (const s of HEX_CAP_DIN) for (const view of VIEWS) for (const beyond of [null, 4.5]) run(`DIN ${s.id}`, s, view, beyond, { x: 0, y: 0 }, 0);
// seeded made-up sizes and placements, now and then a very low or high head, a zero hex or dome
for (let i = 0; i < 4000; i++) {
  const kind = r();
  const dome = kind < 0.85 ? r() * 60 + 0.5 : pick([0, 1e-6, 1e6]);
  const height = r() * 50 + 0.05;
  const hex = kind < 0.9 ? r() * 30 : pick([0, height, height * 2]);
  const s: CapNutSize = { id: "made-up", label: "made-up", dome, height, hex, flats: r() * 60 + 0.5 };
  const beyond = r() < 0.5 ? null : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", s, pick(VIEWS), beyond, at, angle);
}
// the bad input: a number that is not finite goes to the TypeScript
const base = HEX_CAP_DIN[4]!;
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "front", null, { x: 0, y: 0 }, bad);
  run("nonfinite flats", { ...base, flats: bad }, "top", 2, { x: 0, y: 0 }, 0);
}

console.log(`${compared} hex cap nut steps compared, ${handed} handed to the TypeScript`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
