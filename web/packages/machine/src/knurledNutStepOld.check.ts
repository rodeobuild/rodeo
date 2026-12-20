// The plug-in's old redraw of a knurled thumb nut (fasteners.ts before the one-call step) against knurledNutStep, the same
// values to the bit. The old redraw did: knurledNut (module op 1202) for the drawing, then drawingParts placed each outline
// and line and each circle's centre with its own step. This check does those steps with the package's own functions and
// places them the old way, then compares each DIN and inch size and seeded made-up nut with knurledNutStep's, in TypeScript
// and with machine.wasm in use. fasteners.ts itself does not load under Node, so its Part mapping is checked by the typecheck
// and by the browser. Run from web/:
//   npx tsx packages/machine/src/knurledNutStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { KNURLED_DIN, KNURLED_INCH, knurledNut, knurledNutStep, knurledNutStepTs, type KnurledSize } from "./nutShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let compared = 0;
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

/** drawingParts' placement, point by point, as the old redraw did it. */
const placeOld = (points: readonly Pt[], at: Pt, angle: number): Pt[] => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return points.map((p) => ({ x: at.x + p.x * c - p.y * s, y: at.y + p.x * s + p.y * c }));
};

/** The old redraw of one nut: the drawing from knurledNut, placed per part. */
function oldRedraw(s: KnurledSize, view: "front" | "top", detail: boolean, beyond: number | null, at: Pt, angle: number) {
  const d = knurledNut(s, view, detail, beyond);
  const move = (p: Pt): Pt => placeOld([p], at, angle)[0]!;
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
    arcs: [],
    hidden: [],
  };
}

const VIEWS: ("front" | "top")[] = ["front", "top"];

async function compare(label: string, n: number, seed: number): Promise<void> {
  const r = prng(seed);
  for (let i = 0; i < n; i++) {
    const pool = i % 2 === 0 ? KNURLED_DIN : KNURLED_INCH;
    const s: KnurledSize =
      i % 5 === 0
        ? {
            id: "made-up",
            label: "made-up",
            thread: r() * 40 + 0.5,
            pitch: r() * 3 + 0.05,
            knurl: r() * 60 + 0.5,
            collar: r() * 30,
            height: r() * 50 + 0.05,
            head: r() * 20,
          }
        : pool[Math.floor(r() * pool.length)]!;
    const view = VIEWS[Math.floor(r() * 2)]!;
    const detail = r() < 0.5;
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(s, view, detail, beyond, at, angle);
    compared++;
    check(same(knurledNutStepTs(s, view, detail, beyond, at, angle), old), `${label} ${s.id} ${view}: TypeScript step differs from the old redraw`);
    check(same(knurledNutStep(s, view, detail, beyond, at, angle), old), `${label} ${s.id} ${view}: step differs from the old redraw`);
  }
}

await compare("TypeScript", 3000, 9301);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
await compare("module", 3000, 9302);

// timing, module in use: the old redraw against one step call and the TypeScript, a DIN 466 M2.5 front with its knurl's detail
{
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const s = KNURLED_DIN[5]!;
  const at = { x: 5, y: 5 };
  const oldUs = time(() => oldRedraw(s, "front", true, 2, at, 1).outlines.length);
  const newUs = time(() => knurledNutStep(s, "front", true, 2, at, 1).outlines.length);
  const tsUs = time(() => knurledNutStepTs(s, "front", true, 2, at, 1).outlines.length);
  console.log(`time redraw (knurled ${s.id}, front, detail): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} knurled nuts compared against the old redraw`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
