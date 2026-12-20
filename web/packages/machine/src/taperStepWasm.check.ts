// Checks machine.wasm's taper step (module 22, op 2204: rust/src/fastener_step.rs's taper_step) against pinShapes.ts's
// taperStepTs, the same values to the bit, on seeded taper pins: the inch sizes (ASME B18.8.2, inchTaper), the ISO 2339 / DIN 1
// sizes (dinTaper) and made-up ones (any large and small end, the domes given as they come), with the two views (side, and
// end on) and an unknown one, with and without centre lines, zero, negative, tiny and huge lengths (the ones shorter than the
// crowned ends are refused), a placed drawing (any point, any angle), and bad input (a missing or non-finite number). A call
// the module hands over (NO_WASM) is counted, not compared. Then times the TypeScript step against the module for a typical
// pin. Run from web/:
//   npx tsx packages/machine/src/taperStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { dinTaper, inchTaper, TAPER_DIN, TAPER_INCH, taperStep, taperStepTs, type PinSideView, type PinStep, type TaperPin } from "./pinShapes.ts";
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

const VIEWS: readonly PinSideView[] = ["side", "left", "right"];

/** A seeded made-up step's arguments: a taper pin (made from a real size, or made up), its view, beyond and a placement. */
function draw(r: () => number): { pin: TaperPin; view: PinSideView; beyond: number | null; at: Pt; angle: number } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const kind = r();
  let pin: TaperPin;
  if (kind < 0.4) {
    const s = pick(TAPER_INCH);
    pin = inchTaper(s.large, r() * 8 - 0.5);
  } else if (kind < 0.8) {
    const s = pick(TAPER_DIN);
    pin = dinTaper(s.diameter, s.a, r() < 0.1 ? 0 : r() * (s.max - s.min + 20) + s.min - 10);
  } else {
    // made up: a large end, a small end (sometimes too small or too large), the domes, a length; now and then a silly one
    const large = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : r() * 30;
    const small = r() < 0.2 ? pick([0, large / 2, large]) : large * (0.4 + r() * 0.6);
    const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 60 - 3;
    pin = { large, small, length, domes: [large * (0.2 + r() * 2), small * (0.2 + r() * 2)] };
  }
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as PinSideView);
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { pin, view, beyond, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { pin, view, beyond, at, angle } = args;
  const ts: PinStep = taperStepTs(pin, view, beyond, at, angle);
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(2204, [pin.large, pin.small, pin.length, pin.domes[0], pin.domes[1], view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = taperStep(pin, view, beyond, at, angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20262204);
for (let i = 0; i < 6000; i++) run("taperStep", draw(r));

// the bad input: a missing or non-finite number goes to the TypeScript (handed) and agrees there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, pin: { ...base.pin, length: bad } });
  run("nonfinite beyond", { ...base, beyond: bad });
}
run("view unknown", { pin: inchTaper(0.25, 2), view: "unknown" as PinSideView, beyond: 3, at: { x: 0, y: 0 }, angle: 0 });

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: TaperPin = inchTaper(0.25, 2);
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += taperStepTs(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += taperStep(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time taper step (1/4 in inch taper, side): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
