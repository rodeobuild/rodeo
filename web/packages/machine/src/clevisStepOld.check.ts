// The plug-in's old redraw of a clevis pin (fasteners.ts before the one-call step) against clevisStep, the same values to
// the bit. The old redraw did: clevisProblem, clevisPin (module op 1101), then drawingParts placed each outline and line
// with one call and each circle's centre likewise. This check does those steps with the package's own functions
// (pinShapes.ts and machine.wasm) and places them the old way, then compares each seeded pin's parts with clevisStep's, in
// TypeScript and with machine.wasm in use. fasteners.ts itself does not load under Node (i18n.ts uses Vite's
// import.meta.glob), so its Part mapping is checked by the typecheck and by the browser. Run from web/:
//   npx tsx packages/machine/src/clevisStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { CLEVIS_INCH, CLEVIS_METRIC, clevisPin, clevisPinTs, clevisProblem, clevisStep, clevisStepTs, nearestLength, type ClevisHead, type ClevisPin, type ClevisSize, type ClevisView } from "./pinShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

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

/** The old redraw of one clevis pin: its problem, drawing and placement as fasteners.ts built them before the one-call step. */
function oldRedraw(pin: ClevisPin, view: ClevisView, beyond: number | null, at: Pt, angle: number, drawn: typeof clevisPin) {
  if (clevisProblem(pin)) return null;
  const d = drawn(pin, view, beyond);
  const move = (p: Pt): Pt => placeOld([p], at, angle)[0]!;
  return {
    outlines: d.outlines.map((points) => placeOld(points, at, angle)),
    lines: d.lines.map((points) => placeOld(points, at, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
  };
}

const HEADS: readonly ClevisHead[] = ["chamfered", "rounded", "headless"];
const VIEWS: readonly ClevisView[] = ["top", "side", "head", "body"];
const SIZES: readonly ClevisSize[] = [...CLEVIS_INCH, ...CLEVIS_METRIC];

async function compare(label: string, n: number, seed: number, drawn: typeof clevisPin, now: (p: ClevisPin, v: ClevisView, b: number | null, a: Pt, g: number) => ReturnType<typeof clevisStep>): Promise<void> {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  for (let i = 0; i < n; i++) {
    const size = pick(SIZES);
    const head = pick(HEADS);
    const holes = r() < 0.6;
    const length = r() < 0.1 ? 0 : r() < 0.5 ? nearestLength(r() * 120 + 1) : r() * 120 + 0.5;
    const pin: ClevisPin = { size, length, head, holes };
    const view = pick(VIEWS);
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 200 - 100, y: r() * 200 - 100 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(pin, view, beyond, at, angle, drawn);
    const got = now(pin, view, beyond, at, angle);
    const tag = `${label} ${size.id} ${head} holes ${holes} ${view}`;
    compared++;
    if (old === null) {
      refused++;
      check(got.status === 1, `${tag}: old refused, new drew`);
      continue;
    }
    check(got.status === 0 && same(got.drawing, old), `${tag}: the step differs from the old redraw`);
  }
}

// in TypeScript first (the old redraw's clevisPinTs, the step's TypeScript body), then with machine.wasm in use
await compare("TypeScript", 3000, 9101, clevisPinTs, clevisStepTs);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
await compare("module", 3000, 9102, clevisPin, clevisStep);

// one redraw, the old way (module calls per part) against the one-call step, with the module in use
const typical: [ClevisPin, ClevisView, number | null, Pt, number] = [{ size: CLEVIS_METRIC[5]!, length: 30, head: "chamfered", holes: true }, "top", 3, { x: 10, y: 20 }, 0.5];
{
  const [pin, view, beyond, at, angle] = typical;
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const oldUs = time(() => oldRedraw(pin, view, beyond, at, angle, clevisPin)?.outlines.length ?? 0);
  const newUs = time(() => clevisStep(pin, view, beyond, at, angle).status);
  const tsUs = time(() => clevisStepTs(pin, view, beyond, at, angle).status);
  console.log(`time redraw (metric 10 mm, ${view}): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} clevis pins compared against the old redraw (${refused} refused by both)`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
