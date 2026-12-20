// Checks machine.wasm's knurled thumb nut step (module 21, op 2103: rust/src/nut_shapes.rs's knurled_step) against
// nutShapes.ts's knurledNutStepTs, the same values to the bit, on the DIN 466 sizes, the inch sizes (DIN 466's columns at
// their diameters) and seeded made-up ones: the front and top views, the knurl's detail on and off, beyond on and off, a
// placement at any point and angle, and odd collars and heads. A call the module hands over (NO_WASM: a number that is not
// finite) is counted, not compared. Run from web/:
//   npx tsx packages/machine/src/knurledNutStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { KNURLED_DIN, KNURLED_INCH, knurledNutStep, knurledNutStepTs, type KnurledSize } from "./nutShapes.ts";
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

const VIEWS: ("front" | "top")[] = ["front", "top"];

function run(label: string, s: KnurledSize, view: "front" | "top", detail: boolean, beyond: number | null, at: Pt, angle: number): void {
  compared++;
  const ts = knurledNutStepTs(s, view, detail, beyond, at, angle);
  const mod = knurledNutStep(s, view, detail, beyond, at, angle);
  const raw = wasm.call(2103, [s.knurl, s.thread, s.pitch, s.collar, s.height, s.head, view, detail ? 1 : 0, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    handed++;
    check(same(mod, ts), `${label}: handed-over call differs from the TypeScript`);
    return;
  }
  check(same(mod, ts), `${label} ${view} detail ${detail} beyond ${beyond} at ${at.x},${at.y} angle ${angle}: module differs from TypeScript`);
}

const r = prng(20261223);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
for (const s of [...KNURLED_DIN, ...KNURLED_INCH]) for (const view of VIEWS) for (const detail of [true, false]) for (const beyond of [null, 2.5]) run(`size ${s.id}`, s, view, detail, beyond, { x: 0, y: 0 }, 0);
for (let i = 0; i < 4000; i++) {
  const thread = r() * 40 + 0.5;
  const knurl = r() * 60 + 0.5;
  const height = r() * 50 + 0.05;
  const head = r() < 0.9 ? r() * height : pick([0, height, height * 1.5]);
  const s: KnurledSize = {
    id: "made-up",
    label: "made-up",
    thread,
    pitch: r() * 3 + 0.05,
    knurl,
    collar: r() < 0.9 ? r() * knurl : pick([0, knurl, knurl * 1.5]),
    height,
    head,
  };
  const beyond = r() < 0.5 ? null : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  run("made-up", s, pick(VIEWS), r() < 0.5, beyond, at, angle);
}
const base = KNURLED_DIN[7]!;
for (const bad of [NaN, Infinity]) {
  run("nonfinite at", base, "front", true, null, { x: bad, y: 0 }, 0);
  run("nonfinite angle", base, "front", true, null, { x: 0, y: 0 }, bad);
  run("nonfinite collar", { ...base, collar: bad }, "top", false, 2, { x: 0, y: 0 }, 0);
}

console.log(`${compared} knurled nut steps compared, ${handed} handed to the TypeScript`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
