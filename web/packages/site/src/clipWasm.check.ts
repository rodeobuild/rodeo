// Checks site.wasm (the Rust in ../rust, module 3: clip.rs, ops 301 to 303) against clip.ts's TypeScript bodies
// (clipPolygonTs, clipPolylineTs, clipPolygonWithHolesTs): the same values to the bit, on seeded made-up polygons (star-
// shaped, self-crossing, with holes that meet the box, miss it or are too small), polylines (crossing, inside, outside,
// touching the edges, repeated points) and rectangles (large, small, touching). A polygon-clipping error is handed to the
// TypeScript, which throws it: the check expects the throw from both. Then times the TypeScript against the module on a
// 2,000-point polygon with a hole. Run from web/:
//   npx tsx packages/site/src/clipWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { clipPolygonTs, clipPolygonWithHolesTs, clipPolylineTs, type Rect } from "./clip.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
const THREW: symbol = Symbol("threw");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript (or it throws). */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch {
    return HANDED;
  }
}
/** A TypeScript body's answer, or THREW when it throws. */
function tsOr(f: () => unknown): unknown {
  try {
    return f();
  } catch {
    return THREW;
  }
}

/** A made-up polygon: star-shaped around c, or (kind 1) with a crossing pair of corners, or (kind 2) with repeats. */
function polygon(rand: () => number, c: Pt, r: number, n: number, kind: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.2;
    const rr = r * (0.3 + rand() * 0.9);
    out.push({ x: c.x + rr * Math.cos(a), y: c.y + rr * Math.sin(a) });
  }
  if (kind === 1 && out.length > 4) {
    const t = out[1];
    out[1] = out[3];
    out[3] = t;
  }
  if (kind === 2 && out.length > 2) out.splice(1, 0, { ...out[0] });
  return out;
}

for (let seed = 1; seed <= 150; seed++) {
  const rand = prng(seed * 31337);
  const x0 = (rand() - 0.5) * 1000;
  const y0 = (rand() - 0.5) * 1000;
  const rect: Rect = {
    x0,
    y0,
    x1: x0 + (seed % 7 === 0 ? 0.5 : 50 + rand() * 900),
    y1: y0 + (seed % 11 === 0 ? 0.5 : 50 + rand() * 900),
  };
  const c: Pt = { x: rect.x0 + rand() * (rect.x1 - rect.x0), y: rect.y0 + rand() * (rect.y1 - rect.y0) };
  const kind = seed % 3;
  const poly = polygon(rand, c, 50 + rand() * 600, 3 + Math.floor(rand() * 40), kind);

  // polygon: cut to the rectangle
  const wantP = clipPolygonTs(poly, rect);
  const gotP = strictOr(301, [flatPts2(poly), [rect.x0, rect.y0, rect.x1, rect.y1]]);
  check(gotP !== HANDED && same(gotP, wantP), `clipPolygon seed ${seed} kind ${kind}`);
  cases++;
  if (wantP) nonEmpty++;

  // polyline: a random walk over the rectangle's neighbourhood, some segments inside, some crossing, some out
  const m = 2 + Math.floor(rand() * 30);
  const line: Pt[] = [];
  for (let i = 0; i < m; i++) {
    if (seed % 4 === 0 && i > 0 && rand() < 0.2) {
      line.push({ ...line[line.length - 1] });
      continue;
    }
    line.push({ x: rect.x0 - 200 + rand() * (rect.x1 - rect.x0 + 400), y: rect.y0 - 200 + rand() * (rect.y1 - rect.y0 + 400) });
  }
  const wantL = clipPolylineTs(line, rect);
  const gotL = strictOr(302, [flatPts2(line), [rect.x0, rect.y0, rect.x1, rect.y1]]);
  check(gotL !== HANDED && same(gotL, wantL), `clipPolyline seed ${seed}`);
  cases++;
  if (wantL.length) nonEmpty++;

  // polygon with holes: holes that meet the box, miss it, or are too small to count
  const holes: Pt[][] = [];
  const hc = 1 + Math.floor(rand() * 3);
  for (let h = 0; h < hc; h++) {
    const hcen: Pt = { x: rect.x0 + rand() * (rect.x1 - rect.x0) * 1.4 - 0.2 * (rect.x1 - rect.x0), y: rect.y0 + rand() * (rect.y1 - rect.y0) };
    holes.push(polygon(rand, hcen, 10 + rand() * 120, h === 2 ? 2 : 3 + Math.floor(rand() * 8), 0));
  }
  const outer = polygon(rand, c, 300 + rand() * 500, 8 + Math.floor(rand() * 30), 0);
  const wantH = tsOr(() => clipPolygonWithHolesTs(outer, holes, rect));
  const gotH = strictOr(303, [flatPts2(outer), holes.map((h) => flatPts2(h)), [rect.x0, rect.y0, rect.x1, rect.y1]]);
  if (wantH === THREW) check(gotH === HANDED, `clipPolygonWithHoles seed ${seed}: the TypeScript throws, the module must hand over`);
  else check(gotH !== HANDED && same(gotH, wantH), `clipPolygonWithHoles seed ${seed}`);
  cases++;
  if (Array.isArray(wantH) && wantH.length) nonEmpty++;
}

// timings: a 2,000-point polygon with a hole, cut to a box that takes part of it
{
  const rand = prng(99);
  const poly = polygon(rand, { x: 0, y: 0 }, 500, 2000, 0);
  const hole = polygon(rand, { x: 100, y: 50 }, 80, 40, 0);
  const rect: Rect = { x0: -300, y0: -300, x1: 300, y1: 300 };
  const time = (f: () => unknown): number => {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsP = time(() => clipPolygonWithHolesTs(poly, [hole], rect));
  const modP = time(() => wasm.strict(303, [flatPts2(poly), [flatPts2(hole)], [rect.x0, rect.y0, rect.x1, rect.y1]]));
  console.log(`timing clipPolygonWithHoles, 2,000 points: TS ${tsP.toFixed(2)} ms, module ${modP.toFixed(2)} ms`);
  const tsS = time(() => clipPolygonTs(poly, rect));
  const modS = time(() => wasm.strict(301, [flatPts2(poly), [rect.x0, rect.y0, rect.x1, rect.y1]]));
  console.log(`timing clipPolygon, 2,000 points: TS ${tsS.toFixed(3)} ms, module ${modS.toFixed(3)} ms`);
}

console.log(`clip: ${cases} cases, ${nonEmpty} non-empty`);
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("clip wasm ok");
