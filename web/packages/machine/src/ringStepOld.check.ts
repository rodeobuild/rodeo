// The plug-in's old redraw of a retaining ring or washer (fasteners.ts before the one-call step) against retainingRingStep,
// the same values to the bit. The old redraw did: ringProblem, retainingRing (module op 1601), then drawingParts placed each
// outline and line with one call and each circle's centre likewise. This check does those steps with the package's own
// functions and places them the old way, then compares each seeded ring's parts with retainingRingStep's, in TypeScript and
// with machine.wasm in use. fasteners.ts itself does not load under Node (i18n.ts uses Vite's import.meta.glob), so its
// Part mapping is checked by the typecheck and by the browser. Run from web/:
//   npx tsx packages/machine/src/ringStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { ASME_RINGS, DIN_RINGS, RETAINING_WASHERS, retainingRing, ringProblem, ringProblemCode, retainingRingStep, retainingRingStepTs, type Ring, type RingView } from "./ringShapes.ts";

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

/** The old redraw of one ring: its problem, its drawing, and the parts placed the old way. */
function oldRedraw(ring: Ring, view: RingView, at: Pt, angle: number) {
  if (ringProblem(ring)) return null;
  const d = retainingRing(ring, view);
  const move = (p: Pt): Pt => placeOld([p], at, angle)[0]!;
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
  };
}

function compare(label: string, rings: readonly Ring[], n: number, seed: number): void {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const views: RingView[] = ["front", "section", "solid"];
  for (let i = 0; i < n; i++) {
    const ring = pick(rings);
    const view = pick(views);
    const at = { x: r() * 200 - 100, y: r() * 200 - 100 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(ring, view, at, angle);
    const now = retainingRingStep(ring, view, at, angle);
    const nowTs = retainingRingStepTs(ring, view, at, angle);
    compared++;
    if (old === null) {
      refused++;
      const code = ringProblemCode(ring);
      check(now.status === 1 && nowTs.status === 1 && now.code === code && nowTs.code === code, `${label} ${ring.form} ${view}: old refused, new did not (code ${code})`);
      continue;
    }
    for (const [who, step] of [["module", now], ["TypeScript", nowTs]] as const) {
      if (step.status !== 0) {
        check(false, `${label} ${who} ${ring.form} ${view}: refused where the old redraw drew`);
        continue;
      }
      const tag = `${label} ${who} ${ring.form} ${view}`;
      check(same(step.drawing.outlines, old.outlines), `${tag}: outlines`);
      check(same(step.drawing.lines, old.lines), `${tag}: lines`);
      check(same(step.drawing.circles, old.circles), `${tag}: circles`);
    }
  }
}

const tables: Ring[] = [
  ...ASME_RINGS.flatMap((t) => t.sizes.map((s) => s.ring)),
  ...DIN_RINGS.flatMap((t) => t.sizes.map((s) => s.ring)),
  ...RETAINING_WASHERS.map((s) => s.ring),
];
const made: Ring[] = [
  { form: "circlip", internal: true, free: 30, thickness: 1.5, widest: 4, narrowest: 2, lug: 3, hole: 1 } as Ring,
  { form: "circlip", internal: false, free: 20, thickness: 1.2, widest: 3, narrowest: 1.5, lug: 2.5, hole: 0.8 } as Ring,
  { form: "e", reinforced: true, inside: 12, outside: 30, thickness: 2, band: 3, opening: 0 } as Ring,
  { form: "e", reinforced: false, inside: 12, outside: 30, thickness: 2, band: 3, opening: 4 } as Ring,
  { form: "c", inside: 10, outside: 20, thickness: 2 } as Ring,
  { form: "c", inside: 25, outside: 20, thickness: 2 } as Ring,
];

// in TypeScript first, then with machine.wasm in use
compare("TypeScript", [...tables, ...made], 3000, 9201);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
compare("module", [...tables, ...made], 3000, 9202);

// one redraw, the old way (module calls per part) against the one-call step, with the module in use
{
  const ring = DIN_RINGS[2]!.sizes[8]!.ring;
  const reps = 3000;
  const at = { x: 10, y: 20 };
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const oldUs = time(() => oldRedraw(ring, "front", at, 0.5)?.outlines.length ?? 0);
  const newUs = time(() => retainingRingStep(ring, "front", at, 0.5).status);
  const tsUs = time(() => retainingRingStepTs(ring, "front", at, 0.5).status);
  console.log(`time redraw (DIN shaft, front): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} rings compared against the old redraw (${refused} refused by both)`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
