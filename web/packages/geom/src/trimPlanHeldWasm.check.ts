// Checks the boundary lists trimPlan keeps in geom.wasm (ops 9002 to 9004; ../rust/src/trim_plan.rs) and the Trim hover
// that they serve (HeldTrimBoundaries.plan), against trimPlanTs over the same boundaries without the object skipped, on
// 1,000 seeded made-up layers: a layer that changes between moves (its signature changes), the hovered object left out
// or not in the layer, never-held keys, a module started afresh, 1,000 holders held and dropped (wasm.held() back to its
// base), and 1,000 collected without a drop (needs --expose-gc). F: 1,000 grid-shaped layers (far apart, piled up and
// overlapping, long boundaries across, empty ones), each asked four times with hovers that cross many boxes. Run from web/:
//   node --expose-gc --import tsx packages/geom/src/trimPlanHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { pathArg, type CutPath } from "./cutting.ts";
import { HeldTrimBoundaries, trimPlanTs, type BoundaryList } from "./trimPlan.ts";
import { newHeldSetKey } from "./meshPick.ts";

const PLAN_HELD_OP = 9004;

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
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

function randomPath(rnd: () => number): CutPath {
  const n = 2 + Math.floor(rnd() * 4);
  const pts = Array.from({ length: n }, () => ({ x: rnd() * 20 - 10, y: rnd() * 20 - 10 }));
  return { kind: "chain", source: "line", pts, closed: rnd() < 0.3 } as CutPath;
}

/** A made-up layer: ids o0.. and their paths. */
function layerOf(rnd: () => number, count: number): BoundaryList {
  const ids: string[] = [];
  const paths: CutPath[] = [];
  for (let i = 0; i < count; i++) {
    ids.push(`o${i}`);
    paths.push(randomPath(rnd));
  }
  return { ids, paths };
}

function same(a: { t0: number; t1: number } | null | undefined, b: { t0: number; t1: number } | null): boolean {
  if (a === undefined) return false;
  if (a === null || b === null) return a === b;
  return Object.is(a.t0, b.t0) && Object.is(a.t1, b.t1);
}

/** trimPlanTs over the layer with the object skip left out (the answer the held plan must give). */
function want(list: BoundaryList, path: CutPath, at: { x: number; y: number }, skip: string) {
  return trimPlanTs(
    path,
    at,
    list.paths.filter((_, i) => list.ids[i] !== skip),
  );
}

// ---- A: 1,000 seeded layers; the layer changes between moves, the hovered object is in the layer or not ----
for (let scene = 0; scene < 1000; scene++) {
  const rnd = prng(5000 + scene);
  let list = layerOf(rnd, 1 + Math.floor(rnd() * 12));
  const holder = new HeldTrimBoundaries();
  let sig = `s0`;
  let version = 0;
  for (let move = 0; move < 3; move++) {
    if (move > 0 && rnd() < 0.5) {
      version++;
      sig = `s${version}`;
      list = layerOf(rnd, 1 + Math.floor(rnd() * 12));
    }
    const path = randomPath(rnd);
    const at = { x: rnd() * 20 - 10, y: rnd() * 20 - 10 };
    const skip = rnd() < 0.7 ? list.ids[Math.floor(rnd() * list.ids.length)]! : "not-in-layer";
    const got = holder.plan(sig, () => list, path, at, skip);
    check(got !== undefined, `scene ${scene} move ${move}: the module answers`);
    check(same(got, want(list, path, at, skip)), `scene ${scene} move ${move}: the held plan matches trimPlanTs`);
  }
  holder.drop();
}

// ---- B: never-held keys answer -1; a dropped list answers -1 until it is held again ----
{
  const rnd = prng(77);
  const never = newHeldSetKey();
  const path = randomPath(rnd);
  check(wasm.strict(PLAN_HELD_OP, [never, pathArg(path), [0, 0], -1]) === -1, "a key never held answers -1");
  const list = layerOf(rnd, 5);
  const holder = new HeldTrimBoundaries();
  const at = { x: 1, y: 1 };
  check(same(holder.plan("b", () => list, path, at, "o2"), want(list, path, at, "o2")), "B: first plan matches");
  holder.drop();
  check(same(holder.plan("b", () => list, path, at, "o2"), want(list, path, at, "o2")), "B: after a drop, the plan holds the list again");
  holder.drop();
  holder.drop();
  check(same(holder.plan("b", () => list, path, at, "o0"), want(list, path, at, "o0")), "B: a second drop is harmless");
  holder.drop();
}

// ---- C: a module started afresh keeps nothing; the holder's next plan holds the list again ----
{
  const rnd = prng(88);
  const list = layerOf(rnd, 8);
  const holder = new HeldTrimBoundaries();
  const path = randomPath(rnd);
  const at = { x: -2, y: 3 };
  check(same(holder.plan("c", () => list, path, at, "o1"), want(list, path, at, "o1")), "C: before the restart");
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.held() === 0, "C: a module started afresh keeps nothing");
  check(same(holder.plan("c", () => list, path, at, "o1"), want(list, path, at, "o1")), "C: after the restart, the plan answers as the TypeScript");
  holder.drop();
}

// ---- D: 1,000 holders held and dropped: wasm.held() counts each once, and is back to its base ----
{
  const base = wasm.held();
  const rnd = prng(99);
  const holders: HeldTrimBoundaries[] = [];
  for (let i = 0; i < 1000; i++) {
    const list = layerOf(rnd, 3);
    const h = new HeldTrimBoundaries();
    holders.push(h);
    h.plan(`d${i}`, () => list, randomPath(rnd), { x: 0, y: 0 }, "o0");
  }
  check(wasm.held() === base + 1000, `D: 1,000 lists held count as 1,000 (held ${wasm.held() - base})`);
  for (const h of holders) h.drop();
  check(wasm.held() === base, `D: 1,000 lists dropped: held back to the base (${wasm.held()} vs ${base})`);
}

// ---- E: lists collected without a drop are dropped by the registry (needs --expose-gc) ----
{
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) {
    check(false, "E: run with --expose-gc to test the registry's drop");
  } else {
    const base = wasm.held();
    const rnd = prng(111);
    const askOne = (): void => {
      const h = new HeldTrimBoundaries();
      h.plan("e", () => layerOf(rnd, 3), randomPath(rnd), { x: 0, y: 0 }, "o0");
    };
    for (let i = 0; i < 1000; i++) askOne();
    check(wasm.held() === base + 1000, "E: 1,000 lists held before collection");
    for (let i = 0; i < 40 && wasm.held() > base; i++) {
      gc();
      await new Promise((r) => setTimeout(r, 5));
    }
    check(wasm.held() === base, `E: 1,000 lists collected without a drop: held back to the base (${wasm.held()} vs ${base})`);
  }
}

// ---- F: 1,000 seeded layers shaped for the grid: boundaries far apart, piled up on one spot and overlapping, a few long
// ones across the layer, a hovered path crossing many boxes, and empty or one-object layers; four asks each ----
function segment(rnd: () => number, span: number, len: number): CutPath {
  const x = rnd() * span;
  const y = rnd() * span;
  const a = rnd() * Math.PI * 2;
  return { kind: "chain", source: "line", pts: [{ x, y }, { x: x + Math.cos(a) * len, y: y + Math.sin(a) * len }], closed: rnd() < 0.2 } as CutPath;
}

const SPANS = [1e6, 10, 1e4, 10];

function gridLayer(rnd: () => number, kind: number): BoundaryList {
  const count = kind === 3 ? Math.floor(rnd() * 2) : 1 + Math.floor(rnd() * 150);
  const ids: string[] = [];
  const paths: CutPath[] = [];
  for (let i = 0; i < count; i++) {
    let path: CutPath;
    if (kind === 0) path = segment(rnd, SPANS[0]!, 1 + rnd() * 50);
    else if (kind === 1) path = segment(rnd, SPANS[1]!, 0.5 + rnd() * 8);
    else if (kind === 2) path = rnd() < 0.1 ? segment(rnd, SPANS[2]!, 2e4) : segment(rnd, SPANS[2]!, 5 + rnd() * 100);
    else path = segment(rnd, SPANS[3]!, 0.5 + rnd() * 6);
    ids.push(`o${i}`);
    paths.push(path);
  }
  return { ids, paths };
}

let fRanges = 0;
for (let seed = 0; seed < 1000; seed++) {
  const rnd = prng(0xf00d0000 + seed);
  const kind = seed % 4;
  const list = gridLayer(rnd, kind);
  const holder = new HeldTrimBoundaries();
  for (let move = 0; move < 4; move++) {
    const r = rnd();
    let path: CutPath;
    if (r < 0.4 && list.paths.length > 0) {
      // a hover on a boundary: a short path through its first point
      const p = list.paths[Math.floor(rnd() * list.paths.length)]!;
      const q = (p as unknown as { pts: { x: number; y: number }[] }).pts[0]!;
      path = { kind: "chain", source: "line", pts: [{ x: q.x - 3, y: q.y }, { x: q.x + 3, y: q.y + rnd() * 6 }], closed: false } as CutPath;
    } else if (r < 0.7) {
      // a long hovered path, crossing many boxes of the layer
      path = segment(rnd, SPANS[kind]!, SPANS[kind]! * (0.5 + rnd()));
    } else {
      path = segment(rnd, SPANS[kind]!, 1 + rnd() * 30);
    }
    const at = { x: rnd() * SPANS[kind]!, y: rnd() * SPANS[kind]! };
    const skip = list.ids.length > 0 && rnd() < 0.7 ? list.ids[Math.floor(rnd() * list.ids.length)]! : "not-in-layer";
    const got = holder.plan(`f${seed}`, () => list, path, at, skip);
    if (got) fRanges++;
    check(got !== undefined, `F ${seed} move ${move}: the module answers`);
    check(same(got, want(list, path, at, skip)), `F ${seed} move ${move} (kind ${kind}, ${list.ids.length} boundaries): the held plan matches trimPlanTs`);
  }
  holder.drop();
}
console.log(`F: 4,000 asks over 1,000 grid layers, ${fRanges} with a range`);

// G: layers with ellipses and polylines with arcs among the straight ones, which the module does not know: the plan must
// still be trimPlanTs's, with such a shape hovered, crossed, or on the layer and nowhere near.
let gExact = 0;
for (let seed = 0; seed < 1000; seed++) {
  const rnd = prng(0x0e110000 + seed);
  const ellipse = (): CutPath => ({ kind: "arc", centre: { x: rnd() * 20 - 10, y: rnd() * 20 - 10 }, radius: 1 + rnd() * 6, ry: 1 + rnd() * 6, start: 0, sweep: 360, closed: true }) as CutPath;
  // a side, a quarter circle and a side, as a rounded corner is
  const corner = (): CutPath => {
    const c = { x: rnd() * 16 - 8, y: rnd() * 16 - 8 };
    const r = 1 + rnd() * 4;
    return { kind: "chain", source: "polyline", pts: [{ x: c.x - 9, y: c.y - r }, { x: c.x, y: c.y - r }, { x: c.x + r, y: c.y }, { x: c.x + r, y: c.y + 9 }], closed: false, arcs: [null, { centre: c, radius: r, start: -90, sweep: 90 }, null] } as CutPath;
  };
  const base = layerOf(rnd, 1 + Math.floor(rnd() * 12));
  const paths = base.paths.map((p) => (rnd() < 0.35 ? (rnd() < 0.5 ? ellipse() : corner()) : p));
  const list: BoundaryList = { ids: base.ids, paths };
  const holder = new HeldTrimBoundaries();
  for (let move = 0; move < 4; move++) {
    const on = Math.floor(rnd() * paths.length);
    const inLayer = rnd() < 0.6;
    const path = inLayer ? paths[on]! : rnd() < 0.3 ? ellipse() : randomPath(rnd);
    const at = { x: rnd() * 20 - 10, y: rnd() * 20 - 10 };
    const skip = inLayer ? list.ids[on]! : "not-in-layer";
    const got = holder.plan(`g${seed}`, () => list, path, at, skip);
    if (got && !Number.isInteger(got.t0)) gExact++;
    check(same(got, want(list, path, at, skip)), `G ${seed} move ${move}: the held plan over a layer with arcs and ellipses matches trimPlanTs`);
  }
  holder.drop();
}
console.log(`G: 4,000 asks over 1,000 layers with ellipses and arcs, ${gExact} cut between vertices`);

console.log(failures === 0 ?`all ${cases} cases pass, 0 failures` : `${failures} of ${cases} cases FAILED`);
if (failures > 0) process.exitCode = 1;
