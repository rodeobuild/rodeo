// Checks vwx.wasm's edit.ts helpers (ops 840 to 861, ../rust/src/edit_geom.rs and edit_records.rs) against edit.ts, to the
// bit. Run from web/:
//   npx tsx packages/vwx/src/vwxEditWasm.check.ts </dev/null
// Seeded made-up inputs (VWX_ROUNDS scales them, default 1): points, segments, boxes (also shorter than six numbers),
// matrices, byte records (cut short, corrupted), walks; with the degenerate cases kept in (zero length, collinear, NaN,
// Infinity, -0, a turn past 150°). Then the public samples' records (VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_STRIDE=n takes every n-th file). A trap or a difference
// fails; an error must have the same message on both sides. Ends with the timings of growBox3 on a large point list.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import { objectChildren, shapeOf } from "./model.ts";
import { readWall } from "./geometry.ts";
import type { Pt } from "./types.ts";
import {
  blankLocus,
  classPlainWall,
  contentHash,
  copyable,
  isWallInsert,
  plainWalls,
  wallEndCut,
  wallPlan,
  withFaces,
  dimensionLines,
  exactSinCos,
  growBox3,
  hasGuid,
  headersOverlap,
  holdsText,
  mitreCuts,
  pointGap,
  placeBox3,
  readableAngle,
  sameBox,
  sameContent,
  setNext,
  setOwner,
  stretchOnto,
  textUnit,
  translation,
  unionBox3,
  convexHull,
  hasArea,
  meshPieces,
  mitreOf,
  pathFrames,
  sweepFaces,
  unitVec,
} from "./edit.ts";
import { buildTree, splitRecords, type Rec } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm is not in use");

const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));
let seed = 0x5eed;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const SPECIAL = [0, -0, 1, -1, 1e-12, 1e12, NaN, Infinity, -Infinity, 90, 180, 270, 360, -720, 45.5];
/** a number: mostly random, sometimes a special value */
function num(): number {
  return rnd() < 0.15 ? pick(SPECIAL) : (rnd() - 0.5) * pick([1, 10, 1000]);
}
function pt(): { x: number; y: number } {
  return { x: num(), y: num() };
}
function bytes(n: number, zeroes = 0.3): Uint8Array {
  const d = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = rnd() < zeroes ? 0 : Math.floor(rnd() * 256);
  return d;
}

let failures = 0;
let wasmErrors = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];

type Outcome = { v: unknown } | { err: string } | "handed";

/** the module's outcome for op: its value, its error message, or "handed" when it hands the call to the TypeScript */
function runWasm(op: number, input: unknown[]): Outcome {
  try {
    return { v: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    return { err: (e as Error).message ?? String(e) };
  }
}

/** the TypeScript's outcome: its value or its error message */
function runTs(f: () => unknown): { v: unknown } | { err: string } {
  try {
    return { v: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

/** compare op's module outcome with the TypeScript's; `shape` makes a value comparable (the TypeScript's own shape) */
function check(name: string, op: number, input: unknown[], ts: () => unknown, shape: (v: unknown) => unknown = (v) => v): void {
  const got = runWasm(op, input);
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  const want = runTs(ts);
  const g = "v" in got ? { v: shape(got.v) } : got;
  const w = "v" in want ? { v: shape(want.v) } : want;
  if (("err" in g) && !("err" in w && (w as { err: string }).err === (g as { err: string }).err) && wasmErrors++ < 5) console.log(`wasm error in ${name}: ${(g as { err: string }).err} (TypeScript: ${"err" in w ? (w as { err: string }).err : "a value"})`);
  const d = differ(g, w, name);
  if (d) {
    failures++;
    if (shown.length < 20) shown.push(`${d}  input ${JSON.stringify(input, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v))}`);
  }
}

/** a record's walk as the module takes it: [type, bytes] in walk order */
function walkOf(rec: Rec): [number, Uint8Array][] {
  return [...rec.walk()].map((r) => [r.type, r.data]);
}
/** a stand-in for a Rec with only walk(), so contentHash and sameContent take a made-up walk */
function fakeRec(walk: [number, Uint8Array][]): Rec {
  return { walk: () => walk.map(([type, data]) => ({ type, data })) } as unknown as Rec;
}

// ---- geometry -------------------------------------------------------------------------------------------------------

for (let i = 0; i < 4000 * ROUNDS; i++) {
  const a = pt();
  const b = rnd() < 0.1 ? { ...a } : pt();
  check("unitVec", 840, [a, b], () => unitVec(a, b));
  check("pointGap", 841, [a, b], () => pointGap(a, b));
  check("readableAngle", 842, [a], () => readableAngle(a));
  const deg = num();
  check("exactSinCos", 847, [deg], () => exactSinCos(deg));
}
for (const deg of [0, 90, 180, 270, 360, -90, -180, -270, -360, 1e300, -1e-300, 30, 60, NaN, Infinity]) {
  check("exactSinCos", 847, [deg], () => exactSinCos(deg));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const s0 = pt();
  const e0 = rnd() < 0.1 ? { ...s0 } : pt();
  const s = pt();
  const e = rnd() < 0.1 ? { ...s } : pt();
  check("stretchOnto", 843, [s0, e0, s, e], () => stretchOnto(s0, e0, s, e));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const a = pt();
  const b = pt();
  const ang = rnd() * 2 * Math.PI;
  const u = rnd() < 0.2 ? { x: 1, y: 0 } : { x: Math.cos(ang), y: Math.sin(ang) };
  const [offset, gap, over, ext] = [num(), num(), num(), num()];
  check("dimensionLines", 844, [a, b, u, offset, gap, over, ext], () => dimensionLines(a, b, u, offset, gap, over, ext));
}
const ENDS = ["start", "end"] as const;
for (let i = 0; i < 6000 * ROUNDS; i++) {
  const la = { start: pt(), end: pt() };
  const lb = rnd() < 0.2 ? { start: { ...la.end }, end: pt() } : { start: pt(), end: pt() };
  if (rnd() < 0.1) lb.end = { ...lb.start };
  if (rnd() < 0.1) {
    lb.start = { x: la.end.x, y: la.end.y };
    lb.end = { x: la.end.x + (la.end.x - la.start.x), y: la.end.y + (la.end.y - la.start.y) };
  }
  const a = { lo: num(), hi: num() };
  const b = { lo: num(), hi: num() };
  const ea = pick(ENDS);
  const eb = pick(ENDS);
  check("mitreCuts", 846, [a, la, ea, b, lb, eb], () => mitreCuts(a, la, ea, b, lb, eb));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const c = pt();
  const d1 = pick([0, 1, 2, 3, 4, 5, 6]) * (Math.PI / 4) + rnd() * 0.3;
  const d2 = d1 + (rnd() - 0.5) * 3.3;
  const la = { start: { x: c.x - 10 * Math.cos(d1), y: c.y - 10 * Math.sin(d1) }, end: c };
  const lb = { start: c, end: { x: c.x + 10 * Math.cos(d2), y: c.y + 10 * Math.sin(d2) } };
  const w = 1 + rnd() * 3;
  const a = { lo: -w, hi: w };
  const b = { lo: -w * (0.5 + rnd()), hi: w * (0.5 + rnd()) };
  const ea = pick(ENDS);
  const eb = pick(ENDS);
  check("mitreCuts", 846, [a, la, ea, b, lb, eb], () => mitreCuts(a, la, ea, b, lb, eb));
}

// ---- boxes ----------------------------------------------------------------------------------------------------------

function box(): number[] {
  return [num(), num(), num(), num(), num(), num()].map((v, k) => (k < 3 ? Math.min(v, v + 1) : Math.max(v, v - 1)));
}
function cloud(n: number): number[] {
  return Array.from({ length: n }, () => num());
}
/** a box as made up: usually six numbers, sometimes cut short (0 to 5) or longer */
function anyBox(): number[] {
  const n = rnd() < 0.3 ? Math.floor(rnd() * 6) : rnd() < 0.05 ? 8 : 6;
  return Array.from({ length: n }, (_, k) => (k < 3 ? num() : num() + 5));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const bx = rnd() < 0.2 ? null : rnd() < 0.2 ? anyBox() : box();
  const xyz = cloud(Math.floor(rnd() * 13));
  check("growBox3", 848, [bx, xyz], () => growBox3(bx, xyz));
  const a = rnd() < 0.2 ? null : rnd() < 0.2 ? anyBox() : box();
  const b = rnd() < 0.2 ? null : box();
  check("unionBox3", 849, [a, b], () => unionBox3(a, b));
  const m = Array.from({ length: rnd() < 0.05 ? 9 : 12 }, () => num());
  check("placeBox3", 850, [bx, m], () => placeBox3(bx, m));
}
for (const bx of [[], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4, 5]]) {
  check("growBox3", 848, [bx, [1, 2, 3]], () => growBox3(bx, [1, 2, 3]));
  check("growBox3", 848, [bx, [4, 5, 6, 7, 8, 9, 10]], () => growBox3(bx, [4, 5, 6, 7, 8, 9, 10]));
  check("growBox3", 848, [bx, []], () => growBox3(bx, []));
  check("placeBox3", 850, [bx, [1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 3, 4]], () => placeBox3(bx, [1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 3, 4]));
  check("unionBox3", 849, [bx, [0, 0, 0, 1, 1, 1]], () => unionBox3(bx, [0, 0, 0, 1, 1, 1]));
}
check("growBox3", 848, [null, [1, 2]], () => growBox3(null, [1, 2]));
check("growBox3", 848, [[0, 0, 0, 1, 1, 1], []], () => growBox3([0, 0, 0, 1, 1, 1], []));

// ---- boxes of BBox objects (sameBox), and the header overlap --------------------------------------------------------

function bbox(): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = num();
  const y0 = num();
  return { x0, y0, x1: x0 + Math.abs(num()), y1: y0 + Math.abs(num()) };
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const a = rnd() < 0.1 ? null : bbox();
  const b = rnd() < 0.1 ? null : rnd() < 0.5 && a ? { ...a, x0: a.x0 + (rnd() - 0.5) * 1e-6 } : bbox();
  check("sameBox", 857, [a, b], () => sameBox(a, b));
  const [aAt, aLen, bAt, bLen] = [Math.floor(rnd() * 50), Math.floor(rnd() * 50), Math.floor(rnd() * 50), Math.floor(rnd() * 50)];
  check("headersOverlap", 851, [aAt, aLen, bAt, bLen], () =>
    headersOverlap({ at: aAt, bytes: new Uint8Array(aLen) }, { at: bAt, after: new Uint8Array(bLen) }),
  );
}

// ---- record bytes ----------------------------------------------------------------------------------------------------

function ownerOf(n: number): string {
  return String(BigInt(Math.floor(rnd() * 2 ** 32)) * BigInt(n + 1));
}
for (let i = 0; i < 2000 * ROUNDS; i++) {
  const d = bytes(Math.floor(rnd() * 120));
  const owner = ownerOf(i);
  check("setOwner", 852, [d, owner], () => {
    const c = d.slice();
    setOwner(c, BigInt(owner));
    return c;
  });
  const flag = rnd() < 0.5;
  check("setNext", 853, [d, flag], () => {
    const c = d.slice();
    setNext(c, flag);
    return c;
  });
  check("hasGuid", 856, [d], () => hasGuid(d));
  const text = bytes(Math.floor(rnd() * 6) + 1, 0.2);
  check("holdsText", 859, [d, text], () => holdsText(d, text));
  const at = Math.floor(rnd() * 130) - 3;
  check("textUnit", 858, [d, at], () => textUnit(d, at));
}
check("translation", 854, [2.5, -0], () => translation(2.5, -0));
check("translation", 854, [NaN, Infinity], () => translation(NaN, Infinity));
check("blankLocus", 855, [], () => blankLocus().recs[0]);
// text laid in a record's own bytes, so the match and its neighbours are real
for (let i = 0; i < 1000 * ROUNDS; i++) {
  const d = bytes(80 + Math.floor(rnd() * 40), 0.1);
  const at = Math.floor(rnd() * (d.length - 6));
  const text = d.slice(at, at + 2 + Math.floor(rnd() * 4));
  check("holdsText", 859, [d, text], () => holdsText(d, text));
}
// a name that is part of a longer string: neighbours that are text units, and not
check("holdsText", 859, [new Uint8Array([0x41, 0, 0x42, 0, 0x43, 0]), new Uint8Array([0x42, 0])], () =>
  holdsText(new Uint8Array([0x41, 0, 0x42, 0, 0x43, 0]), new Uint8Array([0x42, 0])),
);
check("holdsText", 859, [new Uint8Array([0x42, 0, 0x2c, 0x01]), new Uint8Array([0x42, 0])], () =>
  holdsText(new Uint8Array([0x42, 0, 0x2c, 0x01]), new Uint8Array([0x42, 0])),
);

// walks: made-up trees, and a copy of each with one byte changed, so both results are both true and false
function madeWalk(): [number, Uint8Array][] {
  const n = 1 + Math.floor(rnd() * 4);
  return Array.from({ length: n }, () => [Math.floor(rnd() * 120), bytes(Math.floor(rnd() * 90))] as [number, Uint8Array]);
}
function changed(walk: [number, Uint8Array][]): [number, Uint8Array][] {
  return walk.map(([t, d]) => {
    const c = d.slice();
    if (c.length && rnd() < 0.5) c[Math.floor(rnd() * c.length)] ^= 1 << Math.floor(rnd() * 8);
    return [rnd() < 0.05 ? t + 1 : t, c] as [number, Uint8Array];
  });
}
for (let i = 0; i < 2000 * ROUNDS; i++) {
  const w = madeWalk();
  check("contentHash", 860, [w], () => contentHash(fakeRec(w)));
  const w2 = rnd() < 0.5 ? w.map(([t, d]) => [t, d.slice()] as [number, Uint8Array]) : changed(w);
  check("sameContent", 861, [w, w2], () => sameContent(fakeRec(w), fakeRec(w2)));
}

// ---- the public samples' records -------------------------------------------------------------------------------------

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

let sampleRecords = 0;
const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  const all: Rec[] = [];
  const visit = (list: Rec[]) => {
    for (const r of list) {
      all.push(r);
      visit(r.children);
    }
  };
  visit(recs);
  // every record: its bytes, a cut copy, and the walk of its tree (VWX_STRIDE takes every n-th file)
  const step = 1;
  for (let i = 0; i < all.length; i += step) {
    const r = all[i];
    const d = r.data;
    sampleRecords++;
    check("hasGuid", 856, [d], () => hasGuid(d));
    const owner = "123456789";
    check("setOwner", 852, [d, owner], () => {
      const c = d.slice();
      setOwner(c, BigInt(owner));
      return c;
    });
    check("setNext", 853, [d, true], () => {
      const c = d.slice();
      setNext(c, true);
      return c;
    });
    const cut = d.slice(0, Math.max(0, d.length - 1 - Math.floor(rnd() * 20)));
    check("hasGuid", 856, [cut], () => hasGuid(cut));
    const w = walkOf(r);
    check("contentHash", 860, [w], () => contentHash(fakeRec(w)));
    check("sameContent", 861, [w, w], () => sameContent(fakeRec(w), fakeRec(w)));
    const other = walkOf(all[(i + 1) % all.length]);
    check("sameContent", 861, [w, other], () => sameContent(fakeRec(w), fakeRec(other)));
    const text = d.slice(Math.floor(d.length / 2), Math.floor(d.length / 2) + 4);
    if (text.length) check("holdsText", 859, [d, text], () => holdsText(d, text));
    check("textUnit", 858, [d, Math.floor(d.length / 3)], () => textUnit(d, Math.floor(d.length / 3)));
  }
}

// ---- walls and copy rules (edit.ts), on made-up cut-off cases and the public samples' records -----------------------

const WALL_DRAWING_TYPES = [2, 5, 17, 21];
/** the end-cut closures as the TypeScript gives them: along, across and pointSide per point, and the arguments for the module */
function endCutCase(length: number, pts: Pt[], alongs: number[], acrosses: number[]) {
  const idx = new Map(pts.map((q, i) => [q, i]));
  const pointSide = (a: number) => (a < length / 3 ? "start" : a > (2 * length) / 3 ? "end" : "between");
  return {
    sides: alongs.map(pointSide),
    g: {
      length,
      points: pts,
      along: (q: Pt) => alongs[idx.get(q) as number],
      across: (q: Pt) => acrosses[idx.get(q) as number],
      pointSide,
    },
  };
}
function endCutChecks(length: number, pts: Pt[], alongs: number[], acrosses: number[]): void {
  const c = endCutCase(length, pts, alongs, acrosses);
  for (const end of ["start", "end"] as const) {
    check("wallEndCut", 862, [length, alongs, acrosses, c.sides, end], () => wallEndCut(c.g, end));
  }
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const length = rnd() < 0.05 ? 0 : 1 + rnd() * 5000;
  const n = Math.floor(rnd() * 9);
  const pts: Pt[] = [];
  const alongs: number[] = [];
  const acrosses: number[] = [];
  for (let k = 0; k < n; k++) {
    pts.push({ x: num(), y: num() });
    alongs.push(rnd() < 0.5 ? (rnd() - 0.5) * 3 : length * (rnd() < 0.5 ? 0 : 1) + (rnd() - 0.5) * 2);
    acrosses.push(rnd() < 0.2 ? pick(SPECIAL) : (rnd() - 0.5) * 300);
  }
  endCutChecks(length, pts, alongs, acrosses);
}
for (const units of [undefined, "", "Millimeters", "feet and inches", "Inches", "MILES", "Yards", "metres", "foot"]) {
  check("plainWalls", 864, [units], () => plainWalls(units));
}
for (let i = 0; i < 40 * ROUNDS; i++) {
  const parts = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => {
    const d = bytes(Math.floor(rnd() * 0x40) + (rnd() < 0.2 ? 0 : 0x30));
    if (d.length > 0x19 && rnd() < 0.8) d[0x19] = pick([5, 11, 2, 0]);
    return d;
  });
  const cls = pick([0, 3, -1, 2 ** 32 + 7, 1.9, NaN, Infinity, 0xdeadbeef]);
  check("classPlainWall", 865, [parts, cls], () => {
    const c = parts.map((p) => p.slice());
    classPlainWall(c, cls);
    return c;
  });
}

// the public samples: copy rules, inserts, mesh faces, and each wall's plan and end cuts
let sampleWalls = 0;
for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  const all: Rec[] = [];
  const visit = (list: Rec[]) => {
    for (const r of list) {
      all.push(r);
      visit(r.children);
    }
  };
  visit(recs);
  const tree = (x: Rec): { type: number; children: unknown[] } => ({ type: x.type, children: objectChildren(x).map(tree) });
  for (const r of all) {
    check("copyable", 867, [tree(r)], () => copyable(r));
    check("isWallInsert", 866, [r.type, r.parent ? r.parent.type : null], () => isWallInsert(r));
    check("withFaces", 868, [r.type, r.children.map((c) => c.type)], () =>
      withFaces(r).map((x) => (x === r ? 0 : r.children.indexOf(x) + 1)),
    );
    if (r.type !== 68) continue;
    const kids = objectChildren(r);
    check("wallPlan", 863, [r.data, kids.map((c) => ({ type: c.type, points: shapeOf(c)?.points ?? [] }))], () => wallPlan(r));
    const w = readWall(r.data);
    if (!w) continue;
    sampleWalls++;
    // the drawing lies across the wall as wallPlan reads it; the sides split the line in thirds
    const length = pointGap(w.start, w.end);
    const u = unitVec(w.start, w.end);
    const pts: Pt[] = kids.filter((c) => WALL_DRAWING_TYPES.includes(c.type)).flatMap((c) => shapeOf(c)?.points ?? []);
    const alongs = pts.map((q) => (q.x - w.start.x) * u.x + (q.y - w.start.y) * u.y);
    const acrosses = pts.map((q) => (q.y - w.start.y) * u.x - (q.x - w.start.x) * u.y);
    endCutChecks(length, pts, alongs, acrosses);
  }
}

// ---- sweeps, mesh pieces and hulls (edit.ts) ------------------------------------------------------------------------

/** a made-up profile ring (flat xy pairs, counter-clockwise), mostly convex, sometimes random */
function ringOf(): number[] {
  const n = rnd() < 0.05 ? Math.floor(rnd() * 3) : 3 + Math.floor(rnd() * 7);
  const r = 1 + rnd() * 100;
  const ring: number[] = [];
  for (let k = 0; k < n; k++) {
    if (rnd() < 0.2) ring.push((rnd() - 0.5) * r, (rnd() - 0.5) * r);
    else {
      const a = (k / n) * 2 * Math.PI + rnd() * 0.2;
      ring.push(Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  return ring;
}
/** a made-up path of 3D points: a polyline with corners, sometimes repeated points and special values */
function pathOf(): number[][] {
  const m = 1 + Math.floor(rnd() * 6);
  return Array.from({ length: m }, () => (rnd() < 0.1 ? [0, 0, 0] : [num() * 10, num() * 10, rnd() < 0.5 ? 0 : num() * 10]));
}
/** a made-up face: triangles, quads (convex, bow ties, planar, twisted), long convex and concave polygons */
function faceOf(): number[] {
  const n = pick([3, 3, 4, 4, 5, 6, 9, 12, 25]);
  const pts: number[][] = [];
  const shape = rnd();
  for (let k = 0; k < n; k++) {
    if (shape < 0.3) {
      // a regular-ish convex outline in a random plane
      const a = (k / n) * 2 * Math.PI;
      pts.push([Math.cos(a) * 10, Math.sin(a) * 10, rnd() < 0.5 ? 0 : (rnd() - 0.5) * 2]);
    } else if (shape < 0.5) {
      // a bow tie or a twisted quad: alternate corners cross over
      pts.push([k % 2 ? 10 : 0, k < 2 ? 0 : 10, rnd() < 0.3 ? 0 : (rnd() - 0.5) * 4]);
    } else if (shape < 0.6) {
      pts.push([(rnd() - 0.5) * 50, (rnd() - 0.5) * 50, 0]);
    } else {
      pts.push([num() * 5, num() * 5, rnd() < 0.6 ? 0 : num()]);
    }
  }
  return pts.flat();
}
for (let i = 0; i < 2000 * ROUNDS; i++) {
  const pts = Array.from({ length: Math.floor(rnd() * 31) }, () => (rnd() < 0.2 ? { x: num(), y: num() } : { x: Math.floor(rnd() * 6), y: Math.floor(rnd() * 6) }));
  check("convexHull", 869, [pts], () => convexHull(pts));
}
for (let i = 0; i < 1500 * ROUNDS; i++) {
  const path = pathOf();
  const closed = rnd() < 0.4;
  const lock = rnd() < 0.5;
  check("pathFrames", 870, [path, closed, lock], () => {
    const pf = pathFrames(path, closed, lock);
    return { segs: pf.segs, dirs: pf.dirs, frames: pf.frames.map((f) => ({ right: f.right, up: f.up })), lengths: pf.lengths, total: pf.total };
  });
  const dirs = pathFrames(path, closed, lock).dirs;
  if (dirs.length > 0) {
    for (let k = 0; k < path.length; k++) check("mitreOf", 871, [dirs, closed, k], () => mitreOf(dirs, closed, k));
  }
  const ring = ringOf();
  const scale = pick([1, 2, 0.5, 3, NaN, 1.7]);
  check("sweepFaces", 872, [ring, path, closed, scale, lock], () => sweepFaces(ring, path, closed, scale, lock));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const face = faceOf();
  check("meshPieces", 873, [face], () => meshPieces(face));
  const t = rnd() < 0.2 ? Array.from({ length: 9 }, () => num()) : Array.from({ length: 9 }, () => (rnd() < 0.3 ? 0 : Math.floor(rnd() * 5)));
  check("hasArea", 874, [t], () => hasArea(t));
}

// timing: convexHull on a large cloud, meshPieces on a large convex face, sweepFaces on a long path, warm, copies in and
// out. A module that renews (past 64 MB) is not in use until it is back: each call waits for wasm.inUse() first.
await (async () => {
  const cloud2 = Array.from({ length: 200000 }, () => ({ x: rnd() * 1000, y: rnd() * 1000 }));
  const bigFace = Array.from({ length: 1000 }, (_, k) => [Math.cos((k / 1000) * 2 * Math.PI) * 50, Math.sin((k / 1000) * 2 * Math.PI) * 50, 0]).flat();
  const ringBig = Array.from({ length: 60 }, (_, k) => [Math.cos((k / 60) * 2 * Math.PI) * 5, Math.sin((k / 60) * 2 * Math.PI) * 5]).flat();
  const pathBig = Array.from({ length: 3000 }, (_, k) => [k * 0.5, Math.sin(k / 40) * 20, Math.cos(k / 70) * 20]);
  const waitUse = async (): Promise<void> => {
    while (!wasm.inUse()) await new Promise((r) => setTimeout(r, 20));
  };
  const timeTs = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) f();
    return (performance.now() - t0) / 3;
  };
  const timeWasm = async (op: number, input: unknown[]): Promise<number> => {
    await waitUse();
    wasm.strict(op, input);
    const t0 = performance.now();
    for (let i = 0; i < 3; i++) {
      await waitUse();
      wasm.strict(op, input);
    }
    return (performance.now() - t0) / 3;
  };
  const row = async (label: string, op: number, input: unknown[], f: () => unknown): Promise<void> => {
    await waitUse();
    const d = differ(wasm.strict(op, input), f(), label);
    if (d) {
      failures++;
      shown.push(d);
    }
    const ts = timeTs(f);
    const w = await timeWasm(op, input);
    console.log(`timing ${label}: TypeScript ${ts.toFixed(2)} ms, wasm ${w.toFixed(2)} ms`);
  };
  await row("convexHull over 200,000 points", 869, [cloud2], () => convexHull(cloud2));
  await row("meshPieces over a 1000-corner convex face", 873, [bigFace], () => meshPieces(bigFace));
  await row("sweepFaces, a 60-point ring along 3000 points", 872, [ringBig, pathBig, false, 1, false], () =>
    sweepFaces(ringBig, pathBig, false, 1, false),
  );
})();


// ---- timing ---------------------------------------------------------------------------------------------------------

const big = cloud(300000);
const timeIt = (f: () => unknown): number => {
  f();
  const t = performance.now();
  for (let i = 0; i < 5; i++) f();
  return (performance.now() - t) / 5;
};
const tsGrow = timeIt(() => growBox3(null, big));
const wasmGrow = timeIt(() => wasm.strict(848, [null, big]));
const same = differ(wasm.strict(848, [null, big]), growBox3(null, big), "growBox3 big");
if (same) {
  failures++;
  shown.push(same);
}

console.log(`sample walls: ${sampleWalls}`);
console.log(`edit helpers (ops 840-874): ${compared} compared (${sampleRecords} sample records), ${handed} handed to the TypeScript, ${failures} differ`);
for (const s of shown) console.log(`  ${s}`);
console.log(`growBox3 over ${big.length / 3} points: TypeScript ${tsGrow.toFixed(2)} ms, wasm ${wasmGrow.toFixed(2)} ms (copies in and out)`);
if (failures > 0) process.exit(1);
