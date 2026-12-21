// Checks site.wasm's draw and kit maths (the Rust in ../rust/src/draw_kit.rs, module 30, ops 3001 to 3006, and the box op 3003
// that bounds in draw.ts uses) against main's code frozen in drawKitMain.ref.ts (boundsMain, sectorMain, moonLimbMain,
// sunRaysMain, arcPointsMain) and against the TypeScript bodies they replace (arcPointsTs, boxOfTs), the same values to the
// bit: seeded made-up centres, radii from zero, sweeps from -720 to 720 degrees (zero included), steps from 0.5 to 30, boxes of
// seeded point lists with non-finite points, and seeded drawings of every kind of item (rotated, aligned and multi-line texts,
// ellipses, solids). The routed functions run twice over the same inputs: with the module in use (each module answer also
// asked of wasm.strict, so it is not a hand-back), then with the module off (the TypeScript path). Degenerate cases: a NaN
// sweep, a zero sweep, a zero radius, an empty item list and an empty point list. Run from web/:
//   npx tsx packages/site/src/drawKitWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { arcPoints, arcPointsTs, bounds, boxOf, boxOfTs, type Box, type Item } from "./draw.ts";
import { moonLimb, moonLimbTs, sector, sectorTs, sunRays, sunRaysTs } from "./kit.ts";
import { arcPointsMain, boundsMain, moonLimbMain, sectorMain, sunRaysMain } from "./drawKitMain.ref.ts";

let failures = 0;
let cases = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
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

type Pt = { x: number; y: number };
const same = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => Object.is(p.x, b[i]!.x) && Object.is(p.y, b[i]!.y));
const sameBox = (a: Box | null, b: Box | null): boolean => (a === null || b === null ? a === b : Object.is(a.x0, b.x0) && Object.is(a.y0, b.y0) && Object.is(a.x1, b.x1) && Object.is(a.y1, b.y1));
const pairsOf = (f: Float64Array): Pt[] => Array.from({ length: f.length / 2 }, (_, i) => ({ x: f[2 * i]!, y: f[2 * i + 1]! }));

function throwsRange(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof RangeError;
  }
}

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];

/** A seeded number; now and then a degenerate one (zero, NaN, an infinity) so the edge cases are in every run. */
function num(rnd: () => number, lo: number, hi: number, degenerate = 0.04): number {
  if (rnd() < degenerate) {
    const k = Math.floor(rnd() * 4);
    return k === 0 ? 0 : NON_FINITE[k - 1]!;
  }
  return lo + (hi - lo) * rnd();
}

function randomItem(rnd: () => number): Item {
  const p = (): Pt => ({ x: num(rnd, -1000, 1000), y: num(rnd, -1000, 1000) });
  const pen = { color: "#112233", width: 0.25 };
  switch (Math.floor(rnd() * 7)) {
    case 0:
      return { kind: "line", a: p(), b: p(), pen };
    case 1:
      return { kind: "strokes", segments: Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => [p(), p()] as const), pen };
    case 2:
      return { kind: "path", points: Array.from({ length: Math.floor(rnd() * 6) }, p), closed: rnd() < 0.5, smooth: rnd() < 0.3, pen };
    case 3:
      return rnd() < 0.5
        ? { kind: "circle", center: p(), radius: num(rnd, 0, 300), pen }
        : { kind: "circle", center: p(), radius: num(rnd, 0, 300), radiusY: num(rnd, 0, 300), pen };
    case 4:
      return { kind: "arc", center: p(), radius: num(rnd, 0, 300), start: num(rnd, -720, 720), sweep: rnd() < 0.04 ? Number.NaN : -720 + 1440 * rnd(), pen };
    case 5: {
      const text = rnd() < 0.3 ? "two\nlines" : rnd() < 0.5 ? "a label" : "";
      const aligns = [undefined, "left", "centre", "right"] as const;
      const valigns = [undefined, "top", "middle", "bottom"] as const;
      return {
        kind: "text",
        at: p(),
        text,
        size: num(rnd, 0, 20),
        color: "#000000",
        align: aligns[Math.floor(rnd() * 4)],
        valign: valigns[Math.floor(rnd() * 4)],
        angle: num(rnd, -360, 360),
      };
    }
    default:
      return {
        kind: "solid",
        color: "#abcdef",
        faces: [[[num(rnd, -50, 50), num(rnd, -50, 50), num(rnd, 0, 40)], [num(rnd, -50, 50), num(rnd, -50, 50), num(rnd, 0, 40)], [1, 2, 3]]],
      };
  }
}

/** One pass over the seeded inputs; `mode` says whether the module is in use (its answers are also asked with wasm.strict). */
function pass(mode: "module" | "typescript"): { arcs: number; boxes: number; drawings: number } {
  const rnd = prng(20261220);
  const both = (label: string, routed: () => boolean, against: () => boolean): void => {
    check(routed(), `${mode} ${label}: routed`);
    check(against(), `${mode} ${label}: against main`);
  };
  let arcs = 0;
  for (let i = 0; i < 1500; i++) {
    const c = { x: num(rnd, -1000, 1000), y: num(rnd, -1000, 1000) };
    const r = num(rnd, 0, 500);
    const start = num(rnd, -720, 720);
    const sweep = rnd() < 0.04 ? Number.NaN : rnd() < 0.04 ? 0 : -720 + 1440 * rnd();
    const step = 0.5 + rnd() * 29.5;
    const r0 = num(rnd, 0, 400);
    const k = num(rnd, -1, 1);
    const side = rnd() < 0.5 ? 1 : -1;
    const n = 2 + Math.floor(rnd() * 40);
    const rays = num(rnd, 0, 300);
    arcs++;
    both(
      `arc ${i}`,
      () => same(arcPoints(c, r, start, sweep, step), arcPointsMain(c, r, start, sweep, step)) && same(arcPointsTs(c, r, start, sweep, step), arcPointsMain(c, r, start, sweep, step)),
      () => same(sector(c, r0, r, start, sweep), sectorMain(c, r0, r, start, sweep)) && same(sectorTs(c, r0, r, start, sweep), sectorMain(c, r0, r, start, sweep)),
    );
    both(
      `limb ${i}`,
      () => same(moonLimb(c, r, k, side, n), moonLimbMain(c, r, k, side, n)) && same(moonLimbTs(c, r, k, side, n), moonLimbMain(c, r, k, side, n)),
      () => same(sunRays(c, rays), sunRaysMain(c, rays)) && same(sunRaysTs(c, rays), sunRaysMain(c, rays)),
    );
    if (mode === "module") {
      // the module answers these directly (no hand-back): the strict call returns main's points
      const direct = wasm.strict(3001, [c.x, c.y, r, start, sweep, step]);
      answered++;
      check(direct instanceof Float64Array && same(pairsOf(direct), arcPointsMain(c, r, start, sweep, step)), `module arc ${i}: strict answer`);
    }
  }
  let boxes = 0;
  for (let i = 0; i < 800; i++) {
    const m = Math.floor(rnd() * 12);
    const xy: number[] = [];
    for (let j = 0; j < 2 * m; j++) xy.push(num(rnd, -500, 500, 0.08));
    boxes++;
    const want = boxOfTs(xy);
    check(sameBox(boxOf(xy), want), `${mode} box ${i}: routed`);
    if (mode === "module") {
      const direct = wasm.strict(3003, [Float64Array.from(xy)]) as Float64Array;
      answered++;
      check(sameBox(direct[0] ? { x0: direct[1]!, y0: direct[2]!, x1: direct[3]!, y1: direct[4]! } : null, want), `module box ${i}: strict answer`);
    }
  }
  let drawings = 0;
  for (let i = 0; i < 400; i++) {
    const items = Array.from({ length: Math.floor(rnd() * 25) }, () => randomItem(rnd));
    drawings++;
    both(`drawing ${i}`, () => sameBox(bounds(items), boundsMain(items)), () => true);
  }
  return { arcs, boxes, drawings };
}

const inModule = pass("module");
check(bytes.length > 0, "the module's bytes are read");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");
await wasm.use(bytes);

// degenerate cases, both ways: a zero sweep, a NaN sweep, a zero radius, an empty drawing and an empty point list
check(same(arcPoints({ x: 0, y: 0 }, 5, 0, 0, 4), arcPointsMain({ x: 0, y: 0 }, 5, 0, 0, 4)), "a zero sweep is the points at the start");
check(arcPoints({ x: 0, y: 0 }, 5, 0, Number.NaN, 4).length === 0 && arcPointsMain({ x: 0, y: 0 }, 5, 0, Number.NaN, 4).length === 0, "a NaN sweep is no points");
check(same(arcPoints({ x: 1, y: 2 }, 0, 10, 90, 4), arcPointsMain({ x: 1, y: 2 }, 0, 10, 90, 4)), "a zero radius arc sits on the centre");
check(boxOf([]) === null && boxOfTs([]) === null, "an empty point list is no box");
// boxOf's three inputs (a list of numbers, a Float64Array, and the TypeScript body) give the same box to the bit: made-up
// lists with non-finite points, -0 and lists of up to 70 points, the module in use (strict: no hand-back)
{
  const rng = prng(4242);
  let differ = 0;
  check(wasm.inUse(), "the module is in use for boxOf's inputs");
  for (let c = 0; c < 400; c++) {
    const list: number[] = [];
    const n = 2 * Math.floor(rng() * 70);
    for (let i = 0; i < n; i++) {
      const u = rng();
      list.push(u < 0.04 ? Number.NaN : u < 0.06 ? Number.POSITIVE_INFINITY : u < 0.09 ? -0 : (rng() - 0.5) * 200);
    }
    const want = boxOfTs(list);
    const f = Float64Array.from(list);
    if (!sameBox(boxOf(list), want) || !sameBox(boxOf(f), want)) differ++;
  }
  check(differ === 0, `boxOf on lists and Float64Arrays matches the TypeScript (${differ} differ)`);
}
check(boxOf([Number.NaN, 1, 2, Number.POSITIVE_INFINITY]) === null, "points that are not finite make no box");
check(throwsRange(() => arcPoints({ x: 0, y: 0 }, 5, 0, Number.POSITIVE_INFINITY, 4)) && throwsRange(() => arcPointsMain({ x: 0, y: 0 }, 5, 0, Number.POSITIVE_INFINITY, 4)), "an infinite sweep throws a RangeError, as main does");
check(bounds([]) === null && boundsMain([]) === null, "an empty drawing has no bounds");

// timing, warm, best of 3: the routed arc points and drawing box on a typical study (module on)
const timeIt = (f: () => unknown, reps: number): number => {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t = performance.now();
    for (let i = 0; i < reps; i++) f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
};
const items = Array.from({ length: 60 }, () => randomItem(prng(7)));
const cc = { x: 0, y: 0 };
const tArcMod = timeIt(() => arcPoints(cc, 120, 0, 360, 4), 2000);
const tArcTs = timeIt(() => arcPointsTs(cc, 120, 0, 360, 4), 2000);
const tBoxMod = timeIt(() => bounds(items), 500);
const tBoxMain = timeIt(() => boundsMain(items), 500);
console.log(`timing (module in use): arc of 360 degrees, 91 points, TypeScript ${tArcTs.toFixed(1)} ms and module ${tArcMod.toFixed(1)} ms per 2,000; bounds of 60 items, main's TypeScript ${tBoxMain.toFixed(1)} ms and routed ${tBoxMod.toFixed(1)} ms per 500`);

console.log(`${cases} comparisons (module pass ${inModule.arcs} arc and limb cases, ${inModule.boxes} point boxes, ${inModule.drawings} drawings; TypeScript pass ${inTs.arcs}, ${inTs.boxes}, ${inTs.drawings}; ${answered} strict module answers); ${failures} failures`);
if (failures > 0) process.exit(1);
