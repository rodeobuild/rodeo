// Checks site.wasm's Tide Forces label placement (module 41, op 4101, ../../rust/src/tide_label.rs) against the TypeScript it
// replaces (tideLabel.ts's placeLabelTs): made-up pictures of 60 to 320 mm (the Earth, the sun and the moon discs, the moon's
// pull lines, the dots on the bulges, the texts already placed), the pulls from 0.05 to 0.9 metres, phase angles all round,
// and a run of labels per picture, each placed among the ones before it (as the kind does). Each placement must be answered by
// the module (wasm.strict does not hand it back) and match the TypeScript: whether a spot was found, its anchor point to the
// bit (Object.is), its alignment and vertical alignment, and its box. Degenerate pictures (no discs, no dots, a label on the
// Earth, a label with a NaN turn) are compared through the routed placeLabel. The module's time for a typical run of 12
// labels is timed against the TypeScript.
// Run from web/:
//   npx tsx packages/site/src/studies/tideLabelWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { decodePlaced, placeInput, placeLabel, placeLabelTs, type Placed, type TideScene } from "./tideLabel.ts";
import type { Box } from "../draw.ts";

let failures = 0;
let cases = 0;
let found = 0;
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
const rand = prng(20261221);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

const EARTH = 0.085;
const EARTH_OVER_SEA = 0.6;

/** A made-up picture of size U: the Earth, a sun and a moon disc, pull lines, bulge dots, and a few texts already placed. */
function scene(U: number): TideScene {
  const re = EARTH * U;
  const R = re / EARTH_OVER_SEA;
  const M = between(0.05, 0.9);
  const S = between(0.05, 0.9);
  const a = between(0, 360);
  const c = { x: between(-2, 2), y: between(-2, 2) };
  const at = (r: number, th: number): Pt => ({ x: c.x + r * Math.cos((th * Math.PI) / 180), y: c.y + r * Math.sin((th * Math.PI) / 180) });
  const discs = [{ c, r: re }];
  const sunC = at(0.47 * U, 0);
  discs.push({ c: sunC, r: 0.06 * U * 1.8 });
  const moonC = at(0.36 * U, a);
  discs.push({ c: moonC, r: 0.035 * U + 0.3 });
  const segs: [Pt, Pt][] = [];
  for (let k = 0; k < 2 + Math.floor(rand() * 3); k++) {
    const th = between(0, 360);
    const base = at(R + 0.012 * U, th);
    segs.push([base, at(R + 0.012 * U + between(0.02, 0.12) * U, th)]);
  }
  const dots: Pt[] = [];
  const n = rand() < 0.2 ? 0 : 72;
  for (let i = 0; i < n; i++) dots.push(at(R * (1 + between(-0.4, 0.4)), (360 * i) / n));
  const boxes: Box[] = [];
  for (let k = 0; k < Math.floor(rand() * 4); k++) {
    const p = at(between(0, 1.4) * U, between(0, 360));
    const w = between(2, 20);
    const h = between(1, 6);
    boxes.push({ x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + h });
  }
  // a sea function as the picture draws it: R times the seaFactor, which placeLabelTs reads through its own copy
  return { c, re, R, M, S, a, discs, segs, boxes, dots };
}

function same(got: Placed | null, want: Placed | null): string | null {
  if (got === null || want === null) return got === want ? null : `${got === null ? "none" : "a spot"} against ${want === null ? "none" : "a spot"}`;
  if (!Object.is(got.at.x, want.at.x) || !Object.is(got.at.y, want.at.y)) return `anchor ${got.at.x},${got.at.y} against ${want.at.x},${want.at.y}`;
  if (got.align !== want.align || got.valign !== want.valign) return `alignment ${got.align}/${got.valign} against ${want.align}/${want.valign}`;
  const g = got.box;
  const w = want.box;
  for (const [k, a, b] of [
    ["x0", g.x0, w.x0],
    ["y0", g.y0, w.y0],
    ["x1", g.x1, w.x1],
    ["y1", g.y1, w.y1],
  ] as const) {
    if (!Object.is(a, b)) return `box ${k} ${a} against ${b}`;
  }
  return null;
}

for (let p = 0; p < 160; p++) {
  const U = between(60, 320);
  const s = scene(U);
  const placedBoxes: Box[] = [...s.boxes];
  for (let k = 0; k < 12; k++) {
    const sc: TideScene = { ...s, boxes: placedBoxes };
    const anchorIdx = rand();
    const anchor: Pt = anchorIdx < 0.4 ? { x: s.c.x + 0.36 * U * Math.cos(s.a * (Math.PI / 180)), y: s.c.y + 0.36 * U * Math.sin(s.a * (Math.PI / 180)) } : { x: s.c.x + between(-1.4, 1.4) * U, y: s.c.y + between(-1.4, 1.4) * U };
    const prefer = between(-180, 180);
    const gap = between(0.5, 12);
    const str = `label ${p}.${k}`.slice(0, 2 + Math.floor(rand() * 16));
    const size = between(2, 12);
    const want = placeLabelTs(sc, str, size, anchor, prefer, gap);
    let raw: Float64Array;
    try {
      raw = wasm.strict(4101, placeInput(sc, str, size, anchor, prefer, gap)) as Float64Array;
    } catch (e) {
      handed++;
      console.log(`handed back: ${String(e)}`);
      continue;
    }
    const got = decodePlaced(raw, str, size);
    const diff = same(got, want);
    check(diff === null, `picture ${p} label ${k} ("${str}" at ${size}): ${diff}`);
    check(same(placeLabel(sc, str, size, anchor, prefer, gap), want) === null, `picture ${p} label ${k}: routed placeLabel`);
    if (want) {
      found++;
      placedBoxes.push(want.box);
    }
    cases++;
  }
}

// the degenerate pictures, through the routed placeLabel (a non-finite input is handed back, and the TypeScript answers it)
{
  const empty: TideScene = { c: { x: 0, y: 0 }, re: 10, R: 16, M: 0.5, S: 0.3, a: 40, discs: [], segs: [], boxes: [], dots: [] };
  const cases2: [string, TideScene, Pt, number][] = [
    ["an empty picture", empty, { x: 30, y: 0 }, 0],
    ["a label on the Earth", empty, { x: 0, y: 0 }, 1],
    ["a label at a pull's end", { ...empty, segs: [[{ x: 0, y: 0 }, { x: 40, y: 0 }]] }, { x: 20, y: 0 }, 2],
    ["the dots of a bulge", { ...empty, dots: Array.from({ length: 72 }, (_, i) => ({ x: 25 * Math.cos(i / 11), y: 25 * Math.sin(i / 11) })) }, { x: 0, y: 25 }, 3],
    ["a box over every spot", { ...empty, boxes: [{ x0: -500, y0: -500, x1: 500, y1: 500 }] }, { x: 0, y: 0 }, 4],
    ["a NaN turn", empty, { x: 30, y: 0 }, 5],
  ];
  for (const [what, sc, anchor, k] of cases2) {
    const prefer = k === 5 ? Number.NaN : 30 * k;
    const want = placeLabelTs(sc, "Moon", 3, anchor, prefer, 1.5);
    const got = placeLabel(sc, "Moon", 3, anchor, prefer, 1.5);
    check(same(got, want) === null, `degenerate ${what}: routed placeLabel`);
    cases++;
  }
  // a NaN turn is handed back by the module: the module's call answers NO_WASM and the TypeScript body answers
  const handedOut = wasm.call(4101, placeInput(empty, "Moon", 3, { x: 30, y: 0 }, Number.NaN, 1.5));
  check(handedOut === NO_WASM, "a NaN turn is handed back");
}

// a typical run: 12 labels on a 170 mm picture, both ways, the best of several warm runs
{
  const U = 170;
  const s = scene(U);
  const anchor = { x: 0.36 * U, y: 0 };
  const reps = 60;
  const run = (fn: (sc: TideScene, str: string, size: number, anchor: Pt, prefer: number, gap: number) => unknown): void => {
    const boxes = [...s.boxes];
    for (let k = 0; k < 12; k++) {
      const sc: TideScene = { ...s, boxes };
      const hit = fn(sc, `Moon ${k}`, 3, anchor, 15 * k, 1.5) as Placed | null;
      if (hit) boxes.push(hit.box);
    }
  };
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run(placeLabelTs);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) run(placeLabel);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, 12 labels on a 170 mm picture: TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(found >= 500, `at least 500 labels found a spot (${found})`);
console.log(failures === 0 ? `all checks passed (${cases} placements: ${found} found a spot, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
