// Checks machine.wasm's acorn nut step (module 21, op 2102: rust/src/nut_shapes.rs's acorn_step) against nutShapes.ts's
// acornNutStepTs, the same values to the bit, on the SAE J483 sizes (low and high crown) and seeded made-up ones: the three
// views, beyond on and off, a placement at any point and angle, and odd crowns. A call the module hands over (NO_WASM: a
// number that is not finite) is counted, not compared. Run from web/:
//   npx tsx packages/machine/src/acornNutStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { ACORN_INCH, acornNutStep, acornNutStepTs, type AcornSize, type CrownStyle, type HexView } from "./nutShapes.ts";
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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const VIEWS: HexView[] = ["front", "side", "top"];
const STYLES: CrownStyle[] = ["low", "high"];

function run(label: string, s: AcornSize, style: CrownStyle, view: HexView, beyond: number | null, at: Pt, angle: number): void {
  compared++;
  const ts = acornNutStepTs(s, style, view, beyond, at, angle);
  const mod = acornNutStep(s, style, view, beyond, at, angle);
  const c = s[style];
  const raw = wasm.call(2102, [s.flats, s.crown, c.height, c.hex, c.nose, c.body, view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    handed++;
    check(same(mod, ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(mod, ts), `${label} ${style} ${view} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

const r = prng(20261222);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
for (const s of ACORN_INCH) for (const style of STYLES) for (const view of VIEWS) for (const beyond of [null, 3.2]) run(`inch ${s.id}`, s, style, view, beyond, { x: 0, y: 0 }, 0);
for (let i = 0; i < 4000; i++) {
  const flats = r() * 60 + 0.5;
  const crown = r() * 60 + 0.5;
  const height = r() * 50 + 0.05;
  const hex = r() < 0.9 ? r() * height : pick([0, height, height * 1.5]);
  const body = r() * 10 + 0.05;
  const nose = r() < 0.9 ? r() * 8 + 0.01 : pick([0, body, body * 2]);
  const s: AcornSize = {
    id: "made-up",
    label: "made-up",
    flats,
    crown,
    low: { height, hex, nose, body },
    high: { height: height * 1.2, hex, nose, body },
  };
  const beyond = r() < 0.5 ? null : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", s, pick(STYLES), pick(VIEWS), beyond, at, angle);
}
const base = ACORN_INCH[4]!;
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "low", "front", null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "low", "front", null, { x: 0, y: 0 }, bad);
  run("nonfinite crown", { ...base, crown: bad }, "high", "top", 2, { x: 0, y: 0 }, 0);
}

console.log(`${compared} acorn nut steps compared, ${handed} handed to the TypeScript`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
