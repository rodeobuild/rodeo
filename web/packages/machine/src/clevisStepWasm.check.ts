// Checks machine.wasm's clevis step (module 11, op 1106: rust/src/pin_shapes.rs's clevis_step) against pinShapes.ts's
// clevisStepTs, the same values to the bit, on seeded made-up clevis pins of the inch (ASME B18.8.1) and metric (ISO 2341)
// sizes and made-up ones: the three head styles (chamfered, rounded, headless), with and without the split pin holes, all
// four views, the beyond options, zero, negative, tiny and huge lengths, a placed drawing (any point, any angle), and bad
// input (a missing or non-finite number, an unknown word). A call the module hands over (NO_WASM) is counted, not
// compared. Then times the TypeScript step against the module for a typical pin. Run from web/:
//   npx tsx packages/machine/src/clevisStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { CLEVIS_INCH, CLEVIS_METRIC, clevisStep, clevisStepTs, type ClevisHead, type ClevisPin, type ClevisSize, type ClevisStep, type ClevisView } from "./pinShapes.ts";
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

const HEADS: readonly ClevisHead[] = ["chamfered", "rounded", "headless"];
const VIEWS: readonly ClevisView[] = ["top", "side", "head", "body"];
const SIZES: readonly ClevisSize[] = [...CLEVIS_INCH, ...CLEVIS_METRIC];

/** A seeded made-up step's arguments: a clevis pin, its view, beyond and a placement. */
function draw(r: () => number): { pin: ClevisPin; view: ClevisView; beyond: number | null; at: Pt; angle: number } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const kind = r();
  let size: ClevisSize;
  if (kind < 0.8) size = pick(SIZES);
  else {
    // a made-up size: each dimension scaled from a real one, now and then a silly one
    const base = pick(SIZES);
    const k = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : 0.2 + r() * 2;
    size = { ...base, diameter: base.diameter * k, head: base.head * k, headHeight: base.headHeight * k, headChamfer: base.headChamfer * k, hole: base.hole * k, holeFromEnd: base.holeFromEnd * k, pointLength: base.pointLength * k, pointDepth: base.pointDepth * k };
  }
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 120 - 5;
  const head = pick(HEADS);
  const holes = r() < 0.6;
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as ClevisView);
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { pin: { size, length, head, holes }, view, beyond, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { pin, view, beyond, at, angle } = args;
  const ts: ClevisStep = clevisStepTs(pin, view, beyond, at, angle);
  const s = pin.size;
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(1106, [s.diameter, s.head, s.headHeight, s.headChamfer, s.hole, s.holeFromEnd, s.pointLength, s.pointDepth, pin.length, pin.head, pin.holes ? 1 : 0, view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = clevisStep(pin, view, beyond, at, angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20261221);
for (let i = 0; i < 6000; i++) run("clevisStep", draw(r));

// the bad input: a missing or non-finite number, and an unknown head word, go to the TypeScript (handed) and agree there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, pin: { ...base.pin, length: bad } });
  run("nonfinite beyond", { ...base, beyond: bad });
}
for (const head of ["chamfered", "unknown-head"] as ClevisHead[]) {
  run(`head ${head}`, { pin: { size: CLEVIS_METRIC[5]!, length: 30, head, holes: true }, view: "top", beyond: 3, at: { x: 0, y: 0 }, angle: 0 });
}

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: ClevisPin = { size: CLEVIS_METRIC[5]!, length: 30, head: "chamfered", holes: true };
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += clevisStepTs(typical, "top", 3, { x: 5, y: 5 }, 0.5).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += clevisStep(typical, "top", 3, { x: 5, y: 5 }, 0.5).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time clevis step (metric 10 mm, top): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
