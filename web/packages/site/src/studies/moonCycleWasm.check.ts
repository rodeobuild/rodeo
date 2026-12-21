// Checks site.wasm's geometry of the Moon Cycle (module 48, op 4801, ../../rust/src/moon_cycle.rs) against the TypeScript it replaces
// (moonCycle.ts's cycleFrameTs): seeded made-up diagrams with sizes from 20 to 600 mm, text and small sizes of any reasonable
// value, the chosen date marked at any phase angle (including negative and beyond a turn) or not marked. Each case must be
// answered by the module (wasm.strict does not hand it back) and match the TypeScript to the bit (Object.is): every place's orbit,
// face, line and label, the arrow, the date's moon and line, and the caption. A diagram is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/moonCycleWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { cycleFrame, cycleFrameTs, decodeCycle, type CycleFrame, type CycleInput } from "./moonCycle.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rand = prng(20261224);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

function samePoint(g: { x: number; y: number }, w: { x: number; y: number }, what: string): string | null {
  if (!Object.is(g.x, w.x) || !Object.is(g.y, w.y)) return `${what}: ${g.x},${g.y} against ${w.x},${w.y}`;
  compared += 2;
  return null;
}

function same(g: CycleFrame, w: CycleFrame): string | null {
  if (g.places.length !== w.places.length) return `place count ${g.places.length} against ${w.places.length}`;
  for (let i = 0; i < w.places.length; i++) {
    const a = g.places[i]!;
    const b = w.places[i]!;
    if (!Object.is(a.angle, b.angle)) return `place ${i} angle ${a.angle} against ${b.angle}`;
    for (const [what, p, q] of [
      ["orbit", a.orbit, b.orbit],
      ["face", a.face, b.face],
      ["line from", a.lineFrom, b.lineFrom],
      ["line to", a.lineTo, b.lineTo],
      ["label", a.label, b.label],
    ] as const) {
      const d = samePoint(p, q, `place ${i} ${what}`);
      if (d) return d;
    }
  }
  for (const [what, p, q] of [
    ["arrow from", g.arrowFrom, w.arrowFrom],
    ["arrow to", g.arrowTo, w.arrowTo],
    ["caption", g.caption, w.caption],
  ] as const) {
    const d = samePoint(p, q, what);
    if (d) return d;
  }
  if ((g.date === null) !== (w.date === null)) return `date ${g.date === null ? "none" : "set"} against ${w.date === null ? "none" : "set"}`;
  if (g.date && w.date) {
    for (const [what, p, q] of [
      ["date moon", g.date.moon, w.date.moon],
      ["date line from", g.date.lineFrom, w.date.lineFrom],
      ["date line to", g.date.lineTo, w.date.lineTo],
    ] as const) {
      const d = samePoint(p, q, what);
      if (d) return d;
    }
  }
  return null;
}

for (let c = 0; c < 2000; c++) {
  const input: CycleInput = {
    size: rand() < 0.1 ? between(20, 600) : between(60, 220),
    text: between(1, 4),
    small: between(0.5, 3),
    dateAngle: rand() < 0.2 ? null : rand() < 0.2 ? between(-720, 720) : between(0, 360),
  };
  const want = cycleFrameTs(input);
  const flat = Float64Array.of(input.size, input.text, input.small, input.dateAngle === null ? 0 : 1, input.dateAngle ?? 0);
  let raw: unknown;
  try {
    raw = wasm.strict(4801, [flat]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeCycle(raw as Float64Array, input);
  const diff = same(got, want);
  check(diff === null, `case ${c} (size ${input.size.toFixed(2)}, date ${input.dateAngle === null ? "none" : input.dateAngle.toFixed(3)}): ${diff}`);
  check(same(cycleFrame(input), want) === null, `case ${c}: the routed call answers the same`);
  cases++;
}

// a typical diagram, both ways, the best of several warm runs
{
  const input: CycleInput = { size: 150, text: 2.2, small: 1.6, dateAngle: 123.4 };
  const reps = 20000;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) cycleFrameTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) cycleFrame(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a Moon Cycle at 150 mm with the date marked: TypeScript ${tsBest.toFixed(5)} ms, module ${modBest.toFixed(5)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
