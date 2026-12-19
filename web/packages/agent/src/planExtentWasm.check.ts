// Checks agent.wasm (the Rust in ../rust/src/plan.rs, operation 19: extentOf) against plan.ts's extentOfTs: the same box
// on seeded made-up inputs: segments, arcs (with and without a radius, with a negative or a non-number one), fills,
// texts, missing lists, null entries, points with non-finite coordinates, and inputs with no points at all. Then times
// the TypeScript against the module on a 2,000-line plan. Run from web/:
//   npx tsx packages/agent/src/planExtentWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure agent.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { extentOf, extentOfTs, type PlanInput } from "./plan.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;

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
const rnd = prng(20261219 + 19);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const pt = (x: number, y: number) => ({ x, y });

/** A coordinate as often as not, with the odd non-finite one. */
const coord = (): number => (rnd() < 0.02 ? pick([Number.NaN, Number.POSITIVE_INFINITY]) : between(-9000, 9000));

function drawing(n: number): PlanInput {
  const segments: NonNullable<PlanInput["segments"]>[number][] = [];
  const arcs: NonNullable<PlanInput["arcs"]>[number][] = [];
  const fills: NonNullable<PlanInput["fills"]>[number][] = [];
  const texts: NonNullable<PlanInput["texts"]>[number][] = [];
  for (let k = 0; k < n; k++) {
    const kind = rnd();
    if (kind < 0.6) segments.push({ id: `s${k}`, a: pt(coord(), coord()), b: pt(coord(), coord()), className: pick(["", "wall", "dim"]) });
    else if (kind < 0.75) arcs.push({ id: `a${k}`, className: "", center: pt(coord(), coord()), radius: rnd() < 0.1 ? pick([-40, 0, Number.NaN]) : between(10, 900), start: 0, sweep: 90 });
    else if (kind < 0.85) fills.push({ id: `f${k}`, className: "", points: Array.from({ length: Math.floor(between(0, 5)) }, () => pt(coord(), coord())) });
    else texts.push({ id: `t${k}`, at: pt(coord(), coord()), text: "x" });
  }
  const input = {} as PlanInput;
  if (rnd() < 0.9) input.segments = segments;
  if (rnd() < 0.7) input.arcs = arcs;
  if (rnd() < 0.5) input.fills = fills;
  if (rnd() < 0.5) input.texts = texts;
  return input;
}

function compare(name: string, raw: unknown): void {
  const input = raw as PlanInput;
  cases++;
  try {
    wasm.strict(19, [input]);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw err;
  }
  const want = extentOfTs(input);
  const got = extentOf(input);
  const d = differ(want, got);
  check(d === "", `${name}: ${d}`);
  if (want.x0 !== 0 || want.x1 !== 0 || want.y0 !== 0 || want.y1 !== 0) nonEmpty++;
}

// ---- made-up inputs ----------------------------------------------------------------------

compare("empty", {} as PlanInput);
compare("no points", { segments: [], arcs: [], fills: [], texts: [] });
compare("null entries", { segments: [null as never, { id: "x", className: "", a: null as never, b: pt(3, 4) }], arcs: [null as never] });
compare("one segment", { segments: [{ id: "a", className: "", a: pt(1, 2), b: pt(3, 4) }] });
compare("arc without radius", { arcs: [{ center: pt(5, 5), radius: undefined as never, start: 0, sweep: 0 }] });
compare("arc with negative radius", { arcs: [{ center: pt(5, 5), radius: -30, start: 0, sweep: 0 }] });
compare("arc with NaN radius", { arcs: [{ center: pt(5, 5), radius: Number.NaN, start: 0, sweep: 0 }] });
compare("arc with string radius", { arcs: [{ center: pt(5, 5), radius: "big" as never, start: 0, sweep: 0 }] });
compare("text only", { texts: [{ at: pt(-0.04, 0.05), text: "hi" }] });
compare("fill only, rounding", { fills: [{ id: "f", points: [pt(0.25, 0.35), pt(1.45, -2.55), pt(2.05, 7.65)] }] });
for (let c = 0; c < 1500; c++) compare(`drawing ${c}`, drawing(Math.floor(rnd() * 30)));

// ---- timing: a 2,000-line plan, the TypeScript against the module (best of three) ----------

const big = { segments: Array.from({ length: 2000 }, (_, k) => ({ id: `s${k}`, a: pt(coord() % 5000, k * 3.3), b: pt(k * 1.7, coord() % 800), className: "" })) } as unknown as PlanInput;
const best = (fn: () => unknown): number => {
  let b = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let r = 0; r < 200; r++) fn();
    b = Math.min(b, (performance.now() - t0) / 200);
  }
  return b;
};
const tsMs = best(() => extentOfTs(big));
const modMs = best(() => extentOf(big));
console.log(`timing, 2,000 segments: extentOf TypeScript ${tsMs.toFixed(4)} ms, module ${modMs.toFixed(4)} ms`);

console.log(`cases ${cases}, with a box ${nonEmpty}, handed ${handed}, ${failures} failures`);
if (failures) process.exit(1);
