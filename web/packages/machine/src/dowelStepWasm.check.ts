// Checks machine.wasm's dowel step (module 22, op 2202: rust/src/fastener_step.rs's dowel_step) against pinShapes.ts's
// dowelStepTs, the same values to the bit, on seeded made-up dowel pins of the inch sizes (ASME B18.8.2) and made-up
// ones: the three types (machine, production, unhardened), the three views (side, left and right ends) and an unknown one,
// with and without centre lines, zero, negative, tiny and huge lengths, a placed drawing (any point, any angle), and bad
// input (a missing or non-finite number). A call the module hands over (NO_WASM) is counted, not compared. Then times the
// TypeScript step against the module for a typical pin. Run from web/:
//   npx tsx packages/machine/src/dowelStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { DOWEL_INCH, dowelStep, dowelStepTs, type DowelPin, type DowelSize, type DowelType, type PinSideView, type PinStep } from "./pinShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
const tally = new Map<string, { cases: number; drawn: number; refused: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, drawn: 0, refused: 0, handed: 0 };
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

const TYPES: readonly DowelType[] = ["machine", "production", "unhardened"];
const VIEWS: readonly PinSideView[] = ["side", "left", "right"];

/** A seeded made-up step's arguments: a dowel pin, its view, beyond and a placement. */
function draw(r: () => number): { pin: DowelPin; view: PinSideView; beyond: number | null; at: Pt; angle: number } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  let size: DowelSize;
  if (r() < 0.8) size = pick(DOWEL_INCH);
  else {
    // a made-up size: each dimension scaled from a real one, now and then a silly one
    const base = pick(DOWEL_INCH);
    const k = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : 0.2 + r() * 2;
    size = { ...base, diameter: base.diameter * k, point: base.point * k, crownHeight: base.crownHeight * k };
  }
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 40 - 3;
  const type = pick(TYPES);
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as PinSideView);
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { pin: { type, size, length }, view, beyond, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { pin, view, beyond, at, angle } = args;
  const ts: PinStep = dowelStepTs(pin, view, beyond, at, angle);
  const s = pin.size;
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(2202, [pin.type, s.diameter, s.point, s.crownHeight, pin.length, view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = dowelStep(pin, view, beyond, at, angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20262202);
for (let i = 0; i < 6000; i++) run("dowelStep", draw(r));

// the bad input: a missing or non-finite number goes to the TypeScript (handed) and agrees there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, pin: { ...base.pin, length: bad } });
  run("nonfinite beyond", { ...base, beyond: bad });
}
run("type unknown", { pin: { type: "unknown-type" as DowelType, size: DOWEL_INCH[6]!, length: 1 }, view: "side", beyond: 3, at: { x: 0, y: 0 }, angle: 0 });

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: DowelPin = { type: "machine", size: DOWEL_INCH[6]!, length: 25.4 };
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += dowelStepTs(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += dowelStep(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time dowel step (3/8 in machine, side): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
