// Checks geom.wasm's edge snap query (../rust/src/snap.rs, module 14, op 1400) against snapCore.ts's edgeSnapTs, and
// both against the object-snap tail as snap.ts ran it before the query moved (the reference below: the tangent loop,
// nearEdges, the crossings and the nearest points, folded one hit at a time). Seeded made-up drawings: lines, arcs,
// ellipses, polylines, parallel and collinear and duplicate edges, degenerate edges, excluded and hidden owners, empty
// sets, and sets of 200 and more near edges. Every query is answered by the module with wasm.strict (no fallback), and
// the answer must match element for element and the final hit must match the reference. Then times one query with 200
// near edges, TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/snapCoreWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { distToSegment } from "./geom.ts";
import {
  arcChordsNear,
  crossing,
  edgeSnapTs,
  END_PX,
  hitAt,
  MAX_NEAR_EDGES,
  nearestOn,
  packEdgeHead,
  packEdges,
  perpendicularFoot,
  perpendicularPoints,
  prefer,
  snapHitOf,
  tangentPoints,
  type ArcSpan,
  type SnapHit,
  type SnapSeg,
} from "./snapCore.ts";

let failures = 0;
let queries = 0;
let nonEmpty = 0;
let nearFull = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

interface RefEdge {
  readonly owner: string;
  readonly arc: ArcSpan | null;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

interface Kinds {
  readonly intersection: boolean;
  readonly nearest: boolean;
  readonly tangent: boolean;
}

/** snap.ts's object-snap tail as it ran before the edge query moved: the reference the module must match. */
function reference(
  p: Pt,
  r: number,
  scale: number,
  edges: readonly RefEdge[],
  skip: ReadonlySet<string>,
  from: Pt | null,
  on: Kinds,
  best0: SnapHit | null,
): { best: SnapHit | null; near: number } {
  let best = best0;
  if (from && on.tangent) {
    for (const e of edges) {
      if (skip.has(e.owner)) continue;
      if (e.arc) {
        for (const t of tangentPoints(from, e.arc)) best = prefer(best, hitAt(p, t.x, t.y, "tangent", r));
        for (const q of perpendicularPoints(from, e.arc)) best = prefer(best, hitAt(p, q.x, q.y, "perpendicular", r));
      } else {
        const q = perpendicularFoot(from, e);
        if (q) best = prefer(best, hitAt(p, q.x, q.y, "perpendicular", r));
      }
    }
  }
  if (!on.intersection && !on.nearest) return { best, near: 0 };
  const found: { seg: SnapSeg; d: number }[] = [];
  for (const e of edges) {
    if (skip.has(e.owner)) continue;
    if (e.arc === null) {
      const d = distToSegment(p, { x: e.ax, y: e.ay }, { x: e.bx, y: e.by });
      if (d <= r) found.push({ seg: e, d });
    } else {
      arcChordsNear(found, e.arc, p, r, scale);
    }
  }
  found.sort((a, b) => a.d - b.d);
  const near = found.slice(0, MAX_NEAR_EDGES).map((f) => f.seg);
  const eps = END_PX / scale;
  for (let i = 0; on.intersection && i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const x = crossing(near[i], near[j], eps);
      if (x) best = prefer(best, hitAt(p, x.x, x.y, "intersection", r));
    }
  }
  if (best === null && on.nearest) {
    for (const s of near) {
      const q = nearestOn(p, s);
      best = prefer(best, hitAt(p, q.x, q.y, "nearest", r));
    }
  }
  return { best, near: near.length };
}

function sameHit(a: SnapHit | null, b: SnapHit | null): boolean {
  if (a === null || b === null) return a === b;
  return Object.is(a.x, b.x) && Object.is(a.y, b.y) && a.kind === b.kind && Object.is(a.rank, b.rank) && Object.is(a.d, b.d);
}

function sameArray(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function randomEdges(rand: () => number, n: number): RefEdge[] {
  const out: RefEdge[] = [];
  const straights: RefEdge[] = [];
  let last = { x: rand() * 100, y: rand() * 100 };
  const owners = (): string => `o${Math.floor(rand() * 12)}`;
  for (let i = 0; i < n; i++) {
    const roll = rand();
    if (roll < 0.25) {
      // a polyline: this edge starts where the last one ended
      const b = { x: last.x + (rand() - 0.5) * 60, y: last.y + (rand() - 0.5) * 60 };
      const e = { owner: owners(), arc: null, ax: last.x, ay: last.y, bx: b.x, by: b.y };
      out.push(e);
      straights.push(e);
      last = b;
    } else if (roll < 0.45) {
      const a = { x: rand() * 100, y: rand() * 100 };
      const b = { x: rand() * 100, y: rand() * 100 };
      const e = { owner: owners(), arc: null, ax: a.x, ay: a.y, bx: b.x, by: b.y };
      out.push(e);
      straights.push(e);
    } else if (roll < 0.55 && straights.length) {
      // parallel: the same direction, shifted sideways
      const s = straights[Math.floor(rand() * straights.length)];
      const off = 0.5 + rand() * 2;
      const dx = s.bx - s.ax;
      const dy = s.by - s.ay;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * off;
      const ny = (dx / len) * off;
      const e = { owner: owners(), arc: null, ax: s.ax + nx, ay: s.ay + ny, bx: s.bx + nx, by: s.by + ny };
      out.push(e);
      straights.push(e);
    } else if (roll < 0.63 && straights.length) {
      // collinear and overlapping: the same line, a different owner
      const s = straights[Math.floor(rand() * straights.length)];
      const e = { owner: owners(), arc: null, ax: s.ax, ay: s.ay, bx: s.bx, by: s.by };
      out.push(e);
      straights.push(e);
    } else if (roll < 0.66) {
      // degenerate: a zero-length edge
      const a = { x: rand() * 100, y: rand() * 100 };
      out.push({ owner: owners(), arc: null, ax: a.x, ay: a.y, bx: a.x, by: a.y });
    } else {
      const c = { x: rand() * 100, y: rand() * 100 };
      const rx = 1 + rand() * 30;
      const ry = rand() < 0.3 ? rx * (0.5 + rand()) : rx;
      const sweepRoll = rand();
      const sweep = sweepRoll < 0.25 ? 2 * Math.PI : sweepRoll < 0.5 ? (rand() * 2 - 1) * 2 * Math.PI : sweepRoll < 0.75 ? 1e-3 : -Math.PI;
      out.push({ owner: owners(), arc: { cx: c.x, cy: c.y, rx, ry, a0: (rand() * 2 - 1) * 2 * Math.PI, sweep }, ax: 0, ay: 0, bx: 0, by: 0 });
    }
  }
  return out;
}

function randomPoint(rand: () => number, edges: readonly RefEdge[]): Pt {
  const roll = rand();
  const straights = edges.filter((e) => e.arc === null);
  if (roll < 0.3 && straights.length) {
    const s = straights[Math.floor(rand() * straights.length)];
    return { x: s.bx, y: s.by };
  }
  if (roll < 0.4) {
    const arcs = edges.filter((e) => e.arc !== null);
    if (arcs.length) {
      const a = arcs[Math.floor(rand() * arcs.length)].arc!;
      return { x: a.cx, y: a.cy };
    }
  }
  return { x: rand() * 100, y: rand() * 100 };
}

function runQuery(
  p: Pt,
  r: number,
  scale: number,
  edges: readonly RefEdge[],
  skip: ReadonlySet<string>,
  from: Pt | null,
  on: Kinds,
  best0: SnapHit | null,
  label: string,
): number {
  queries++;
  const tangentOn = from !== null && on.tangent;
  const head = packEdgeHead(p, r, scale, tangentOn ? from : null, on.intersection, on.nearest, best0 === null);
  const geo = packEdges(edges, (e) => skip.has(e.owner));
  const tsOut = edgeSnapTs(head, geo);
  let modOut: ArrayLike<number> | null = null;
  try {
    modOut = wasm.strict(1400, [head, geo]) as ArrayLike<number>;
  } catch (err) {
    check(false, `${label}: the module threw (${(err as Error).message})`);
    return 0;
  }
  check(sameArray(modOut, tsOut), `${label}: the module's answer is the TypeScript's`);
  const ref = reference(p, r, scale, edges, skip, from, on, best0);
  const fin = [0, 1, 2].reduce<SnapHit | null>((b, k) => prefer(b, snapHitOf(modOut!, k)), best0);
  check(sameHit(fin, ref.best), `${label}: the final hit is the reference's`);
  if (ref.best !== null) nonEmpty++;
  if (ref.near >= MAX_NEAR_EDGES) nearFull++;
  return ref.near;
}

const cases: string[] = [];

// seeded made-up drawings
for (let seed = 1; seed <= 1500; seed++) {
  const rand = prng(seed * 7919);
  const sizes = [0, 1, 2, 3, 8, 30, 120, 260, 400];
  const n = sizes[Math.floor(rand() * sizes.length)];
  const edges = randomEdges(rand, n);
  const skip = new Set<string>();
  for (let k = 0; k < 12; k++) if (rand() < 0.2) skip.add(`o${k}`);
  const p = randomPoint(rand, edges);
  const r = [0.5, 3, 10, 25, 60][Math.floor(rand() * 5)] * (0.5 + rand());
  const scale = [0.25, 1, 3, 8][Math.floor(rand() * 4)] * (0.5 + rand());
  const from = rand() < 0.4 ? null : randomPoint(rand, edges);
  const on: Kinds = { intersection: rand() < 0.8, nearest: rand() < 0.7, tangent: rand() < 0.7 };
  // the points fold before the edge query: none, or a point or two in reach
  let best0: SnapHit | null = null;
  if (rand() < 0.5) {
    const q = { x: p.x + (rand() - 0.5) * r, y: p.y + (rand() - 0.5) * r };
    best0 = hitAt(p, q.x, q.y, "end", r);
  }
  cases.push(`seed ${seed} n=${n}`);
  runQuery(p, r, scale, edges, skip, from, on, best0, `seed ${seed}`);
}

// 200 and more near edges: every edge within the radius of the cursor
for (let seed = 1; seed <= 80; seed++) {
  const rand = prng(seed * 104729);
  const edges = randomEdges(rand, 300 + Math.floor(rand() * 100)).map((e) =>
    e.arc === null
      ? { ...e, ax: e.ax * 0.2, ay: e.ay * 0.2, bx: e.bx * 0.2, by: e.by * 0.2 }
      : { ...e, arc: { ...e.arc!, cx: e.arc!.cx * 0.2, cy: e.arc!.cy * 0.2, rx: e.arc!.rx * 0.2, ry: e.arc!.ry * 0.2 } },
  );
  const near = runQuery({ x: 10, y: 10 }, 20, 1 + rand(), edges, new Set(), { x: 2, y: 3 }, { intersection: true, nearest: true, tangent: true }, null, `full ${seed}`);
  check(near >= MAX_NEAR_EDGES || edges.length < 200, `full ${seed}: 200 near edges reached (${near})`);
}

check(nonEmpty >= 300, `enough non-empty answers (${nonEmpty})`);
check(queries >= 1000, `at least 1000 queries compared (${queries})`);

// timing: one query with 200 near edges
const timeRand = prng(4242);
const timed: RefEdge[] = [];
for (let i = 0; i < 400; i++) {
  const a = { x: timeRand() * 20, y: timeRand() * 20 };
  const b = { x: timeRand() * 20, y: timeRand() * 20 };
  timed.push({ owner: `t${i % 7}`, arc: null, ax: a.x, ay: a.y, bx: b.x, by: b.y });
}
const tp = { x: 10, y: 10 };
const tr = 30;
const tOn: Kinds = { intersection: true, nearest: true, tangent: false };
const thead = packEdgeHead(tp, tr, 1, null, true, true, true);
const tgeo = packEdges(timed, () => false);
const tsRef = reference(tp, tr, 1, timed, new Set(), null, tOn, null);
check(tsRef.near === MAX_NEAR_EDGES, `timed query has 200 near edges (${tsRef.near})`);
const reps = 9;
let tsBest = Infinity;
let modBest = Infinity;
for (let k = 0; k < reps; k++) {
  const t0 = performance.now();
  edgeSnapTs(thead, tgeo);
  tsBest = Math.min(tsBest, performance.now() - t0);
}
for (let k = 0; k < reps; k++) {
  const t0 = performance.now();
  wasm.strict(1400, [thead, tgeo]);
  modBest = Math.min(modBest, performance.now() - t0);
}
console.log(`timed query (400 edges, 200 near, intersection and nearest): TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms (best of ${reps})`);

console.log(`queries ${queries}, non-empty answers ${nonEmpty}, queries with ${MAX_NEAR_EDGES}+ near edges ${nearFull}, cases ${cases.length}`);
if (failures > 0) {
  console.log(`${failures} failures`);
  process.exitCode = 1;
} else {
  console.log("all checks passed");
}
