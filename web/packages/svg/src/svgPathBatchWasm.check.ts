// Checks svgFromGather's batched paths against the TypeScript. Part 1: svg.wasm's path operations (41 to 44) and
// dashPattern (43) compared with the TypeScript bodies on seeded point lists, strictly (wasm.strict throws where the
// module would fall back, so a broken module cannot pass on its fallback). Part 2: seeded made-up drawings written
// with the module on (every path of a walk in one call) and off (the TypeScript alone), which must give the same parts.
// Run: npx tsx packages/svg/src/svgPathBatchWasm.check.ts (from web/).

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { openVwx } from "@rodeo.build/vwx";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import type { NewShape, Pt } from "@rodeo.build/vwx/types";
import {
  dashPatternTs,
  designShown,
  gatherSvg,
  pathBatchStats,
  pathDataTs,
  svgFromGather,
  visiblePathDataTs,
} from "./write.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../svg.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) throw new Error("svg.wasm did not start");

let failures = 0;
const t0 = performance.now();

function fail(label: string, detail: string): void {
  failures++;
  if (failures <= 30) console.log(`FAIL ${label}: ${detail.slice(0, 300)}`);
}

/** A seeded generator (xorshift32), so every seed draws the same case. */
function rng(seed: number): () => number {
  let s = ((seed * 2654435761) >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const SCALES = [1, 0.5, 1e-6, 1e6, 1e-9, 1e9, 1e12, 1e-12, 37.125];
const SPECIAL = [0, -0, 1, -1, 0.0005, 1.2345, -2.0005, 1e21, -1e-7, NaN, Infinity, -Infinity];

/** Points of one of the shapes a drawing makes: a line, a polyline, an arc or a curve sampled, or a degenerate list. */
function randomPoints(r: () => number): Pt[] {
  const scale = SCALES[Math.floor(r() * SCALES.length)];
  const coord = (): number => {
    const k = r();
    if (k < 0.06) return SPECIAL[Math.floor(r() * SPECIAL.length)];
    if (k < 0.25) return (Math.floor(r() * 20000) / 1000 + 0.0005) * scale; // ties at the third decimal
    return (r() * 2 - 1) * 500 * scale;
  };
  const kind = Math.floor(r() * 8);
  if (kind === 0) return [{ x: coord(), y: coord() }, { x: coord(), y: coord() }];
  if (kind === 1) {
    const n = 2 + Math.floor(r() * 11);
    return Array.from({ length: n }, () => ({ x: coord(), y: coord() }));
  }
  if (kind === 2) {
    // an arc sampled as a polyline: centre, radius, sweep
    const cx = coord();
    const cy = coord();
    const rad = 1 + r() * 200 * scale;
    const n = 2 + Math.floor(r() * 63);
    const sweep = [360, 90, 200, 0.5][Math.floor(r() * 4)] * (Math.PI / 180);
    return Array.from({ length: n }, (_, i) => ({ x: cx + rad * Math.cos((sweep * i) / (n - 1)), y: cy + rad * Math.sin((sweep * i) / (n - 1)) }));
  }
  if (kind === 3) {
    // a cubic curve sampled at 16 steps
    const c = Array.from({ length: 4 }, () => ({ x: coord(), y: coord() }));
    return Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      return { x: w[0] * c[0].x + w[1] * c[1].x + w[2] * c[2].x + w[3] * c[3].x, y: w[0] * c[0].y + w[1] * c[1].y + w[2] * c[2].y + w[3] * c[3].y };
    });
  }
  if (kind === 4) return r() < 0.5 ? [] : [{ x: coord(), y: coord() }];
  if (kind === 5) return Array.from({ length: 2 + Math.floor(r() * 3) }, () => ({ x: Math.round(coord()), y: Math.round(coord()) }));
  // a long run (up to a few thousand points), so the batch's point lists are not all short
  const n = 200 + Math.floor(r() * 2000);
  return Array.from({ length: n }, (_, i) => ({ x: Math.sin(i * 0.37) * 100 * scale, y: Math.cos(i * 0.21) * 100 * scale + i * 0.01 }));
}

/** Hidden segment indexes: none, a few, duplicates and indexes past the end. */
function randomHidden(r: () => number, n: number): number[] {
  if (r() < 0.4) return [];
  const k = 1 + Math.floor(r() * 4);
  return Array.from({ length: k }, () => Math.floor(r() * (n + 3)));
}

function flatOf(points: Pt[]): number[] {
  const out: number[] = [];
  for (const p of points) out.push(p.x, p.y);
  return out;
}

// ---- part 1: the path operations, one case at a time, and the batch of many ------------------------------------------

const SEEDS = 1500;
let seeds = 0;
const batch: { closed: boolean; points: Pt[]; hidden: number[] | null; want: string }[] = [];
for (let seed = 0; seed < SEEDS; seed++) {
  const r = rng(seed + 1);
  seeds++;
  const points = randomPoints(r);
  const closed = r() < 0.5;
  const hidden = r() < 0.5 ? randomHidden(r, points.length) : null;
  const flat = flatOf(points);
  const label = `seed ${seed} (${points.length} points, closed ${closed}, hidden ${hidden ? hidden.join(",") : "none"})`;
  try {
    // operation 41 (pathData) against pathDataTs
    const want41 = pathDataTs(points, closed);
    const got41 = wasm.strict(41, [closed ? 1 : 0, flat]);
    if (got41 !== want41) fail(`41 ${label}`, `${JSON.stringify(want41)} against ${JSON.stringify(got41)}`);
    // operation 42 (visiblePathData) against visiblePathDataTs, only where there are hidden segments
    if (hidden) {
      const want42 = visiblePathDataTs(points, hidden, closed);
      const got42 = wasm.strict(42, [closed ? 1 : 0, hidden, flat]);
      if (got42 !== want42) fail(`42 ${label}`, `${JSON.stringify(want42)} against ${JSON.stringify(got42)}`);
    }
    // the requests the walk would defer: the TypeScript decides null (pathDataTs: fewer than two points; the visible
    // path: no segment drawn), and the batch carries the rest
    if (want41 !== null) batch.push({ closed, points, hidden: null, want: want41 });
    if (hidden) {
      const want = visiblePathDataTs(points, hidden, closed);
      if (want !== null) batch.push({ closed, points, hidden, want });
    }
  } catch (e) {
    fail(label, `threw ${(e as Error).message}`);
  }
  // operation 43 (dashPattern) against dashPatternTs, for a dash list of odd or even length at this scale
  const dashes = Array.from({ length: Math.floor(r() * 6) }, () => (r() < 0.15 ? 0 : r() * 4 * (r() < 0.1 ? 1e9 : 1)));
  const scale = SCALES[Math.floor(r() * SCALES.length)];
  const want43 = dashPatternTs(-1, new Map([[-1, dashes]]), scale);
  const got43 = wasm.strict(43, [1, scale, dashes]);
  if (JSON.stringify(got43) !== JSON.stringify(want43)) fail(`43 seed ${seed}`, `${JSON.stringify(want43)} against ${JSON.stringify(got43)}`);
  const want43n = dashPatternTs(undefined, new Map(), scale);
  const got43n = wasm.strict(43, [0, scale, []]);
  if (want43n !== got43n) fail(`43 solid seed ${seed}`, `${JSON.stringify(want43n)} against ${JSON.stringify(got43n)}`);
}

// the batch: every request of the seeds in one call, against the TypeScript's text for each
{
  const hdr: number[] = [];
  const flat: number[] = [];
  for (const q of batch) {
    hdr.push(q.hidden ? 1 : 0, q.closed ? 1 : 0, q.points.length, q.hidden ? q.hidden.length : 0);
    if (q.hidden) for (const h of q.hidden) hdr.push(h);
    for (const p of q.points) flat.push(p.x, p.y);
  }
  const got = wasm.strict(44, [hdr, flat]) as unknown[];
  if (!Array.isArray(got) || got.length !== batch.length) {
    fail("44 batch", `${Array.isArray(got) ? got.length : "no list"} answers for ${batch.length} requests`);
  } else {
    batch.forEach((q, k) => {
      if (got[k] !== q.want) fail(`44 request ${k}`, `${JSON.stringify(q.want)} against ${JSON.stringify(got[k])}`);
    });
  }
  console.log(`batch: ${batch.length} requests in one call`);
}

// a request the module cannot answer (a cut-short header) must throw under strict, never answer
{
  let threw = false;
  try {
    wasm.strict(44, [[1, 0, 5, 0], [0, 0]]);
  } catch {
    threw = true;
  }
  if (!threw) fail("44 cut short", "answered a cut-short batch");
}

console.log(`part 1: ${seeds} seeds, the path operations and the batch, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

// ---- part 2: whole drawings, module on against off --------------------------------------------------------------------

const DRAWINGS = 1000;
const LABELS = ["plain", "a&b<c>", "é 日本", "x"];
let drawnWithPaths = 0;
const before = pathBatchStats();
for (let d = 0; d < DRAWINGS; d++) {
  const r = rng(50000 + d);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const doc = openVwx(blankDrawing("mm"), `made-up-${d}.vwx`);
  const layer = doc.doc.layers()[0].id;
  const shapes: NewShape[] = [];
  const attrs: Record<string, unknown>[] = [];
  const count = 4 + Math.floor(r() * 12);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(r() * 300) - 50;
    const y = Math.floor(r() * 300) - 50;
    const k = Math.floor(r() * 4);
    if (k === 0) shapes.push({ kind: "line", a: { x, y }, b: { x: x + 60, y: y + 7 } });
    else if (k === 1) shapes.push({ kind: "polygon", points: [{ x, y }, { x: x + 30, y }, { x: x + 15, y: y + 25 }], closed: true });
    else if (k === 2) shapes.push({ kind: "polyline", points: [{ x, y }, { x: x + 30, y: y + 20 }, { x: x + 50, y }, { x: x + 9.0005, y: y + 4 }], closed: r() < 0.5, hidden: r() < 0.6 ? [1] : [0, 2] });
    else shapes.push({ kind: "rect", x0: x, y0: y, x1: x + 40, y1: y + 25 });
    attrs.push({ fillPattern: pick([0, 1, 35]), fillFore: pick([257, 258]), penFore: 257, lineStyle: pick([2, -1, -2]), lineWeight: pick([0, 4]) });
  }
  if (r() < 0.2) shapes.push({ kind: "text", at: { x: 5, y: 5 }, text: pick(LABELS), height: 8, hAlign: 1, angle: 0 } as NewShape);
  try {
    doc.addObjects(layer, shapes, undefined, attrs as never);
  } catch (e) {
    console.log(`skip made-up drawing ${d}: ${(e as Error).message}`);
    continue;
  }
  const g = gatherSvg(doc.doc, designShown(doc.doc));
  const on = svgFromGather(g);
  await wasm.use(null);
  let off: string[];
  try {
    off = svgFromGather(g);
  } finally {
    await wasm.use(bytes);
  }
  if (!wasm.inUse()) throw new Error("svg.wasm did not restart");
  drawnWithPaths++;
  const diff = differ(off, on);
  if (diff) fail(`drawing ${d}`, diff);
}
const after = pathBatchStats();
console.log(`drawings: ${drawnWithPaths} written both ways; batched path calls ${after.calls - before.calls}, paths ${after.paths - before.paths}`);
if (after.calls - before.calls === 0) fail("coverage", "no drawing batched a path");

console.log(failures === 0 ? `all checks passed (${seeds} seeds, ${drawnWithPaths} drawings, ${((performance.now() - t0) / 1000).toFixed(1)} s)` : `${failures} failures`);
if (failures > 0) process.exit(1);
