// The plug-in's old redraw of a wing nut (fasteners.ts before the one-call step) against wingStep, the same values to the
// bit. The old redraw did: wingProblem, wingNut (module op 1701), then drawingParts placed each outline and line with one
// call and each circle's centre likewise, then hiddenParts: the hidden lines cut into dashes (dashPieces, geom) with each
// dash's ends placed, or, with the document's dashed line type in use, each hidden line placed with that line style. This
// check does those steps with the package's own functions and places them the old way, then compares each seeded nut's parts
// with wingStep's, in TypeScript and with machine.wasm in use. fasteners.ts itself does not load under Node (i18n.ts uses
// Vite's import.meta.glob), so its Part mapping is checked by the typecheck and by the browser. Run from web/:
//   npx tsx packages/machine/src/wingStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { dashPieces } from "@rodeo.build/geom/hiddenDashes";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { scaledWing, WING_A, WING_DIN, wingNut, wingProblem, wingProblemCode, wingStep, wingStepTs, type Wing, type WingDashing, type WingForm, type WingView } from "./wingShapes.ts";

let failures = 0;
let compared = 0;
let refused = 0;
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

/** placedTs's formula, as drawingParts' placed calls compute it. */
const placeOld = (points: readonly Pt[], at: Pt, angle: number): Pt[] => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map((p) => ({ x: at.x + p.x * c - p.y * s, y: at.y + p.x * s + p.y * c }));
};

/** The old redraw of one nut: its problem, its drawing, and the parts placed the old way (with the dashes or the dashed line type). */
function oldRedraw(w: Wing, view: WingView, beyond: number | null, at: Pt, angle: number, dashing: WingDashing) {
  if (wingProblem(w)) return null;
  const d = wingNut(w, view, beyond);
  const move = (p: Pt): Pt => placeOld([p], at, angle)[0]!;
  const parts = {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
  };
  if (dashing.dashed) return { ...parts, hidden: d.hidden.map((points) => placeOld(points, at, angle)), dashes: [] as Pt[][] };
  const flat = dashPieces(d.hidden, dashing.dash, dashing.period);
  const dashes: Pt[][] = [];
  for (let i = 0; i < flat.length; i += 4) dashes.push(placeOld([{ x: flat[i]!, y: flat[i + 1]! }, { x: flat[i + 2]!, y: flat[i + 3]! }], at, angle));
  return { ...parts, hidden: [] as Pt[][], dashes };
}

const VIEWS: WingView[] = ["front", "side", "top"];
const FORMS: WingForm[] = ["solid", "hollow", "stamped"];

function compare(label: string, n: number, seed: number): void {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const size = (): number => (r() < 0.6 ? Math.round((2 + r() * 40) * 100) / 100 : Math.round(r() * 8000) / 100 - 10);
  for (let i = 0; i < n; i++) {
    // a table nut (DIN 315 or inch Type A, solid) or a made-up one, in any form, from any view
    const table = r() < 0.5 ? pick(WING_DIN) : pick(WING_A);
    const w: Wing = r() < 0.5 ? { ...table.wing, form: "solid" } : { spread: size(), height: size(), thickness: size(), between: size(), boss: size(), bossHeight: size(), thread: size(), form: pick(FORMS) };
    const view = pick(VIEWS);
    const beyond = r() < 0.4 ? null : 3 * (0.5 + r());
    const at = { x: r() * 200 - 100, y: r() * 200 - 100 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const dashed = r() < 0.2;
    const dashing: WingDashing = { dash: 3 * (0.5 + r()), period: 4.5 * (0.5 + r()), dashed };
    const old = oldRedraw(w, view, beyond, at, angle, dashing);
    const now = wingStep(w, view, beyond, at, angle, dashing);
    const nowTs = wingStepTs(w, view, beyond, at, angle, dashing);
    compared++;
    if (old === null) {
      refused++;
      check(now.status === 1 && nowTs.status === 1 && now.code === wingProblemCode(w), `${label} ${view} ${w.form}: old refused, new did not`);
      continue;
    }
    for (const [who, step] of [["module", now], ["TypeScript", nowTs]] as const) {
      if (step.status !== 0) {
        check(false, `${label} ${who} ${view} ${w.form}: refused where the old redraw drew`);
        continue;
      }
      const tag = `${label} ${who} ${view} ${w.form} dashed ${dashed}`;
      check(same(step.drawing.outlines, old.outlines), `${tag}: outlines`);
      check(same(step.drawing.lines, old.lines), `${tag}: lines`);
      check(same(step.drawing.circles, old.circles), `${tag}: circles`);
      if (dashed) check(same(step.drawing.hidden, old.hidden), `${tag}: hidden lines`);
      else check(same(step.dashes, old.dashes), `${tag}: dashes`);
    }
  }
}

// in TypeScript first, then with machine.wasm in use
compare("TypeScript", 3000, 9101);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
compare("module", 3000, 9102);

// one redraw of each form, the old way (module calls per part) against the one-call step, with the module in use
const typical: [Wing, WingView, number | null][] = [
  [{ ...WING_DIN[3]!.wing, form: "solid" }, "front", 3],
  [scaledWing(WING_A[3]!, "D", "1"), "front", null],
  [{ spread: 40, height: 22, thickness: 6, between: 14, boss: 12, bossHeight: 8, thread: 8, form: "solid" }, "top", 3],
];
for (const [w, view, beyond] of typical) {
  const reps = 3000;
  const dashing: WingDashing = { dash: 3, period: 4.5, dashed: false };
  const at = { x: 10, y: 20 };
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const oldUs = time(() => oldRedraw(w, view, beyond, at, 0.5, dashing)?.outlines.length ?? 0);
  const newUs = time(() => wingStep(w, view, beyond, at, 0.5, dashing).status);
  const tsUs = time(() => wingStepTs(w, view, beyond, at, 0.5, dashing).status);
  console.log(`time redraw (${w.form}, ${view}): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} wing nuts compared against the old redraw (${refused} refused by both)`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
