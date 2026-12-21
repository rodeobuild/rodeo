// Checks penFlags (vwx op 1247, attrs_fields.rs) against the per-object answers the renderer used before the batch:
// drawsPenTs on the attributes a shape draws with and on the object's own, and fillPatternBitsTs on its pattern. Made-up
// layer passes of many objects: no attributes, attributes with a style override, line styles and weights at the edges
// (0, -0, negative, NaN, fractions), patterns 35, 34, 2, 0 and NaN. Then the time: 20,000 records per pass, the batch
// against the TypeScript loop and against the old one-crossing-per-object route (op 1240 per object).
// Run from web/: node --expose-gc --import tsx packages/vwx/src/penFlagsWasm.check.ts </dev/null (PEN_ROUNDS, default 200 passes.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { drawsPenTs, fillPatternBitsTs, PATTERN_BITS, PEN_PLAN, PEN_ROW, PEN_SHAPE, penFlags, penFlagsTs, writePenRow } from "./attrs.ts";
import type { Attributes } from "./types.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const PASSES = Number(process.env.PEN_ROUNDS ?? 200);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { objects: 0, withAttrs: 0, handedOver: 0, shapeHidden: 0, planHidden: 0, bitsKnown: 0 };

const rnd = rng(0x9e4f);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const NUMS = [0, -0, 1, 2, 3, 35, 34, -1, 255, 1.5, Number.NaN, -2, 0.5];
const num = (): number => (rnd() < 0.8 ? Math.floor(rnd() * 8) - 1 : pick(NUMS));
const weight = (): number => (rnd() < 0.8 ? Math.floor(rnd() * 40) : pick([0, -0, -3, 0.5, Number.NaN, 255]));
const pattern = (): number => (rnd() < 0.5 ? pick([35, 35, 34, 2, 1, 0]) : pick(NUMS));

function attrs(): Attributes {
  return {
    lineStyle: num(),
    lineWeight: weight(),
    fillPattern: pattern(),
    fillFore: 0,
    fillBack: 0,
    penFore: 0,
    penBack: 0,
    fillOpacity: 100,
    penOpacity: 100,
  } as Attributes;
}

/** The answer the renderer took per object before the batch: the same TypeScript functions, object by object. */
function wantOf(eff: Attributes | null | undefined, raw: Attributes | null | undefined): number {
  let f = 0;
  if (!eff) f |= PEN_SHAPE;
  else {
    if (drawsPenTs(eff)) f |= PEN_SHAPE;
    if (fillPatternBitsTs(eff.fillPattern) !== null) f |= PATTERN_BITS;
  }
  if (drawsPenTs(raw)) f |= PEN_PLAN;
  return f;
}

for (let pass = 0; pass < PASSES; pass++) {
  const n = pass === 0 ? 0 : pass === 1 ? 1 : 1 + Math.floor(rnd() * 300);
  const rows = new Float64Array(n * PEN_ROW);
  const effs: (Attributes | null | undefined)[] = [];
  const raws: (Attributes | null | undefined)[] = [];
  const want = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = rnd();
    const raw: Attributes | null | undefined = x < 0.05 ? null : x < 0.08 ? undefined : attrs();
    // a style override replaces the line style and the pattern of what the shape draws with
    const style = raw && rnd() < 0.3 ? { fillPattern: rnd() < 0.7 ? pattern() : undefined, lineStyle: rnd() < 0.7 ? num() : undefined } : null;
    const eff: Attributes | null | undefined = raw && style
      ? ({ ...raw, fillPattern: style.fillPattern ?? raw.fillPattern, lineStyle: style.lineStyle ?? raw.lineStyle } as Attributes)
      : raw;
    writePenRow(rows, i, eff, raw);
    effs.push(eff);
    raws.push(raw);
    want[i] = wantOf(eff, raw);
    counts.objects++;
    if (raw) counts.withAttrs++;
    if (!(want[i] & PEN_SHAPE)) counts.shapeHidden++;
    if (!(want[i] & PEN_PLAN)) counts.planHidden++;
    if (want[i] & PATTERN_BITS) counts.bitsKnown++;
  }
  let got: unknown;
  try {
    got = wasm.strict(1247, [rows]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else fail(`pass ${pass}: the module threw (${(e as Error).message})`);
    continue;
  }
  const d = differ(Array.from(got as Uint8Array), Array.from(want));
  if (d) fail(`pass ${pass} (${n} objects): module ${d}`);
  const d2 = differ(Array.from(penFlagsTs(rows)), Array.from(want));
  if (d2) fail(`pass ${pass} (${n} objects): penFlagsTs ${d2}`);
  const d3 = differ(Array.from(penFlags(rows)), Array.from(want));
  if (d3) fail(`pass ${pass} (${n} objects): penFlags ${d3}`);
}

// The edges, every pattern and line style alone, and no attributes at all.
for (const p of [...NUMS, 1, 2, 34, 35, 36]) {
  const a = { ...attrs(), fillPattern: p } as Attributes;
  const rows = new Float64Array(PEN_ROW);
  writePenRow(rows, 0, a, a);
  const w = new Uint8Array([wantOf(a, a)]);
  const g = wasm.strict(1247, [rows]) as Uint8Array;
  if (differ(Array.from(g), Array.from(w))) fail(`pattern ${p}`);
}
for (const ls of NUMS) {
  for (const lw of [0, -0, 1, -1, Number.NaN, 0.5]) {
    const a = { ...attrs(), lineStyle: ls, lineWeight: lw } as Attributes;
    const rows = new Float64Array(PEN_ROW);
    writePenRow(rows, 0, a, null);
    const g = wasm.strict(1247, [rows]) as Uint8Array;
    if (differ(Array.from(g), Array.from(new Uint8Array([wantOf(a, null)])))) fail(`line style ${ls} weight ${lw}`);
  }
}
counts.objects += 0;

if (shown.length) console.log(shown.join("\n"));
console.log(
  `penFlagsWasm: ${counts.objects} objects in ${PASSES} passes compared with the module (${counts.withAttrs} with attributes, ` +
    `${counts.shapeHidden} shape pens off, ${counts.planHidden} plan pens off, ${counts.bitsKnown} with known bits), ${counts.handedOver} handed over`,
);
if (failures) {
  console.log(`penFlagsWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("penFlagsWasm: all match");
}

// Timing: one layer pass of 20,000 records, warm.
{
  const N = 20000;
  const rows = new Float64Array(N * PEN_ROW);
  const raws: (Attributes | null)[] = [];
  for (let i = 0; i < N; i++) {
    const raw = rnd() < 0.02 ? null : attrs();
    raws.push(raw);
    writePenRow(rows, i, raw, raw);
  }
  const reps = 30;
  const run = (label: string, f: () => unknown): void => {
    for (let i = 0; i < 3; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) f();
    console.log(`  ${label}: ${((performance.now() - t0) / reps).toFixed(3)} ms per pass of ${N}`);
  };
  run("drawsPen and fillPatternBits per object, TypeScript", () => {
    let s = 0;
    for (const a of raws) {
      if (drawsPenTs(a)) s++;
      if (a && a.fillPattern > 1 && fillPatternBitsTs(a.fillPattern)) s++;
    }
    return s;
  });
  run("drawsPen per object, one crossing each (op 1240, the old route)", () => {
    let s = 0;
    for (const a of raws) if (wasm.call(1240, [a])) s++;
    return s;
  });
  run("penFlags batch on prebuilt rows (module)", () => penFlags(rows));
  run("writePenRow for each object, then penFlags (what the renderer does per pass)", () => {
    for (let i = 0; i < N; i++) writePenRow(rows, i, raws[i], raws[i]);
    return penFlags(rows);
  });
}
