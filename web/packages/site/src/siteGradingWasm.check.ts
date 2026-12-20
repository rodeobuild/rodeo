// Checks site.wasm (the Rust in ../rust, module 1: grading.rs, ops 101 to 106) against siteGrading.ts's TypeScript bodies
// (viewFieldTs, hiddenOutlinesTs, hiddenFacesTs, balancedPadTs, gentlestSlopeFactorTs, triangleFiguresTs): the same values
// to the bit, on seeded made-up surfaces (flat, sloped, spiky, with holes), eyes on and off the ground, grids of 20 to 200
// cells a side, limit rings (self-crossing, tiny, huge, with repeated corners) and slopes of 0, 1 and 3. Then times the
// TypeScript against the module: a viewField at 200 x 200 and a triangleFigures over a 10,000-point surface. Run from web/:
//   npx tsx packages/site/src/siteGradingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2, flatPts3, heightLookup, surfaceOfTs, type Pt3, type Surface } from "./siteModelShapes.ts";
import {
  balancedPadTs,
  gentlestSlopeFactorTs,
  hiddenFacesTs,
  hiddenOutlinesTs,
  triangleFiguresTs,
  viewFieldTs,
  type ViewField,
} from "./siteGrading.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
const answers: Record<string, number> = {};
function check(ok: boolean, what: string): void {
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

/** Two values the same to the bit (NaN and -0 included), typed arrays, arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch {
    return HANDED;
  }
}

/** Made-up points: a terrain of one kind, n points in plan within about 1000 mm. */
function terrain(rand: () => number, kind: number, n: number): Pt3[] {
  const out: Pt3[] = [];
  const ox = (rand() - 0.5) * 2000;
  const oy = (rand() - 0.5) * 2000;
  for (let i = 0; i < n; i++) {
    const x = ox + rand() * 1000;
    const y = oy + rand() * 1000;
    let z = 0;
    if (kind === 0) z = rand() * 5;
    else if (kind === 1) z = 0.05 * x - 0.02 * y;
    else if (kind === 2) z = rand() < 0.1 ? rand() * 400 : rand();
    else if (kind === 3) {
      if (rand() < 0.3) continue;
      z = Math.sin(x / 90) * 3 + Math.cos(y / 70) * 2;
    } else z = Math.round(rand() * 6) / 2;
    out.push([x, y, z]);
  }
  return out;
}

/** A limit ring over the ground: a plain polygon, a tiny one, a huge one, a bow tie, or with repeated corners. */
function limitRing(rand: () => number, kind: number, c: number, r: number): Pt[] {
  const k = 3 + Math.floor(rand() * 6);
  const out: Pt[] = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * Math.PI * 2 + rand() * 0.3;
    const rr = kind === 1 ? 0.005 + rand() * 0.01 : kind === 2 ? 1e4 + rand() * 1e4 : r * (0.4 + rand() * 0.5);
    out.push({ x: c + rr * Math.cos(a), y: c + rr * Math.sin(a) });
  }
  if (kind === 3) {
    out.reverse();
    out.push({ x: out[0].x + 300, y: out[0].y - 300 });
  }
  if (kind === 4) out.splice(1, 0, { ...out[0] });
  return out;
}

const fieldInput = (f: ViewField): unknown[] => [f.x0, f.y0, f.cell, f.across, f.down, f.cells, f.heights];

for (let seed = 1; seed <= 90; seed++) {
  const rand = prng(seed * 104729);
  const kind = seed % 5;
  const pts = terrain(rand, kind, 12 + Math.floor(rand() * 150));
  const surf = surfaceOfTs(pts, null);
  if (!surf) continue;
  const at = heightLookup(surf);
  const boxX = Math.min(...surf.points.map((p) => p[0]));
  const boxY = Math.min(...surf.points.map((p) => p[1]));
  const box = { x0: boxX, y0: boxY, x1: boxX + 800 + rand() * 300, y1: boxY + 700 + rand() * 300 };
  const eye: Pt = { x: box.x0 + rand() * (box.x1 - box.x0) * (seed % 4 === 0 ? 1.4 : 1), y: box.y0 + rand() * (box.y1 - box.y0) };
  const most = [20, 60, 200][seed % 3];
  const eyeHeight = 1500 + rand() * 1000;

  // the view field, on and off the ground
  const wantField = viewFieldTs(at, box, eye, eyeHeight, most);
  const gotField = strictOr(101, [flatPts3(surf.points), surf.triangles, [box.x0, box.y0, box.x1, box.y1], [eye.x, eye.y], eyeHeight, most]);
  check(gotField !== HANDED && same(gotField, wantField), `viewField seed ${seed} kind ${kind} most ${most}`);
  cases++;
  if (!wantField) continue;
  nonEmpty++;

  // the hidden outlines and faces of that field
  const wantOutlines = hiddenOutlinesTs(wantField);
  const gotOutlines = strictOr(102, fieldInput(wantField));
  check(gotOutlines !== HANDED && same(gotOutlines, wantOutlines), `hiddenOutlines seed ${seed}`);
  cases++;
  if (wantOutlines.length) nonEmpty++;
  for (const every of [1, 2, 3]) {
    const lift = [0, 0.5, -3][every - 1];
    const wantFaces = hiddenFacesTs(wantField, every, lift);
    const gotFaces = strictOr(103, [...fieldInput(wantField), every, lift]);
    check(gotFaces !== HANDED && same(gotFaces, wantFaces), `hiddenFaces seed ${seed} every ${every}`);
    cases++;
    if (wantFaces.length) nonEmpty++;
  }

  // balanced pads inside made-up limits, against the ground
  const dense = surfaceOfTs(terrain(rand, kind === 2 ? 0 : kind, 500), null);
  if (!dense) continue;
  const denseAt = heightLookup(dense);
  const dxs = dense.points.map((p) => p[0]);
  const dys = dense.points.map((p) => p[1]);
  const c = { x: (Math.min(...dxs) + Math.max(...dxs)) / 2, y: (Math.min(...dys) + Math.max(...dys)) / 2 };
  const r = Math.min(Math.max(...dxs) - Math.min(...dxs), Math.max(...dys) - Math.min(...dys)) / 2;
  for (let q = 0; q < 2; q++) {
    // mostly plain rings that fit the ground, with the odd tiny, huge, crossing or repeated-corner one
    const limitKind = q === 0 ? (seed % 6 === 0 ? (seed % 4) + 1 : 0) : (seed + q) % 5;
    const limit = limitRing(rand, limitKind, c.x + (rand() - 0.5) * r * 0.2, r);
    const slopes = limit.map(() => [0.5, 1, 2, 4][Math.floor(rand() * 4)]);
    const step = [1, 2.5, 10][seed % 3];
    const wantPad = balancedPadTs(limit, denseAt, slopes, step);
    const gotPad = strictOr(104, [flatPts2(limit), flatPts3(dense.points), dense.triangles, slopes, step]);
    check(gotPad !== HANDED && same(gotPad, wantPad), `balancedPad seed ${seed} limit ${limitKind} q ${q}`);
    cases++;
    if (typeof wantPad !== "string") nonEmpty++;
    const answer = typeof wantPad === "string" ? wantPad : "pad";
    answers[answer] = (answers[answer] ?? 0) + 1;
    const wantGentle = gentlestSlopeFactorTs(limit, denseAt, slopes, step);
    const gotGentle = strictOr(105, [flatPts2(limit), flatPts3(dense.points), dense.triangles, slopes, step]);
    check(gotGentle !== HANDED && same(gotGentle, wantGentle), `gentlestSlopeFactor seed ${seed} limit ${limitKind} q ${q}`);
    cases++;
    if (wantGentle !== null) nonEmpty++;
  }

  // triangle figures of a proposed surface against this one
  const prop: Surface | null = surfaceOfTs(
    pts.map((p) => [p[0], p[1], p[2] + (rand() - 0.5) * 300] as Pt3),
    null,
  );
  if (prop) {
    const datum = rand() * 4;
    const wantFig = triangleFiguresTs(prop, at, datum);
    const gotFig = strictOr(106, [flatPts3(prop.points), prop.triangles, flatPts3(surf.points), surf.triangles, datum]);
    check(gotFig !== HANDED && same(gotFig, wantFig), `triangleFigures seed ${seed}`);
    cases++;
    if (wantFig.length) nonEmpty++;
  }
}

// timings: viewField at 200 x 200 over a 10,000-point surface, and triangleFigures over it
{
  const rand = prng(4242);
  const pts = terrain(rand, 0, 10000);
  const surf = surfaceOfTs(pts, null) as Surface;
  const at = heightLookup(surf);
  const box = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const eye: Pt = { x: 500, y: 500 };
  const time = (f: () => unknown): number => {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsView = time(() => viewFieldTs(at, box, eye, 1600, 200));
  const modView = time(() => wasm.strict(101, [flatPts3(surf.points), surf.triangles, [0, 0, 1000, 1000], [500, 500], 1600, 200]));
  console.log(`timing viewField 200 x 200: TS ${tsView.toFixed(1)} ms, module ${modView.toFixed(1)} ms`);
  const tsFig = time(() => triangleFiguresTs(surf, at, 0));
  const modFig = time(() => wasm.strict(106, [flatPts3(surf.points), surf.triangles, flatPts3(surf.points), surf.triangles, 0]));
  console.log(`timing triangleFigures, 10,000-point surface: TS ${tsFig.toFixed(1)} ms, module ${modFig.toFixed(1)} ms`);
}

console.log(`balancedPad answers: ${JSON.stringify(answers)}`);
console.log(`siteGrading: ${cases} cases, ${nonEmpty} non-empty`);
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("siteGrading wasm ok");
