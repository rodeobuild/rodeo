// Checks building.wasm (rust/src/picture_svg.rs, module 34: op 3401 planSvg, op 3402 solidsSvg) against planSvgTs and
// solidsSvgTs (pictureSvg.ts), and both against main's frozen picture.ts (pictureSvgMain.ref.ts, check-only), to the bit:
// the same text, byte for byte. Seeded made-up plans: lines, polygons open and closed, polylines with hidden edges, arcs
// (circles, partial sweeps either way, past 180 degrees), text (every alignment, angles 0, 30, NaN, text with & < > and
// wide characters), pens null, undefined and empty, fills null, empty and set, opacities left out or set, weights left out,
// coordinates past the picture and NaN, plans empty and with only shapes not drawn. Seeded made-up solids: triangles,
// quads, flat and bent faces, degenerate and short faces, colours valid and not (red, #zzzzzz), opacities left out, clear
// and solid, all five views, widths 1 to 1,200 and fractional. The routed exports run strictly, so a trap or a hand-off
// throws; every routed case must reach the module. Then it times both bodies on a 200-face solid and a 40-item plan.
// Run from web/:
//   npx tsx packages/building/src/pictureSvgWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { planSvg, planSvgTs, solidsSvg, solidsSvgTs, type SolidView, type ViewName } from "./pictureSvg.ts";
import type { PlanItem } from "./kit.ts";
import * as main from "./pictureSvgMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "building.wasm starts");
console.log(`building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 3401 || op === 3402) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

const PENS = [undefined, null, "#000000", "#ff0000", "", "#12ab90"];
const FILLS = [undefined, null, "", "#00ff00", "#abcdef"];
const TEXTS = ["Plan", "A & B < C > D", "Ünïcode ✓", "", "Door 1", "x"];
function coord(): number {
  const roll = rnd();
  if (roll < 0.04) return NaN;
  if (roll < 0.08) return int(-50000, 50000);
  return rnd() * 4000 - 1500;
}
function pt(): { x: number; y: number } {
  return { x: coord(), y: coord() };
}
function pts(lo: number, hi: number): { x: number; y: number }[] {
  return Array.from({ length: int(lo, hi) }, pt);
}

/** One plan item of any kind, with pens, fills, weights and opacities left out or set. */
function planItem(): PlanItem {
  const pen = pick(PENS);
  const fill = pick(FILLS);
  const weight = rnd() < 0.3 ? undefined : pick([0.09, 0.18, 0.25, 0.5, 1, 0.001]);
  const opacity = rnd() < 0.5 ? undefined : pick([0, 0.25, 0.5, 1]);
  const roll = int(0, 9);
  let shape: PlanItem["shape"];
  if (roll === 0) shape = { kind: "line", a: pt(), b: pt() };
  else if (roll === 1 || roll === 2) shape = { kind: "polygon", points: pts(0, 6), closed: rnd() < 0.6 };
  else if (roll === 3) {
    const n = int(0, 7);
    const hidden = rnd() < 0.5 ? undefined : Array.from({ length: int(0, 4) }, () => int(-1, n + 1));
    shape = { kind: "polyline", points: pts(0, 7), closed: rnd() < 0.2, hidden };
  } else if (roll === 4 || roll === 5) {
    const sweep = pick([360, -360, 90, -90, 270, -270, 180, 45, 360 + 30, 0]);
    shape = { kind: "arc", center: pt(), radius: pick([0, 50, 400, 1200, coord()]), startAngle: int(-180, 360), sweepAngle: sweep };
  } else if (roll === 6 || roll === 7) {
    shape = {
      kind: "text",
      at: pt(),
      text: pick(TEXTS),
      height: pick([60, 120, 250.5, 0]),
      hAlign: pick([undefined, 1, 2, 3]),
      angle: pick([undefined, 0, 30, -45, NaN]),
    };
  } else {
    // a kind the picture does not draw: it adds nothing
    shape = { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 100, ...{} } as PlanItem["shape"];
  }
  return { shape, pen, fill, weight, opacity } as PlanItem;
}

function plan(): PlanItem[] {
  const n = rnd() < 0.05 ? 0 : int(1, 24);
  return Array.from({ length: n }, planItem);
}

function sameText(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a === b;
}

const TITLES = ["Plan", "Front & back", "<Plan>", "", "Stairs (1:50)"];
const WIDTHS = [900, 1, 320, 1200, 77.5, 10];

// ---- 1,000 plans: the module against the TypeScript and main's frozen copy --------------------------------------------
let planCompared = 0;
let planEmpty = 0;
for (let k = 0; k < 1000; k++) {
  const items = plan();
  const title = pick(TITLES);
  const width = pick(WIDTHS);
  const want = planSvgTs(items, title, width);
  const main0 = main.planSvg(items, title, width);
  const before = calls(3401);
  const got = planSvg(items, title, width);
  check(calls(3401) === before + 1, `planSvg case ${k} reached the module`);
  check(sameText(got, want), `planSvg case ${k} (${items.length} items, width ${width}) matches the TypeScript`);
  check(sameText(want, main0), `planSvg case ${k} (${items.length} items, width ${width}) matches main's copy`);
  if (items.length === 0) planEmpty++;
  planCompared++;
}
console.log(`planSvg: ${planCompared} compared (${planEmpty} empty)`);
check(planCompared >= 1000, "planSvg has at least 1,000 compared cases");

// ---- 1,000 solids: parts of faces, seen from each view --------------------------------------------------------------
const COLORS = ["#b9b9b4", "#ff0000", "#00ff00", "#abcdef", "red", "#zzzzzz", "#000000", "#ffffff"];
const VIEWS: ViewName[] = ["corner", "back", "front", "side", "top"];
function face(): number[] {
  const kind = int(0, 9);
  const c = () => [rnd() * 2000 - 500, rnd() * 2000 - 500, rnd() * 3000 - 200];
  if (kind === 0) return [...c(), ...c(), ...c()];
  if (kind === 1) return [...c(), ...c(), ...c(), ...c()];
  if (kind === 2) return [0, 0, 0, 1000, 0, 0, 1000, 800, 0, 0, 800, 0];
  if (kind === 3) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (kind === 4) return [1, 2, 3, 4];
  if (kind === 5) return Array.from({ length: int(0, 12) }, () => rnd() * 100);
  if (kind === 6) return [0, 0, 0, 500, 0, 0, 500, 0, 700, 0, 0, 700];
  return Array.from({ length: 3 * int(3, 7) }, () => (rnd() < 0.05 ? NaN : rnd() * 1000));
}
function solidParts(): SolidView[] {
  const n = rnd() < 0.05 ? 0 : int(1, 6);
  return Array.from({ length: n }, () => ({
    color: pick(COLORS),
    opacity: rnd() < 0.5 ? undefined : pick([0.3, 0.5, 1, 0]),
    faces: Array.from({ length: int(0, 14) }, face),
  }));
}
let solidCompared = 0;
let solidEmpty = 0;
for (let k = 0; k < 1000; k++) {
  const parts = solidParts();
  const view = pick(VIEWS);
  const width = pick(WIDTHS);
  const want = solidsSvgTs(parts, view, width);
  // main's copy takes the parts' materials by label: each part gets its own label, and the table holds its colour and opacity
  main.mats.clear();
  const built = { solids: parts.map((p, i) => {
    const label = `m${i}`;
    main.mats.set(label, { color: p.color, opacity: p.opacity });
    return { material: label, faces: p.faces as number[][] };
  }) };
  const main0 = main.solidsSvg(built, view, width);
  const before = calls(3402);
  const got = solidsSvg(parts, view, width);
  check(calls(3402) === before + 1, `solidsSvg case ${k} reached the module`);
  check(sameText(got, want), `solidsSvg case ${k} (${parts.length} parts, ${view}, width ${width}) matches the TypeScript`);
  check(sameText(want, main0), `solidsSvg case ${k} (${parts.length} parts, ${view}, width ${width}) matches main's copy`);
  if (parts.length === 0) solidEmpty++;
  solidCompared++;
}
console.log(`solidsSvg: ${solidCompared} compared (${solidEmpty} empty)`);
check(solidCompared >= 1000, "solidsSvg has at least 1,000 compared cases");

// ---- timing: a 200-face solid and a 40-item plan, best of three ---------------------------------------------------
const bigParts: SolidView[] = [{ color: "#b9b9b4", opacity: 1, faces: Array.from({ length: 200 }, face) }];
const bigPlan: PlanItem[] = Array.from({ length: 40 }, planItem);
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20);
  }
  return best;
}
const solidTs = time(() => solidsSvgTs(bigParts, "corner", 900));
const solidWasm = time(() => solidsSvg(bigParts, "corner", 900));
const planTs = time(() => planSvgTs(bigPlan, "Plan", 900));
const planWasm = time(() => planSvg(bigPlan, "Plan", 900));
console.log(`solidsSvg 200 faces: TypeScript ${solidTs.toFixed(3)} ms, module ${solidWasm.toFixed(3)} ms (best of three, mean of 20)`);
console.log(`planSvg 40 items: TypeScript ${planTs.toFixed(3)} ms, module ${planWasm.toFixed(3)} ms (best of three, mean of 20)`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
