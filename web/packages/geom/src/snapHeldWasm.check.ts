// Checks the held edge grid (snapHeld.ts: geom.wasm module 14, ops 1401 to 1404). A query by key must give what the
// copying query gives (op 1400 over the grid's candidates, packed by packEdges) and snapCore's TypeScript body, element
// for element. Seeded made-up layers: straight edges and arcs, owners shared by many edges, parallel, duplicate and
// degenerate edges, layers of a few edges and of thousands (the 200-near path). Cursors with and without a `from`
// point, every flag mix, excluded and hidden owners changing between queries. Then grids that change (incremental
// updates, a rebuild, an emptied grid), a module started again between calls, keys never held or dropped, and the
// held count back to zero after holding and dropping 1,000 layers and after gc (the run needs --expose-gc). Then times
// a 10k-object layer: a rebuild and a query, TypeScript against the copying ops against by key. Run from web/:
//   node --expose-gc --import tsx packages/geom/src/snapHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { ArcEdge, BoxGrid, StraightEdge, type Edge } from "./snapGrid.ts";
import { edgeSnapTs, packEdgeHead, packEdges, type ArcSpan } from "./snapCore.ts";
import { HeldEdges, HOLD_AFTER } from "./snapHeld.ts";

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

const OWNERS = 40;
const LEAVE_OUT = (st: SkipState) => (owner: string) => !!(st.excl?.has(owner) || st.hid?.has(owner));

/** Excluded and hidden owners; a new object each time one changes (the signature the held copy compares). */
interface SkipState {
  excl: ReadonlySet<string> | null;
  hid: ReadonlySet<string> | null;
}
const sigOf = (st: SkipState): readonly unknown[] => [st.excl, st.hid];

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

function ownerName(rand: () => number): string {
  return `o${Math.floor(rand() * OWNERS)}`;
}

function someOwners(rand: () => number, k: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < k; i++) out.add(ownerName(rand));
  return out;
}

/** A straight edge's end is within `reach` of the span from its start (an arc's radius is at most 8% of the span). */
function makeEdge(rand: () => number, span: number, owner: string, reach = 0.2): Edge {
  if (rand() < 0.3) {
    const cx = rand() * span;
    const cy = rand() * span;
    const rx = 0.5 + rand() * span * 0.08;
    const ry = rx * (0.3 + rand() * 0.9);
    const arc: ArcSpan = { cx, cy, rx, ry, a0: (rand() - 0.5) * 8, sweep: (rand() - 0.5) * 7 };
    return new ArcEdge(cx - rx, cy - ry, cx + rx, cy + ry, owner, arc);
  }
  const ax = rand() * span;
  const ay = rand() * span;
  const degenerate = rand() < 0.05;
  const bx = degenerate ? ax : ax + (rand() - 0.5) * span * reach;
  const by = degenerate ? ay : ay + (rand() - 0.5) * span * reach;
  return new StraightEdge(ax, ay, bx, by, owner);
}

/** A layer of n edges; some are copies of an earlier edge's ends under another (or the same) owner. */
function layerOf(rand: () => number, n: number, span: number, reach = 0.2): Edge[] {
  const out: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const owner = ownerName(rand);
    if (out.length && rand() < 0.05) {
      const src = out[Math.floor(rand() * out.length)];
      out.push(src.arc ? makeEdge(rand, span, owner, reach) : new StraightEdge(src.ax, src.ay, src.bx, src.by, owner));
    } else {
      out.push(makeEdge(rand, span, owner, reach));
    }
  }
  return out;
}

function cursorHead(rand: () => number, span: number, rFrac = 0.06): Float64Array {
  const p = { x: rand() * span * 1.1 - span * 0.05, y: rand() * span * 1.1 - span * 0.05 };
  const r = 0.2 + rand() * span * rFrac;
  const scale = 0.5 + rand() * 4;
  const from = rand() < 0.5 ? { x: rand() * span, y: rand() * span } : null;
  return packEdgeHead(p, r, scale, from, rand() < 0.7, rand() < 0.7, rand() < 0.5);
}

/** The TypeScript reference: the grid's candidates, packed without the left-out owners, through snapCore's body. */
function reference(grid: BoxGrid<Edge>, head: Float64Array, st: SkipState): Float64Array {
  const r = head[2];
  const skip = LEAVE_OUT(st);
  const edges = grid.query(head[0] - r, head[1] - r, head[0] + r, head[1] + r);
  return edgeSnapTs(head, packEdges(edges, (e) => skip(e.owner)));
}

/** The copying query (op 1400) over the same candidates. */
function copying(grid: BoxGrid<Edge>, head: Float64Array, st: SkipState): Float64Array {
  const r = head[2];
  const skip = LEAVE_OUT(st);
  const edges = grid.query(head[0] - r, head[1] - r, head[0] + r, head[1] + r);
  return wasm.strict(1400, [head, packEdges(edges, (e) => skip(e.owner))]) as Float64Array;
}

function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function gridOf(edges: Edge[]): BoxGrid<Edge> {
  const grid = new BoxGrid<Edge>();
  grid.build(edges.slice());
  return grid;
}

const nonEmptyOf = (out: ArrayLike<number>): boolean => out[0] !== 0 || out[5] !== 0 || out[10] !== 0;

/** Counters for the summary lines. */
let nonEmpty = 0;
let queries = 0;
let nearFull = 0;

// ---- A: seeded layers, cursors, excluded and hidden owners changing ----
const LAYERS = 1200;
for (let L = 0; L < LAYERS; L++) {
  const rand = rng(1000 + L);
  const n = L % 60 === 0 ? 6000 : 1 + Math.floor(rand() * 120);
  // the big layers are dense in a small span, so a window reaches 200 and more candidates
  const span = L % 60 === 0 ? 50 : 100 + rand() * 900;
  const grid = gridOf(layerOf(rand, n, span));
  const held = new HeldEdges(1);
  let st: SkipState = { excl: null, hid: null };
  for (let q = 0; q < 8; q++) {
    if (q % 3 === 0) {
      st = { excl: rand() < 0.5 ? someOwners(rand, 1 + Math.floor(rand() * 6)) : null, hid: rand() < 0.5 ? someOwners(rand, 3 + Math.floor(rand() * 10)) : null };
    }
    const head = cursorHead(rand, span, L % 60 === 0 ? 0.2 : 0.06);
    const ref = reference(grid, head, st);
    const got = held.answer(grid, head, sigOf(st), LEAVE_OUT(st));
    check(got !== null, `A layer ${L} query ${q}: the module answered`);
    check(got !== null && same(got, ref), `A layer ${L} query ${q}: held answer equals the TypeScript`);
    check(same(copying(grid, head, st), ref), `A layer ${L} query ${q}: copying op equals the TypeScript`);
    queries++;
    if (nonEmptyOf(ref)) nonEmpty++;
    const r = head[2];
    if (grid.query(head[0] - r, head[1] - r, head[0] + r, head[1] + r).length >= 200) nearFull++;
  }
  held.drop();
}
console.log(`A layers ${LAYERS}, queries ${queries}, non-empty ${nonEmpty}, with 200+ candidates ${nearFull}`);

// ---- B: the grid changes (incremental updates, a rebuild, an emptied grid), the copy dropped at each change ----
{
  let bQueries = 0;
  for (let L = 0; L < 150; L++) {
    const rand = rng(90000 + L);
    const span = 300;
    const grid = gridOf(layerOf(rand, 40 + Math.floor(rand() * 200), span));
    const held = new HeldEdges(1);
    const st: SkipState = { excl: someOwners(rand, 2), hid: null };
    for (let step = 0; step < 4; step++) {
      for (let q = 0; q < 4; q++) {
        const head = cursorHead(rand, span);
        const got = held.answer(grid, head, sigOf(st), LEAVE_OUT(st));
        check(got !== null && same(got, reference(grid, head, st)), `B layer ${L} step ${step} query ${q}: equals after a change`);
        bQueries++;
      }
      // a small change (gone and added, the grid patches) or a large one (the grid lays itself out again), then the copy dropped
      const all = grid.state().all.slice();
      const k = step === 3 ? Math.floor(all.length / 2) + 1 : Math.floor(rand() * 4);
      const gone: Edge[] = [];
      for (let i = 0; i < k && all.length; i++) gone.push(all.splice(Math.floor(rand() * all.length), 1)[0]);
      const added = layerOf(rand, 1 + Math.floor(rand() * 6), span);
      grid.update(gone, added);
      held.drop();
    }
    // emptied, then filled again
    grid.build([]);
    held.drop();
    const head = cursorHead(rand, span);
    check(same(held.answer(grid, head, sigOf(st), LEAVE_OUT(st)) ?? [], reference(grid, head, st)), `B layer ${L}: an emptied grid answers as the TypeScript`);
    held.drop();
  }
  console.log(`B grid changes: 150 layers, ${bQueries} queries after changes`);
}

// ---- A2: the default: the first asks of a grid version copy (null), then a copy is made ----
{
  const rand = rng(31337);
  const span = 300;
  const grid = gridOf(layerOf(rand, 200, span));
  const held = new HeldEdges();
  const st: SkipState = { excl: null, hid: null };
  for (let q = 1; q < 2 * HOLD_AFTER; q++) {
    const head = cursorHead(rand, span);
    const got = held.answer(grid, head, sigOf(st), LEAVE_OUT(st));
    if (q < HOLD_AFTER) check(got === null, `A2 ask ${q} before the copy copies (null)`);
    else check(got !== null && same(got, reference(grid, head, st)), `A2 ask ${q} from the copy equals the TypeScript`);
  }
  held.drop();
  check(held.answer(grid, cursorHead(rand, span), sigOf(st), LEAVE_OUT(st)) === null, "A2 a new grid version starts its asks again");
  held.drop();
  check(wasm.held() === 0, "A2 dropped: holds nothing");
}

// ---- C: a module started again between calls; keys never held or dropped ----
{
  const rand = rng(4242);
  const span = 400;
  const grid = gridOf(layerOf(rand, 300, span));
  const held = new HeldEdges(1);
  const st: SkipState = { excl: someOwners(rand, 3), hid: someOwners(rand, 4) };
  const head0 = cursorHead(rand, span);
  check(held.answer(grid, head0, sigOf(st), LEAVE_OUT(st)) !== null, "C before the restart: answered");
  await wasm.use(null);
  check(!wasm.inUse(), "C the module is off");
  check(held.answer(grid, head0, sigOf(st), LEAVE_OUT(st)) === null, "C with no module, the answer is null (the caller copies)");
  await wasm.use(bytes);
  check(wasm.held() === 0, `C a started module holds nothing (${wasm.held()})`);
  for (let q = 0; q < 20; q++) {
    const head = cursorHead(rand, span);
    const got = held.answer(grid, head, sigOf(st), LEAVE_OUT(st));
    check(got !== null && same(got, reference(grid, head, st)), `C after the restart query ${q}: equals the TypeScript`);
  }
  held.drop();
  check(wasm.held() === 0, "C dropped: holds nothing");

  // keys never held, a dropped key, and a key past the number of keys handed out
  const head = cursorHead(rand, span);
  check(wasm.strict(1404, [424242, head]) === -1, "C a key never held answers -1 (query)");
  check(wasm.strict(1402, [424242, []]) === -1, "C a key never held answers -1 (skip)");
  check(wasm.strict(1403, [424242]) === 0, "C a key never held drops nothing");
  const h2 = new HeldEdges(1);
  check(h2.answer(grid, head, sigOf(st), LEAVE_OUT(st)) !== null, "C a new copy answers");
  const key = (h2 as unknown as { key: number }).key;
  check(key > 0, "C the copy has a key");
  h2.drop();
  check(wasm.strict(1404, [key, head]) === -1, "C a dropped key answers -1");
  check(wasm.strict(1403, [key]) === 0, "C a dropped key drops nothing again");
  check(h2.answer(grid, head, sigOf(st), LEAVE_OUT(st)) !== null, "C a dropped holder holds again and answers");
  h2.drop();
  check(wasm.held() === 0, "C after the drops, the module holds nothing");
}

// ---- D: the held count: 1,000 layers held and dropped, then held and left to gc ----
const base = wasm.held();
check(base === 0, `D the held count starts at zero (${base})`);
for (let i = 0; i < 1000; i++) {
  const rand = rng(50000 + i);
  const span = 200;
  const grid = gridOf(layerOf(rand, 1 + (i % 30), span));
  const h = new HeldEdges(1);
  const st: SkipState = { excl: null, hid: null };
  const head = cursorHead(rand, span);
  check(h.answer(grid, head, sigOf(st), LEAVE_OUT(st)) !== null, `D layer ${i}: answered`);
  check(wasm.held() === 1, `D layer ${i}: one thing held while it is held (${wasm.held()})`);
  h.drop();
}
check(wasm.held() === 0, `D after holding and dropping 1,000 layers the held count is zero (${wasm.held()})`);

const gcGc = (globalThis as { gc?: () => void }).gc;
if (!gcGc) {
  check(false, "D gc is exposed (run with node --expose-gc)");
} else {
  const hold1000 = (): void => {
    for (let i = 0; i < 1000; i++) {
      const rand = rng(70000 + i);
      const span = 200;
      const grid = gridOf(layerOf(rand, 1 + (i % 30), span));
      const h = new HeldEdges(1);
      const st: SkipState = { excl: null, hid: null };
      h.answer(grid, cursorHead(rand, span), sigOf(st), LEAVE_OUT(st));
    }
  };
  hold1000();
  check(wasm.held() === 1000, `D 1,000 layers left held (${wasm.held()})`);
  for (let k = 0; k < 100 && wasm.held() !== 0; k++) {
    gcGc();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  check(wasm.held() === 0, `D after gc the held count is back to zero (${wasm.held()})`);
}
console.log("D held count checked");

// ---- E: timing at 10k objects: a rebuild and a query ----
const TREPS = 5;
const TCURSORS = 200;
const trand = rng(777);
const tspan = 4000;
// edges about 2% of the drawing's extent long, as a drawing's are (longer ones sit in the spanning list every query checks)
const tedges = layerOf(trand, 10000, tspan, 0.02);
const tst: SkipState = { excl: someOwners(trand, 5), hid: null };
const cursors: Float64Array[] = [];
for (let i = 0; i < TCURSORS; i++) cursors.push(cursorHead(trand, tspan));
const tm = (f: () => void): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
const best = (f: () => number, rounds = TREPS): number => {
  let b = Infinity;
  for (let i = 0; i < rounds; i++) b = Math.min(b, f());
  return b;
};

await wasm.use(null);
const rebuildTs = best(() => tm(() => { gridOf(tedges); }));
const tgrid = gridOf(tedges);
const queryTs = best(() => tm(() => { for (const h of cursors) reference(tgrid, h, tst); }) / TCURSORS);
const tsAnswers = cursors.map((h) => reference(tgrid, h, tst));

await wasm.use(bytes);
const rebuildModule = best(() => tm(() => gridOf(tedges)));
const mgrid = gridOf(tedges);
const queryCopy = best(() => tm(() => { for (const h of cursors) copying(mgrid, h, tst); }) / TCURSORS);
const heldCopy = new HeldEdges(1);
heldCopy.answer(mgrid, cursors[0], sigOf(tst), LEAVE_OUT(tst));
const holdMs = best(() => tm(() => {
  heldCopy.drop();
  heldCopy.answer(mgrid, cursors[0], sigOf(tst), LEAVE_OUT(tst));
}));
const queryKey = best(() => tm(() => { for (const h of cursors) heldCopy.answer(mgrid, h, sigOf(tst), LEAVE_OUT(tst)); }) / TCURSORS);
const keyAnswers = cursors.map((h) => heldCopy.answer(mgrid, h, sigOf(tst), LEAVE_OUT(tst)) as ArrayLike<number>);
let agree = true;
for (let i = 0; i < TCURSORS; i++) if (!same(keyAnswers[i], tsAnswers[i])) agree = false;
check(agree, "E the timed answers equal the TypeScript");
heldCopy.drop();
check(wasm.held() === 0, "E after the timings the module holds nothing");

console.log(`TIME 10k objects, best of ${TREPS}: grid rebuild TypeScript ${rebuildTs.toFixed(2)} ms, module ${rebuildModule.toFixed(2)} ms, hold of the copy ${holdMs.toFixed(2)} ms`);
console.log(`TIME 10k objects, query per cursor (best of ${TREPS} over ${TCURSORS}): TypeScript ${(queryTs * 1000).toFixed(1)} us, copying op ${(queryCopy * 1000).toFixed(1)} us, by key ${(queryKey * 1000).toFixed(1)} us`);

if (failures) {
  console.log(`FAILED ${failures} of ${checks} checks`);
  process.exit(1);
}
console.log(`all checks passed (${checks} checks)`);
