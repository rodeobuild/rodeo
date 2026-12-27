// Checks the snap grids held in geom.wasm (snapHeld.ts: module 14, ops 1401 to 1409, snapheld.rs). The module makes a
// layer's items from flat shapes and keeps them in two grids (points and edges) that it updates edit by edit; a query
// must give what BoxGrid gives over the same flats (snapGrid.ts), element for element and in the same order: the
// points near a window, the edges near a window, and op 1400's answer (edgeSnapTs over the copied candidates).
// Seeded made-up layers: 1,000 small layers, each with a fresh build, 3 to 8 edits (batches taken out and put in, the
// order kept as the snap layer keeps it), resets (a visibility change), skip sets that change between queries, owners
// shared by many flats, degenerate and duplicate shapes, arcs with no radius. A large layer (10,000 objects) with edits
// and a 200-near window. Then a module started again between calls (every op answers -1 or NO_WASM, and a fresh pair
// works), the held count back to its start after 1,000 held and dropped and 1,000 collected (the run needs
// --expose-gc), and a timing of a 10k-object layer printed for the record. Run from web/:
//   node --expose-gc --import tsx packages/geom/src/snapHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { BoxGrid, FLAT_ARC, FLAT_NONE, FLAT_POLY, snapsOfFlat, type Edge, type FlatShape, type PointCand } from "./snapGrid.ts";
import { edgeSnapTs, packEdgeHead, packEdges } from "./snapCore.ts";
import { HeldSnaps } from "./snapHeld.ts";

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);

let checks = 0;
let failures = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}`);
  }
}

const KINDS = ["end", "mid", "center", "quadrant"];
const OWNERS = 60;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A made-up flat shape: a polyline, a closed poly, a rectangle, an arc (some with no radius, some full), or nothing. */
function randFlat(rand: () => number, extent: number): FlatShape {
  const owner = `o${Math.floor(rand() * OWNERS)}`;
  const x0 = rand() * extent;
  const y0 = rand() * extent;
  const t = rand();
  const none = { owner, kind: FLAT_NONE, xy: [] as number[], closed: false, rect: false, cx: 0, cy: 0, rx: 0, ry: 0, startDeg: 0, sweepDeg: 0, full: false, extra: [] as number[] };
  if (t < 0.1) {
    const rx = rand() < 0.05 ? 0 : rand() * extent * 0.15;
    const ry = rand() < 0.8 ? rx : rand() * extent * 0.15;
    return { ...none, kind: FLAT_ARC, cx: x0, cy: y0, rx, ry, startDeg: rand() * 360, sweepDeg: rand() < 0.3 ? 360 : rand() * 360 - 90, full: rand() < 0.3 };
  }
  if (t < 0.13) return none;
  if (t < 0.25) {
    const w = rand() * extent * 0.1;
    const h = rand() * extent * 0.1;
    return { ...none, kind: FLAT_POLY, rect: true, closed: true, xy: [x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h] };
  }
  const n = 2 + Math.floor(rand() * 5);
  const xy: number[] = [];
  for (let j = 0; j < n; j++) {
    if (j > 0 && rand() < 0.08) xy.push(xy[xy.length - 2], xy[xy.length - 1]);
    else xy.push(x0 + (rand() - 0.5) * extent * 0.25, y0 + (rand() - 0.5) * extent * 0.25);
  }
  return { ...none, kind: FLAT_POLY, closed: rand() < 0.5, xy };
}

function randFlats(rand: () => number, n: number, extent: number): FlatShape[] {
  const out: FlatShape[] = [];
  for (let i = 0; i < n; i++) out.push(randFlat(rand, extent));
  return out;
}

/** One flats batch made both ways: the module's ids and the TypeScript objects, in the same order. */
interface Batch {
  mp: number[];
  me: number[];
  rp: PointCand[];
  re: Edge[];
}

function addBatch(h: HeldSnaps, flats: FlatShape[]): Batch | null {
  const items = h.items(flats);
  const ref = snapsOfFlat(flats);
  if (items === null) return null;
  check(items.points.length === ref.points.length && items.edges.length === ref.edges.length, "the module makes as many items as the TypeScript");
  check(items.pointAt.every((v, i) => v === ref.pointAt[i]) && items.edgeAt.every((v, i) => v === ref.edgeAt[i]), "the batch's pointAt and edgeAt agree");
  return { mp: items.points, me: items.edges, rp: ref.points, re: ref.edges };
}

/** The module's points near a window against BoxGrid's, the skipped owners left out, in query order. */
function samePoints(h: HeldSnaps, grid: BoxGrid<PointCand>, win: number[], skipSet: Set<string>, sig: unknown[], what: string): void {
  const got = h.points(win[0], win[1], win[2], win[3], sig, (o) => skipSet.has(o));
  if (got === null) return check(false, `${what}: the module answers the points`);
  const want: number[] = [];
  for (const c of grid.query(win[0], win[1], win[2], win[3])) {
    if (skipSet.has(c.owner)) continue;
    want.push(c.x, c.y, KINDS.indexOf(c.kind));
  }
  let same = got.length === want.length;
  for (let i = 0; same && i < want.length; i++) same = Object.is(got[i], want[i]);
  check(same, `${what}: points near the window, in order (${got.length / 3} against ${want.length / 3})`);
}

/** The module's edge answer and edges near a window against snapCore's TypeScript over BoxGrid's candidates. */
function sameEdges(h: HeldSnaps, grid: BoxGrid<Edge>, p: { x: number; y: number }, r: number, scale: number, from: { x: number; y: number } | null, flags: [boolean, boolean, boolean], skipSet: Set<string>, sig: unknown[], what: string): void {
  const [inter, nearest, noPoint] = flags;
  const head = packEdgeHead(p, r, scale, from, inter, nearest, noPoint);
  const skipped = (o: string) => skipSet.has(o);
  const got = h.answer(head, sig, skipped);
  if (got === null) return check(false, `${what}: the module answers the edges`);
  const want = edgeSnapTs(head, packEdges(grid.query(p.x - r, p.y - r, p.x + r, p.y + r), (e) => skipped(e.owner)));
  let same = got.length === want.length;
  for (let i = 0; same && i < want.length; i++) same = Object.is(got[i], want[i]);
  check(same, `${what}: op 1400's answer over the held grid`);
  const geo = h.edges(p.x - r, p.y - r, p.x + r, p.y + r);
  if (geo === null) return check(false, `${what}: the module answers the edges near`);
  const wantGeo = packEdges(grid.query(p.x - r, p.y - r, p.x + r, p.y + r), () => false);
  let geoSame = geo.length === wantGeo.length;
  for (let i = 0; geoSame && i < wantGeo.length; i++) geoSame = Object.is(geo[i], wantGeo[i]);
  check(geoSame, `${what}: edges near the window, in order`);
}

/** op 1410 (one pointer move): the points in the window with the kinds that are on, and the answer for the head whose
 *  noPointHit is worked out here from those points, against the same parts computed in TypeScript. */
function sameGesture(h: HeldSnaps, refP: BoxGrid<PointCand>, refE: BoxGrid<Edge>, p: { x: number; y: number }, r: number, scale: number, from: { x: number; y: number } | null, kinds: [boolean, boolean, boolean], inter: boolean, nearest: boolean, wantAnswer: boolean, skipSet: Set<string>, sig: unknown[], what: string): void {
  const win: [number, number, number, number] = [p.x - r, p.y - r, p.x + r, p.y + r];
  const skipped = (o: string) => skipSet.has(o);
  const head = packEdgeHead(p, r, scale, from, inter, nearest, false).subarray(0, 9);
  const got = h.gesture(win, head, [kinds[0], kinds[1], kinds[2], wantAnswer], sig, skipped);
  if (got === null) return check(false, `${what}: the module answers the gesture`);
  const wantPts: number[] = [];
  let noPoint = true;
  for (const c of refP.query(win[0], win[1], win[2], win[3])) {
    if (skipSet.has(c.owner)) continue;
    const k = KINDS.indexOf(c.kind);
    // a quadrant is on with the centres
    if (!(k === 3 ? kinds[2] : kinds[k])) continue;
    wantPts.push(c.x, c.y, k);
    if (Math.hypot(c.x - p.x, c.y - p.y) <= r) noPoint = false;
  }
  let same = got.points.length === wantPts.length;
  for (let i = 0; same && i < wantPts.length; i++) same = Object.is(got.points[i], wantPts[i]);
  check(same, `${what}: gesture points (${got.points.length / 3} against ${wantPts.length / 3})`);
  if (!wantAnswer) return check(got.answer.length === 0, `${what}: no answer when none is wanted`);
  const fullHead = packEdgeHead(p, r, scale, from, inter, nearest, noPoint);
  const want = edgeSnapTs(fullHead, packEdges(refE.query(win[0], win[1], win[2], win[3]), (e) => skipped(e.owner)));
  let answerSame = got.answer.length === want.length;
  for (let i = 0; answerSame && i < want.length; i++) answerSame = Object.is(got.answer[i], want[i]);
  check(answerSame, `${what}: gesture answer (noPointHit ${noPoint})`);
}

function queries(h: HeldSnaps, refP: BoxGrid<PointCand>, refE: BoxGrid<Edge>, rand: () => number, extent: number, count: number, what: string): void {
  for (let q = 0; q < count; q++) {
    const p = { x: (rand() - 0.1) * extent, y: (rand() - 0.1) * extent };
    const r = 1 + rand() * extent * 0.04;
    const scale = 0.5 + rand() * 3;
    const from = rand() < 0.5 ? { x: rand() * extent, y: rand() * extent } : null;
    const skipSet = new Set<string>();
    const k = Math.floor(rand() * 6);
    for (let i = 0; i < k; i++) skipSet.add(`o${Math.floor(rand() * OWNERS)}`);
    const sig: unknown[] = [skipSet];
    const win = [p.x - r, p.y - r, p.x + r, p.y + r];
    samePoints(h, refP, win, skipSet, sig, `${what} q${q}`);
    sameEdges(h, refE, p, r, scale, from, [rand() < 0.8, rand() < 0.8, rand() < 0.3], skipSet, sig, `${what} q${q}`);
    const kinds: [boolean, boolean, boolean] = [rand() < 0.8, rand() < 0.8, rand() < 0.6];
    sameGesture(h, refP, refE, p, r, scale, from, kinds, rand() < 0.6, rand() < 0.6, rand() < 0.85, skipSet, sig, `${what} q${q} gesture`);
  }
}

// ---- 1,000 small layers: a build, then edits, resets and queries ----
const base = wasm.held();
const LAYERS = 1000;
for (let L = 0; L < LAYERS; L++) {
  const rand = rng(1000 + L);
  const extent = 200 + rand() * 1800;
  const h = new HeldSnaps();
  check(h.open(), `layer ${L}: a pair of grids opens`);
  const refP = new BoxGrid<PointCand>();
  const refE = new BoxGrid<Edge>();
  let layer: Batch[] = [];

  const first = addBatch(h, randFlats(rand, 3 + Math.floor(rand() * 38), extent));
  if (!first) break;
  check(h.update([], first.mp, [], first.me), `layer ${L}: the first build is put in the grids`);
  refP.update([], first.rp);
  refE.update([], first.re);
  layer.push(first);
  queries(h, refP, refE, rand, extent, 6, `layer ${L} build`);

  const edits = 3 + Math.floor(rand() * 6);
  for (let e = 0; e < edits; e++) {
    if (rand() < 0.12) {
      // a visibility change: the grids are built over nothing, then the layer again
      check(h.reset(), `layer ${L} edit ${e}: the grids reset`);
      refP.build([]);
      refE.build([]);
      layer = [];
    } else {
      const taken = new Set<number>();
      const want = 1 + Math.floor(rand() * Math.min(3, layer.length));
      for (let i = 0; i < want && layer.length; i++) taken.add(Math.floor(rand() * layer.length));
      const gone = layer.filter((_, i) => taken.has(i));
      layer = layer.filter((_, i) => !taken.has(i));
      const added = addBatch(h, randFlats(rand, Math.floor(rand() * 12), extent));
      if (!added) break;
      const gp = gone.flatMap((b) => b.mp);
      const ge = gone.flatMap((b) => b.me);
      check(h.update(gp, added.mp, ge, added.me), `layer ${L} edit ${e}: the module takes the edit`);
      refP.update(gone.flatMap((b) => b.rp), added.rp);
      refE.update(gone.flatMap((b) => b.re), added.re);
      layer.push(added);
    }
    queries(h, refP, refE, rand, extent, 4, `layer ${L} edit ${e}`);
  }
  check(h.points(0, 0, extent, extent, [], () => false) !== null, `layer ${L}: the points answer after the edits`);
  h.drop();
  check(wasm.held() === base, `layer ${L}: dropped, the held count is back at its start (${wasm.held()})`);
}

// ---- a large layer: 10,000 objects, edits, and a 200-near window ----
{
  const rand = rng(77);
  const extent = 2000;
  const h = new HeldSnaps();
  h.open();
  const refP = new BoxGrid<PointCand>();
  const refE = new BoxGrid<Edge>();
  const first = addBatch(h, randFlats(rand, 10000, extent));
  if (first) {
    h.update([], first.mp, [], first.me);
    refP.update([], first.rp);
    refE.update([], first.re);
    queries(h, refP, refE, rand, extent, 30, "large build");
    for (let e = 0; e < 5; e++) {
      const gone = first.mp.slice(e * 40, e * 40 + 40);
      const goneE = first.me.slice(e * 40, e * 40 + 40);
      const goneRP = first.rp.slice(e * 40, e * 40 + 40);
      const goneRE = first.re.slice(e * 40, e * 40 + 40);
      const added = addBatch(h, randFlats(rand, 40, extent));
      if (!added) break;
      h.update(gone, added.mp, goneE, added.me);
      refP.update(goneRP, added.rp);
      refE.update(goneRE, added.re);
      queries(h, refP, refE, rand, extent, 20, `large edit ${e}`);
    }
    // a window over many edges: the 200-near path of the edge answer
    const p = { x: extent / 2, y: extent / 2 };
    sameEdges(h, refE, p, extent * 0.4, 1, null, [true, true, false], new Set(), [], "large 200-near");
  }
  h.drop();
  check(wasm.held() === base, `large layer dropped (${wasm.held()})`);
}

// ---- a module started again between calls: the kept grids are gone ----
{
  const rand = rng(9);
  const h = new HeldSnaps();
  h.open();
  const b = addBatch(h, randFlats(rand, 30, 500));
  if (b) h.update([], b.mp, [], b.me);
  await wasm.use(null);
  await wasm.use(bytes);
  const stale = new Set<string>();
  check(h.points(0, 0, 500, 500, [stale], () => false) === null, "renewed: the points answer nothing for a key the module lost");
  check(!h.update([], [], [], []), "renewed: an update reports the lost grids");
  check(!h.reset(), "renewed: a reset reports the lost grids");
  h.drop();
  const fresh = new HeldSnaps();
  check(fresh.open(), "renewed: a fresh pair opens");
  const fb = addBatch(fresh, randFlats(rand, 20, 500));
  check(fb !== null && fresh.update([], fb.mp, [], fb.me), "renewed: a fresh pair takes items");
  fresh.drop();
  check(wasm.held() === 0, `renewed: the held count is back to zero (${wasm.held()})`);
}

// ---- 1,000 held and dropped, and 1,000 collected: the held count returns to its start ----
{
  const rand = rng(31);
  const start = wasm.held();
  for (let i = 0; i < 1000; i++) {
    const h = new HeldSnaps();
    h.open();
    h.items(randFlats(rand, 3, 100));
    check(wasm.held() === start + 1, `held ${i}: one thing held while it is held`);
    h.drop();
  }
  check(wasm.held() === start, `after 1,000 held and dropped the held count is at its start (${wasm.held()})`);
  // made in a function, so no binding of this scope keeps the last pair alive
  const leave = (): void => {
    const h = new HeldSnaps();
    h.open();
    h.items(randFlats(rand, 3, 100));
  };
  for (let i = 0; i < 1000; i++) leave();
  check(wasm.held() === start + 1000, `1,000 left held (${wasm.held()})`);
  for (let k = 0; k < 200 && wasm.held() !== start; k++) {
    globalThis.gc?.();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  check(wasm.held() === start, `after gc the held count is back at its start (${wasm.held()})`);
}

// ---- timing of a 10k-object layer, printed for the record (not a check): the TypeScript grids against the held ones ----
{
  const rand = rng(4242);
  const extent = 2000;
  const flats = randFlats(rand, 10000, extent);
  const edit = randFlats(rand, 40, extent);
  const avg = (n: number, f: () => void): number => {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    return (performance.now() - t0) / n;
  };
  const none = (): boolean => false;
  const headAt = (x: number, y: number) => packEdgeHead({ x, y }, extent * 0.02, 1, null, true, true, false);
  const tsQuery = (pg: BoxGrid<PointCand>, eg: BoxGrid<Edge>, x: number, y: number): number => {
    const r = extent * 0.02;
    const skipSet = new Set<string>();
    const pts = pg.query(x - r, y - r, x + r, y + r).length;
    const edges = edgeSnapTs(headAt(x, y), packEdges(eg.query(x - r, y - r, x + r, y + r), (e) => skipSet.has(e.owner))).length;
    return pts + edges;
  };
  const modQuery = (hh: HeldSnaps, sig: unknown[], x: number, y: number): number => {
    const r = extent * 0.02;
    const pts = hh.points(x - r, y - r, x + r, y + r, sig, none);
    const edges = hh.answer(headAt(x, y), sig, none);
    if (pts === null || edges === null) throw new Error("the module answers");
    return pts.length + edges.length;
  };
  // a full build: TypeScript objects and both grids, against the module's items and the update that puts them in
  let s0 = snapsOfFlat(flats);
  const tsBuild = avg(3, () => {
    s0 = snapsOfFlat(flats);
    new BoxGrid<PointCand>().build(s0.points as PointCand[]);
    new BoxGrid<Edge>().build(s0.edges as Edge[]);
  });
  let held = new HeldSnaps();
  let ids = { points: [] as number[], edges: [] as number[] };
  const modBuild = avg(3, () => {
    held.drop();
    held = new HeldSnaps();
    held.open();
    const it = held.items(flats)!;
    held.update([], it.points, [], it.edges);
    ids = { points: it.points, edges: it.edges };
  });
  // the first query after the build (a new signature, so the skip set goes to the module)
  const pg = new BoxGrid<PointCand>();
  const eg = new BoxGrid<Edge>();
  pg.build(s0.points as PointCand[]);
  eg.build(s0.edges as Edge[]);
  const tsFirst = avg(5, () => tsQuery(pg, eg, extent / 2, extent / 2));
  const modFirst = avg(1, () => modQuery(held, [{}], extent / 2, extent / 2));
  // a query after an edit: 40 items out and 40 in, then the query
  const edits = 5;
  let tsEditT = 0;
  let modEditT = 0;
  for (let e = 0; e < edits; e++) {
    const goneP = s0.points.slice(e * 40, e * 40 + 40) as PointCand[];
    const goneE = s0.edges.slice(e * 40, e * 40 + 40) as Edge[];
    const t0 = performance.now();
    const s2 = snapsOfFlat(edit);
    pg.update(goneP, s2.points as PointCand[]);
    eg.update(goneE, s2.edges as Edge[]);
    tsQuery(pg, eg, extent / 2, extent / 2);
    tsEditT += performance.now() - t0;
    const t1 = performance.now();
    const it = held.items(edit)!;
    held.update(ids.points.slice(e * 40, e * 40 + 40), it.points, ids.edges.slice(e * 40, e * 40 + 40), it.edges);
    modQuery(held, [{}], extent / 2, extent / 2);
    modEditT += performance.now() - t1;
  }
  // a 1,000-query sweep of the cursor across the layer
  const sweep = (f: (x: number) => void): number => avg(1, () => {
    for (let i = 0; i < 1000; i++) f((extent * i) / 1000);
  });
  const sig: unknown[] = [null];
  const tsSweep = sweep((x) => tsQuery(pg, eg, x, extent / 2));
  const modSweep = sweep((x) => modQuery(held, sig, x, extent / 2));
  console.log(`timing, 10k objects (ms): build TS ${tsBuild.toFixed(2)}, module ${modBuild.toFixed(2)}`);
  console.log(`timing, first query after build (us): TS ${(tsFirst * 1000).toFixed(1)}, module ${(modFirst * 1000).toFixed(1)}`);
  console.log(`timing, query after an edit (ms, mean of ${edits}): TS ${(tsEditT / edits).toFixed(3)}, module ${(modEditT / edits).toFixed(3)}`);
  console.log(`timing, 1,000 queries (ms): TS ${tsSweep.toFixed(1)}, module ${modSweep.toFixed(1)}`);
  held.drop();
}

console.log(`${checks} checks, ${failures} failed`);
console.log(failures === 0 ? "all checks passed" : "CHECKS FAILED");
process.exitCode = failures === 0 ? 0 : 1;
