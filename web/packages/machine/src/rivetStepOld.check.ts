// The plug-in's old redraw of a rivet (fasteners.ts before the one-call step) against rivetStep, the same values to the
// bit. The old redraw did: headOf per head (a missing DIN size refused), rivetProblem, rivet (module op 1001), then drawingParts
// placed each outline and line with one call and each circle's centre likewise. This check does those steps with the
// package's own functions (rivetShapes.ts and machine.wasm) and places them the old way, then compares each seeded
// rivet's parts with rivetStep's, in TypeScript and with machine.wasm in use. fasteners.ts itself does not load under
// Node (i18n.ts uses Vite's import.meta.glob), so its Part mapping is checked by the typecheck and by the browser. Run from web/:
//   npx tsx packages/machine/src/rivetStepOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { DIN_RIVET_SIZES, dinHead, largeHead, rivet, rivetProblem, smallHead, rivetStep, rivetStepTs, type HeadType, type Rivet, type RivetFamily, type RivetView, type Head } from "./rivetShapes.ts";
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

/** The old redraw of one rivet: its heads, check, drawing and placement as fasteners.ts built them before the one-call step. */
function oldRedraw(family: RivetFamily, mm: number, length: number, head: HeadType, second: HeadType | null, view: RivetView, beyond: number | null, at: Pt, angle: number) {
  const headOf = (type: HeadType): Head | null => (family === "large" ? largeHead(type, mm) : family === "small" ? smallHead(type, mm) : dinHead(type, mm));
  const h = headOf(head);
  if (!h) return null;
  const sec = second ? headOf(second) : null;
  if (second && !sec) return null;
  const r: Rivet = { diameter: mm, length, head: h, second: sec };
  if (rivetProblem(r)) return null;
  const d = rivet(r, view, beyond);
  const origin = { x: at.x, y: at.y };
  const move = (p: Pt): Pt => placeOld([p], origin, angle)[0]!;
  return {
    outlines: d.outlines.map((points) => placeOld(points, origin, angle)),
    lines: d.lines.map((points) => placeOld(points, origin, angle)),
    circles: d.circles.map((c) => ({ center: move(c.center), radius: c.radius })),
  };
}

const HEADS: Record<RivetFamily, readonly HeadType[]> = {
  large: ["button", "highbutton", "cone", "pan", "countersunk", "oval"],
  small: ["button", "flat", "smallpan", "truss", "countersunk"],
  din: ["round", "countersunk", "mushroom", "flatround"],
};
const LARGE_MM = [12.7, 19.05, 25.4, 31.75, 38.1];
const SMALL_MM = [1.5875, 3.175, 4.7625, 7.9375, 9.525];

async function compare(label: string, n: number, seed: number): Promise<void> {
  const r = prng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const families: RivetFamily[] = ["large", "small", "din"];
  for (let i = 0; i < n; i++) {
    const family = pick(families);
    const mm = family === "large" ? pick(LARGE_MM) : family === "small" ? pick(SMALL_MM) : pick(DIN_RIVET_SIZES);
    const heads = r() < 0.8 ? HEADS[family] : (["button", "highbutton", "flat", "round", "mushroom"] as HeadType[]);
    const head = pick(heads);
    const second = r() < 0.4 ? pick(heads) : null;
    const length = r() < 0.1 ? 0 : r() * 60 + 0.5;
    const view: RivetView = r() < 0.5 ? "front" : "top";
    const beyond = r() < 0.5 ? null : r() * 20;
    const at = { x: r() * 200 - 100, y: r() * 200 - 100 };
    const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
    const old = oldRedraw(family, mm, length, head, second, view, beyond, at, angle);
    const now = rivetStep(family, mm, length, head, second, view, beyond, at, angle);
    const nowTs = rivetStepTs(family, mm, length, head, second, view, beyond, at, angle);
    compared++;
    if (old === null) {
      refused++;
      check(now.status !== 0 && nowTs.status !== 0, `${label} ${family} ${mm} ${head}: old refused, new drew`);
      continue;
    }
    check(now.status === 0 && same(now.drawing, old), `${label} ${family} ${mm} ${head}/${second} ${view}: module differs from the old redraw`);
    check(nowTs.status === 0 && same(nowTs.drawing, old), `${label} ${family} ${mm} ${head}/${second} ${view}: TypeScript differs from the old redraw`);
  }
}

// in TypeScript first, then with machine.wasm in use
await compare("TypeScript", 3000, 9001);
await wasm.use(readFileSync(new URL("../machine.wasm", import.meta.url)));
check(wasm.inUse(), "machine.wasm in use");
await compare("module", 3000, 9002);

// one redraw per family, the old way (module calls per part) against the one-call step, with the module in use
const typical: [RivetFamily, number, number, HeadType, HeadType | null, RivetView, number | null, Pt, number][] = [
  ["large", 19.05, 50.8, "button", null, "front", 3, { x: 10, y: 20 }, 0.5],
  ["small", 4.7625, 25.4, "countersunk", "button", "top", null, { x: 0, y: 0 }, 0],
  ["din", 6, 12, "round", null, "front", 2, { x: 5, y: 5 }, 1],
];
for (const [family, mm, len, head, second, view, beyond, at, angle] of typical) {
  const reps = 3000;
  let sink = 0;
  const time = (fn: () => number): number => {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) sink += fn();
    return ((performance.now() - t0) * 1000) / reps;
  };
  const oldUs = time(() => oldRedraw(family, mm, len, head, second, view, beyond, at, angle)?.outlines.length ?? 0);
  const newUs = time(() => rivetStep(family, mm, len, head, second, view, beyond, at, angle).status);
  const tsUs = time(() => rivetStepTs(family, mm, len, head, second, view, beyond, at, angle).status);
  console.log(`time redraw (${family}, ${head}, ${mm} mm, ${view}): old module path ${oldUs.toFixed(2)} us, one call ${newUs.toFixed(2)} us, TypeScript step ${tsUs.toFixed(2)} us (sink ${sink > 0})`);
}

console.log(`${compared} rivets compared against the old redraw (${refused} refused by both)`);
console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
