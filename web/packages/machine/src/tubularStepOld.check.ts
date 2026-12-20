// The plug-in's old redraw of a tubular rivet set (fasteners.ts before the one-call step) against tubularStep, the same values
// to the bit. The old redraw did: tubularProblem, tubularRivet (module op 1002), then drawingParts placed each outline and line
// with one call and each circle's centre likewise, and its hidden lines dashed with geom's dashPieces (or kept whole in the
// document's dashed line type). This check does those steps with the package's own functions (rivetShapes.ts and machine.wasm)
// and places them the old way, then compares each seeded set's parts with tubularStep's, in TypeScript and with machine.wasm in
// use. fasteners.ts itself does not load under Node, so its Part mapping is checked by the typecheck and by the browser. Run
// from web/:
//   npx tsx packages/machine/src/tubularStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { dashPieces } from "@rodeo.build/geom/hiddenDashes";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { TUBULAR_DIN, tubularProblem, tubularRivet, tubularRivetTs, tubularStep, tubularStepTs, type TubularDashing, type TubularForm, type TubularRivet, type TubularView } from "./rivetShapes.ts";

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

/** The old redraw of one tubular set: its problem, drawing and placement as fasteners.ts built them before the one-call step. */
function oldRedraw(t: TubularRivet, view: TubularView, beyond: number | null, at: Pt, angle: number, dashing: TubularDashing, drawn: typeof tubularRivet) {
  if (tubularProblem(t)) return null;
  const d = drawn(t, view, beyond);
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

const FORMS: readonly TubularForm[] = ["a", "b"];
const VIEWS: readonly TubularView[] = ["side", "top"];

async function compare(label: string, n: number, seed: number, drawn: typeof tubularRivet, now: (t: TubularRivet, v: TubularView, b: number | null, a: Pt, g: number, d: TubularDashing) => ReturnType<typeof tubularStep>): Promise<void> {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  for (let i = 0; i < n; i++) {
    const size = pick(TUBULAR_DIN);
    const form = pick(FORMS);
    const uncompressed = r() < 0.6;
    // lengths up to 40 mm, some under the setting allowance (refused by both)
    const length = r() < 0.1 ? 0 : r() * 40 + 0.5;
    const t: TubularRivet = { size, length, form, uncompressed };
    const view = pick(VIEWS);
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 200 - 100, y: r() * 200 - 100 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const dash = 1 + r() * 6;
    const dashing: TubularDashing = { dash, period: dash + r() * 4, dashed: r() < 0.2 };
    const old = oldRedraw(t, view, beyond, at, angle, dashing, drawn);
    const got = now(t, view, beyond, at, angle, dashing);
    const tag = `${label} ${size.id ?? size.outside} ${form} ${view}`;
    compared++;
    if (old === null) {
      refused++;
      check(got.status === 1, `${tag}: old refused, new drew`);
      continue;
    }
    // the step's hidden lines are drawn only in the dashed line type; otherwise its dashes are the lines drawn
    const parts = got.status === 0 ? { outlines: got.drawing.outlines, lines: got.drawing.lines, circles: got.drawing.circles, hidden: dashing.dashed ? got.drawing.hidden : [], dashes: dashing.dashed ? [] : got.dashes } : null;
    check(parts !== null && same(parts, { outlines: old.outlines, lines: old.lines, circles: old.circles, hidden: old.hidden, dashes: old.dashes }), `${tag}: the step differs from the old redraw`);
  }
}

// in TypeScript first (the old redraw's tubularRivetTs, the step's TypeScript body), then with machine.wasm in use
await compare("TypeScript", 3000, 9601, tubularRivetTs, tubularStepTs);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
await compare("module", 3000, 9602, tubularRivet, tubularStep);

// one redraw, the old way (module calls per part) against the one-call step, with the module in use
const typical: [TubularRivet, TubularView, number | null, Pt, number, TubularDashing] = [{ size: TUBULAR_DIN[10]!, length: 12, form: "a", uncompressed: true }, "side", 3, { x: 10, y: 20 }, 0.5, { dash: 3, period: 5, dashed: false }];
{
  const [t, view, beyond, at, angle, dashing] = typical;
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const oldUs = time(() => oldRedraw(t, view, beyond, at, angle, dashing, tubularRivet)?.outlines.length ?? 0);
  const newUs = time(() => tubularStep(t, view, beyond, at, angle, dashing).status);
  const tsUs = time(() => tubularStepTs(t, view, beyond, at, angle, dashing).status);
  console.log(`time redraw (DIN 7340 tube, ${view}): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} tubular rivet sets compared against the old redraw (${refused} refused by both)`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
