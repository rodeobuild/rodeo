// Checks geom.wasm's cutting operations (../rust/src/cutting.rs, module 2: ops 201 to 211) against cutting.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up paths (lines, polylines, polygons, rectangles
// and arcs, full circles and reversed sweeps, self-crossing walks, collinear overlaps, touching ends, zero-length
// segments, and huge and tiny coordinates), with queries on and off the paths, and NaN. The module's own answers are
// read with wasm.strict, so a module that hands over or traps is not hidden by its TypeScript; the routed wrappers are
// compared as well. Then times the TypeScript against the module on a 10,000-point polyline. Run from web/:
//   npx tsx packages/geom/src/cuttingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as C from "./cutting.ts";
import type { CutPath } from "./cutting.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values the same to the bit (NaN and -0 included), objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, `${what}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
  if (ok && (Array.isArray(want) ? want.length > 0 : want !== null && want !== false)) nonEmpty++;
}

/** The path as the module reads it (cutting.ts's pathArg): the same encoding, written out for the strict calls. */
function enc(path: CutPath): Float64Array {
  if (path.kind === "arc") {
    return Float64Array.of(1, path.centre.x, path.centre.y, path.radius, path.start, path.sweep, path.closed ? 1 : 0);
  }
  const f = new Float64Array(3 + path.pts.length * 2);
  f[0] = 0;
  f[1] = path.closed ? 1 : 0;
  f[2] = path.source === "line" ? 0 : path.source === "polyline" ? 1 : 2;
  path.pts.forEach((p, i) => {
    f[3 + 2 * i] = p.x;
    f[4 + 2 * i] = p.y;
  });
  return f;
}

type Mode = "grid" | "free" | "huge" | "tiny";

function coord(rnd: () => number, mode: Mode): number {
  const u = rnd() * 2 - 1;
  if (mode === "grid") return Math.round(u * 8) / 2;
  if (mode === "free") return u * 10;
  if (mode === "huge") return u * 1e9 + Math.round(u * 4) / 2;
  return u * 1e-9;
}

function pt(rnd: () => number, mode: Mode): Pt {
  return { x: coord(rnd, mode), y: coord(rnd, mode) };
}

const modes: Mode[] = ["grid", "free", "huge", "tiny"];

/** A made-up shape of a random kind: line, polyline, polygon, rect or arc (with reversed and full sweeps). */
function shape(rnd: () => number): Shape {
  const mode = modes[Math.floor(rnd() * modes.length)]!;
  const k = Math.floor(rnd() * 6);
  const n = 2 + Math.floor(rnd() * 6);
  if (k === 0) {
    const a = pt(rnd, mode);
    // a repeated point makes a zero-length line, which has no path
    const b = rnd() < 0.1 ? { ...a } : pt(rnd, mode);
    return { kind: "line", points: [a, b] } as unknown as Shape;
  }
  if (k === 1 || k === 2) {
    const points: Pt[] = [];
    for (let i = 0; i < n + 1; i++) {
      // collinear runs and touching repeats: step along a grid line now and then
      if (i > 0 && rnd() < 0.25) points.push({ ...points[i - 1]! });
      else points.push(pt(rnd, mode));
    }
    if (k === 2 && rnd() < 0.3) points.push({ ...points[0]! });
    return { kind: k === 1 ? "polyline" : "polygon", points, closed: rnd() < 0.5 } as unknown as Shape;
  }
  if (k === 3) {
    const a = pt(rnd, mode);
    const b = pt(rnd, mode);
    return { kind: "rect", points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] } as unknown as Shape;
  }
  const sweeps = [360, -360, 90, -270, 1e-3, 720, -45, 180];
  const sweep = rnd() < 0.5 ? sweeps[Math.floor(rnd() * sweeps.length)]! : (rnd() * 2 - 1) * 400;
  const rx = mode === "huge" ? 3e8 : mode === "tiny" ? 4e-9 : 0.5 + Math.floor(rnd() * 40) / 2;
  return {
    kind: "arc",
    center: pt(rnd, mode),
    rx,
    ry: rx,
    startAngle: (rnd() * 2 - 1) * 720,
    sweepAngle: sweep,
  } as unknown as Shape;
}

const rnd = prng(20261218);
const paths: CutPath[] = [];
while (paths.length < 420) {
  const p = C.pathOf(shape(rnd));
  if (p) paths.push(p);
}

// a few hand-made paths in the cases the brief names: a touching chain, a collinear overlap, a self-crossing walk
const hand: unknown[] = [
  { kind: "line", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] },
  { kind: "line", points: [{ x: 4, y: 0 }, { x: 14, y: 0 }] },
  { kind: "line", points: [{ x: 10, y: 0 }, { x: 10, y: 9 }] },
  { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 5, y: 0 }, { x: 0, y: 5 }], closed: false },
  { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 0, y: 6 }], closed: true },
  { kind: "arc", center: { x: 0, y: 0 }, rx: 5, ry: 5, startAngle: 0, sweepAngle: 360 },
  { kind: "arc", center: { x: 5, y: 0 }, rx: 5, ry: 5, startAngle: 90, sweepAngle: -180 },
];
for (const s of hand) {
  const p = C.pathOf(s as Shape);
  if (p) paths.push(p);
}
const pool = paths.slice(0, 40);

const hitsOf = (p: CutPath, o: CutPath[]): number[] => C.intersectionsTs(p, o);
const queriesFor = (): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < 6; i++) out.push({ x: Math.round((rnd() * 2 - 1) * 12) / 2, y: (rnd() * 2 - 1) * 12 });
  out.push({ x: 0, y: 0 }, { x: 1e6, y: -1e6 }, { x: NaN, y: 0 }, { x: 3e8, y: 3e8 }, { x: 4e-9, y: 0 });
  return out;
};

for (const [pi, P] of paths.entries()) {
  const span = C.spanOf(P);
  const ts = [0, 0.3, 0.5, 1, span * 0.37, span - 0.25, span, -0.5];
  for (const t of ts) {
    compare(`pointAt path ${pi} t ${t}`, C.pointAt(P, t), C.pointAtTs(P, t));
    compare(`strict pointAt path ${pi} t ${t}`, wasm.strict(210, [enc(P), t]), [C.pointAtTs(P, t).x, C.pointAtTs(P, t).y]);
  }
  for (const q of queriesFor()) {
    compare(`nearestParam path ${pi}`, wasm.strict(209, [enc(P), [q.x, q.y]]), C.nearestParamTs(P, q));
    compare(`distanceToPath path ${pi}`, wasm.strict(208, [enc(P), [q.x, q.y]]), C.distanceToPathTs(P, q));
    compare(`nearerEnd path ${pi}`, wasm.strict(211, [enc(P), [q.x, q.y]]), C.nearerEndTs(P, q));
    compare(`distanceToPath wrapper path ${pi}`, C.distanceToPath(P, q), C.distanceToPathTs(P, q));
    compare(`nearerEnd wrapper path ${pi}`, C.nearerEnd(P, q), C.nearerEndTs(P, q));
    compare(`nearestParam wrapper path ${pi}`, C.nearestParam(P, q), C.nearestParamTs(P, q));
  }

  // the other paths a trim, split or join meets
  const others: CutPath[] = [];
  for (let i = 0; i < 3; i++) others.push(pool[Math.floor(rnd() * pool.length)]!);
  const hits = hitsOf(P, others);
  compare(`intersections path ${pi}`, wasm.strict(202, [enc(P), others.map(enc)]), hits);
  compare(`intersections wrapper path ${pi}`, C.intersections(P, others), hits);
  for (const t of ts) {
    compare(`trimRange path ${pi} t ${t}`, wasm.strict(201, [enc(P), t, Float64Array.from(hits)]) === null
      ? null
      : (() => { const f = wasm.strict(201, [enc(P), t, Float64Array.from(hits)]) as number[]; return { t0: f[0], t1: f[1] }; })(),
      C.trimRangeTs(P, t, hits));
    compare(`trimRange wrapper path ${pi} t ${t}`, C.trimRange(P, t, hits), C.trimRangeTs(P, t, hits));
  }
  for (let k = 0; k < 3; k++) {
    const t0 = rnd() * span;
    const t1 = t0 + rnd() * (span - (P.kind === "chain" && !P.closed ? t0 : 0));
    if (t1 - t0 > 1e-7) {
      wasm.strict(203, [enc(P), t0, t1]);
      compare(`cutPieces path ${pi}`, C.cutPieces(P, t0, t1), C.cutPiecesTs(P, t0, t1));
    }
  }
  wasm.strict(204, [enc(P), Float64Array.from(hits)]);
  compare(`splitAtAll path ${pi}`, C.splitAtAll(P, hits), C.splitAtAllTs(P, hits));
  for (const o of others) {
    const near = queriesFor()[0]!;
    compare(`meetPoint path ${pi}`, C.meetPoint(P, o, near), C.meetPointTs(P, o, near));
    compare(`meetExtended path ${pi}`, C.meetExtended(P, o, near), C.meetExtendedTs(P, o, near));
    wasm.strict(205, [enc(P), enc(o), [near.x, near.y]]);
    wasm.strict(206, [enc(P), enc(o), [near.x, near.y]]);
  }
  for (const end of [0, 1] as const) {
    const to = queriesFor()[1]!;
    compare(`moveEnd path ${pi} end ${end}`, C.moveEnd(P, end, to), C.moveEndTs(P, end, to));
    wasm.strict(207, [enc(P), end, [to.x, to.y]]);
  }
}

// the module's own answers on the touching and overlap cases, strict
{
  const [a, b, c, poly] = hand.map((s) => C.pathOf(s as Shape)!) as CutPath[];
  compare("touching ends meet", wasm.strict(206, [enc(a!), enc(b!), [10, 0]]), C.meetExtendedTs(a!, b!, { x: 10, y: 0 }));
  compare("touching lines cross", C.meetPoint(a!, c!, { x: 10, y: 0 }), C.meetPointTs(a!, c!, { x: 10, y: 0 }));
  compare("collinear overlap intersections", C.intersections(a!, [b!]), C.intersectionsTs(a!, [b!]));
  compare("self-crossing intersections", C.intersections(poly!, [poly!]), C.intersectionsTs(poly!, [poly!]));
}

// ---- timings: a 10,000-point polyline, TypeScript against the module
const big: Pt[] = [];
const brng = prng(77);
let walk = { x: 0, y: 0 };
for (let i = 0; i < 10000; i++) {
  walk = { x: walk.x + (brng() - 0.5) * 2, y: walk.y + (brng() - 0.5) * 2 };
  big.push(walk);
}
const bigPath = C.pathOf({ kind: "polyline", points: big, closed: false } as unknown as Shape)!;
const cutter = C.pathOf({ kind: "line", points: [{ x: -50, y: 0 }, { x: 50, y: 3 }] } as unknown as Shape)!;
const bigHits = C.intersectionsTs(bigPath, [cutter]);
const time = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let i = 0; i < 20; i++) f();
  return (performance.now() - t0) / 20;
};
const tsInt = time(() => C.intersectionsTs(bigPath, [cutter]));
const wInt = time(() => C.intersections(bigPath, [cutter]));
const tsSplit = time(() => C.splitAtAllTs(bigPath, bigHits));
const wSplit = time(() => C.splitAtAll(bigPath, bigHits));
const tsPt = time(() => C.pointAtTs(bigPath, 4321.5));
const wPt = time(() => C.pointAt(bigPath, 4321.5));
check(same(C.intersections(bigPath, [cutter]), C.intersectionsTs(bigPath, [cutter])), "the 10,000-point crossings are the same");
check(same(C.splitAtAll(bigPath, bigHits), C.splitAtAllTs(bigPath, bigHits)), "the 10,000-point split is the same");
console.log(
  `timing, 10,000-point polyline, mean of 20 warm runs (ms): intersections TS ${tsInt.toFixed(3)}, module ${wInt.toFixed(3)}; ` +
    `splitAtAll (${bigHits.length} cuts) TS ${tsSplit.toFixed(3)}, module ${wSplit.toFixed(3)}; pointAt TS ${tsPt.toFixed(4)}, module ${wPt.toFixed(4)}`,
);

console.log(`${cases} cases compared, ${nonEmpty} non-empty`);
console.log(failures ? `${failures} failed` : "cuttingWasm.check: all checks passed");
if (failures) process.exit(1);
