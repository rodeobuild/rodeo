// Checks vwx.wasm's edit.ts helpers (ops 840 to 861, ../rust/src/edit_geom.rs and edit_records.rs) against edit.ts, to the
// bit. Run from web/:
//   npx tsx packages/vwx/src/vwxEditWasm.check.ts </dev/null
// Seeded made-up inputs (VWX_ROUNDS scales them, default 1): points, segments, boxes (also shorter than six numbers),
// matrices, byte records (cut short, corrupted), walks; with the degenerate cases kept in (zero length, collinear, NaN,
// Infinity, -0, a turn past 150°). Then the public samples' records (VWX_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/vwx, recursively; VWX_STRIDE=n takes every n-th file). A trap or a difference
// fails; an error must have the same message on both sides. Ends with the timings of growBox3 on a large point list.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { mitreCutsTs } from "./mitreCuts.ts";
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
  packStr,
  spliced,
  placementIn3D,
  faceNormal,
  cornerUvs,
  insideLoop,
  boxSize,
  centreOf,
  onTriangles,
  insideRing,
  segmented,
  insetRing,
  toBase64,
  fromBase64,
  unionBox,
  writeGroupBox,
  cameraPointsThrough,
  formatList,
  typeLabel,
  readTree,
  locus3dRecord,
  poly3dRecord,
  ownDirection,
  visibilityCode,
  helixPoints,
  halfSpaceBox,
  setViewportListName,
  formatSignature,
  mayHold,
  clipboardHolds,
  templateOf,
  profileRingOf,
  cornersOf,
  extrudable,
  pathPointsOf,
} from "./edit.ts";
import { buildTree, splitRecords, Rec } from "./records.ts";
import { Model } from "./model.ts";
import { mappingBox, objectTriangles } from "./model3d.ts";
import type { FormatDef } from "./params.ts";
import { cameraRecordThrough, keptPart, linearDimension, defaultMappingOf, sheetHeld, stretchableSlab, stretchableSlabOf, stretchableWall, stretchableWallOf } from "./edit.ts";
import { meshRecords, readClipboard, readTexture, Session, standExtrude, standSweep } from "./edit.ts";
import { extrudeShell, meshShell } from "./builtins.ts";
import { decodeShape, readRectFrame, rectCorners } from "./geometry.ts";
import { contourAtTs as contourAt } from "./contours.ts";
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
  check("mitreCuts", 846, [a, la, ea, b, lb, eb], () => mitreCutsTs(a, la, ea, b, lb, eb));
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
  check("mitreCuts", 846, [a, la, ea, b, lb, eb], () => mitreCutsTs(a, la, ea, b, lb, eb));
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


// ---- 3D and list helpers (edit_solids.rs, ops 875 to 884) -------------------------------------------------------------

/** a number list of random length: numbers from num(), and whole numbers, sometimes special values */
function numList(maxLen: number): number[] {
  return Array.from({ length: Math.floor(rnd() * (maxLen + 1)) }, () => (rnd() < 0.3 ? Math.floor(rnd() * 7) - 3 : num()));
}
/** a list of corners as x, y, z triples (sometimes a corner repeated) */
function triples(maxCorners: number): number[] {
  const n = Math.floor(rnd() * (maxCorners + 1));
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    if (rnd() < 0.1 && out.length >= 3) out.push(out[out.length - 3]!, out[out.length - 2]!, out[out.length - 1]!);
    else out.push(num(), num(), num());
  }
  return out;
}
const PACK_STRINGS = ["", "a", "Wall", "Café", "中文", "😀 emoji", "tab\there", "x".repeat(300), "\u0000"];
for (let i = 0; i < 300 * ROUNDS; i++) {
  const s = rnd() < 0.5 ? pick(PACK_STRINGS) : Array.from({ length: Math.floor(rnd() * 12) }, () => pick(["a", "é", "中", "😀", " ", "7"])).join("");
  check("packStr", 875, [s], () => packStr(s));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const list = numList(12);
  const start = rnd() < 0.1 ? num() : Math.floor(rnd() * (list.length + 4)) - 2;
  const count = rnd() < 0.2 ? num() : Math.floor(rnd() * 5) - 1;
  const items = numList(5);
  check("spliced", 876, [list, start, count, items], () => spliced(list, start, count, items));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const d = new Uint8Array(Math.floor(rnd() * 240));
  const view = new DataView(d.buffer);
  for (let k = 0; k + 8 <= d.length; k += 8) view.setFloat64(k, rnd() < 0.4 ? pick([0, 1, -1, 1e-13, 2, NaN, Infinity, 0.25]) : num(), true);
  const at = Math.floor(rnd() * 40) * (rnd() < 0.95 ? 8 : 1);
  check("placementIn3D", 877, [d, at], () => placementIn3D(d, at));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const corners = triples(8);
  check("faceNormal", 878, [corners], () => faceNormal(corners));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const face = triples(8);
  const piece = rnd() < 0.7 ? face.slice(0, 3 * Math.floor(rnd() * (face.length / 3 + 1))) : triples(3);
  const uvs = numList(20);
  check("cornerUvs", 879, [face, uvs, piece], () => cornerUvs(face, uvs, piece));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const p = numList(3);
  const loop = numList(16);
  check("insideLoop", 880, [p, loop], () => insideLoop(p, loop));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const tris = numList(30);
  check("boxSize", 881, [tris], () => boxSize(tris));
  const corners = triples(10);
  check("centreOf", 882, [corners], () => centreOf(corners));
}
for (let i = 0; i < 3000 * ROUNDS; i++) {
  const t = rnd() < 0.5 ? numList(27) : Array.from({ length: 9 * (1 + Math.floor(rnd() * 3)) }, () => Math.floor(rnd() * 5));
  const inTri = t.length >= 9 && rnd() < 0.5;
  const p = inTri ? [t[0]! + 0.5 * (t[3]! - t[0]!) + 0.25 * (t[6]! - t[0]!), t[1]! + 0.5 * (t[4]! - t[1]!) + 0.25 * (t[7]! - t[1]!), t[2]! + 0.5 * (t[5]! - t[2]!) + 0.25 * (t[8]! - t[2]!)] : numList(3);
  const eps = rnd() < 0.3 ? 0 : pick([1e-9, 1e-3, 0.5]);
  check("onTriangles", 883, [p, t, eps], () => onTriangles(p, t, eps));
}
for (let i = 0; i < 4000 * ROUNDS; i++) {
  const ring: number[][] = Array.from({ length: Math.floor(rnd() * 12) }, () => (rnd() < 0.1 ? [] : [num(), num()]));
  const x = num();
  const y = num();
  const tol = pick([0, 1e-6, 0.5, NaN]);
  check("insideRing", 884, [x, y, ring, tol], () => insideRing(x, y, ring, tol));
}

// ---- helpers 885 to 898 (edit_solids.rs) ----------------------------------------------------------------------------

/** a flat list's pairs as {x, y} */
const xyOf = (flat: number[]): { x: number; y: number }[] => Array.from({ length: flat.length >> 1 }, (_, i) => ({ x: flat[2 * i], y: flat[2 * i + 1] }));
/** nested [x, y, z] lists flattened, and nested results flattened for comparison */
const flatten = (v: unknown): unknown => (Array.isArray(v) && v.length && Array.isArray(v[0]) ? (v as unknown[][]).flat() : v);
const boxOf = (b: number[] | null): { x0: number; y0: number; x1: number; y1: number } | null =>
  b === null ? null : { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
const flatBox = (b: unknown): unknown => (b === null || Array.isArray(b) ? b : [(b as { x0: number }).x0, (b as { y0: number }).y0, (b as { x1: number }).x1, (b as { y1: number }).y1]);
/** a random point list, flat (x, y, z triples), with some repeats and special values */
function triplesFlat(maxCorners: number): number[] {
  return triples(maxCorners);
}
/** a random ring of flat x, y pairs: a jittered circle (usually counter-clockwise), or random points */
function ringFlat(maxN: number): number[] {
  const n = Math.floor(rnd() * (maxN + 1));
  const out: number[] = [];
  if (rnd() < 0.6) {
    const r = 1 + rnd() * 50;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n + rnd() * 0.2;
      out.push(r * Math.cos(a) * (1 + rnd() * 0.3), r * Math.sin(a));
    }
  } else {
    for (let i = 0; i < n; i++) out.push(num(), num());
  }
  return out;
}
const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// segmented: a flattened outline, pieces about `length` long
for (let i = 0; i < 1500 * ROUNDS; i++) {
  const pts = triplesFlat(40);
  const closed = rnd() < 0.5;
  const length = pick([0, 0.5, 1, 3, 10, 40, NaN, Infinity]);
  const corners: number[] = [];
  for (let k = Math.floor(rnd() * 4); k > 0; k--) {
    if (pts.length >= 3 && rnd() < 0.5) {
      const j = Math.floor(rnd() * (pts.length / 3)) * 3;
      corners.push(pts[j], pts[j + 1]);
    } else corners.push(num(), num());
  }
  const ps: number[][] = Array.from({ length: pts.length / 3 }, (_, k) => [pts[3 * k], pts[3 * k + 1], pts[3 * k + 2]]);
  check("segmented", 885, [pts, closed, length, corners], () => segmented(ps, closed, length, xyOf(corners)), flatten);
}

// insetRing: a ring moved in by d, mitred
for (let i = 0; i < 1500 * ROUNDS; i++) {
  const ring = ringFlat(12);
  const d = pick([0, 1, -1, 2.5, -0.25, 1e-9, 40, NaN]) * (rnd() < 0.5 ? 1 : rnd());
  check("insetRing", 886, [ring, d], () => insetRing(ring, d));
}

// toBase64 and fromBase64, the clipboard's text, as made and as cut or altered
for (let i = 0; i < 1000 * ROUNDS; i++) {
  const bytes = Uint8Array.from({ length: Math.floor(rnd() * 60) }, () => Math.floor(rnd() * 256));
  check("toBase64", 887, [bytes], () => toBase64(bytes));
  let s = toBase64(bytes);
  const mode = Math.floor(rnd() * 8);
  if (mode === 1 && s.length) s = s.slice(0, Math.floor(rnd() * s.length));
  else if (mode === 2) s = s.replace(/=+$/, "");
  else if (mode === 3) s = s.slice(0, 2) + " \n\t" + s.slice(2);
  else if (mode === 4 && s.length) s = s.slice(0, 3) + "*" + s.slice(4);
  else if (mode === 5) s = s + "=";
  else if (mode === 6) s = s + pick(["A", "AB", "ABC", "ABCD", "é", "=", "=="]);
  else if (mode === 7) s = "" + pick(BASE64_CHARS.split("")) + s;
  check("fromBase64", 888, [s], () => fromBase64(s), (v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// toBase64 as btoa gives it (the text a copy has always held), at every length to 700 and past a 32 KB chunk: the TypeScript
// writes its characters as codes, so this is the check that it still matches
{
  const btoaOf = (d: Uint8Array): string => {
    let s = "";
    for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
    return btoa(s);
  };
  for (let len = 0; len <= 700; len++) {
    const d = Uint8Array.from({ length: len }, () => Math.floor(rnd() * 256));
    compared++;
    if (toBase64(d) !== btoaOf(d)) {
      failures++;
      if (shown.length < 20) shown.push(`toBase64 of ${len} bytes differs from btoa`);
    }
  }
  for (const len of [40000, 65537, 200001]) {
    const d = Uint8Array.from({ length: len }, () => Math.floor(rnd() * 256));
    compared++;
    if (toBase64(d) !== btoaOf(d)) failures++;
  }
}

// unionBox: two boxes, or a missing one
for (let i = 0; i < 1000 * ROUNDS; i++) {
  const box = () => (rnd() < 0.15 ? null : [num(), num(), num(), num()]);
  const a = box();
  const b = box();
  check("unionBox", 889, [a, b], () => unionBox(boxOf(a), boxOf(b)), flatBox);
}

// writeGroupBox: a group's bounds in its record, short records too
for (let i = 0; i < 1000 * ROUNDS; i++) {
  const d = Uint8Array.from({ length: pick([0, 0x50, 0x6f, 0x87, 0x88, 0x98, 0x9c, 0xa0, 0xc4, 0x140]) + Math.floor(rnd() * 4) }, () => Math.floor(rnd() * 256));
  if (d.length >= 0x9c + 8 && rnd() < 0.4) new DataView(d.buffer).setFloat64(0x9c, pick([0, 1e301, -5, NaN]), true);
  const box = rnd() < 0.2 ? null : [num(), num(), num(), num()];
  check("writeGroupBox", 890, [d, box], () => {
    const c = d.slice();
    writeGroupBox(c, boxOf(box));
    return c;
  }, (v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// cameraPointsThrough: the camera's and look-to points through a matrix, raised by dz
for (let i = 0; i < 1000 * ROUNDS; i++) {
  const vals = Array.from({ length: 6 }, () => (rnd() < 0.2 ? null : num()));
  const names = ["__Point3DCameraX", "__Point3DCameraY", "__Point3DCameraZ", "__Point3DLookToX", "__Point3DLookToY", "__Point3DLookToZ"];
  const m = { a: num(), b: num(), c: num(), d: num(), e: num(), f: num() };
  const dz = pick([0, 0, 1.5, -3, NaN]);
  check("cameraPointsThrough", 891, [vals, m, dz], () => {
    const map: Record<string, number | null> = {};
    names.forEach((n, k) => (map[n] = vals[k]));
    return Object.entries(cameraPointsThrough((n) => map[n] ?? null, m, dz));
  }, (v) => v);
}

// formatList: the kind of list a record format sits in
for (let i = 0; i < 400 * ROUNDS; i++) {
  const hasParent = rnd() < 0.85;
  const type = pick([76, 76, 25, 11, 0, 1000, 2.5]);
  const data = Uint8Array.from({ length: Math.floor(rnd() * 0x60) }, () => pick([0x41, 0x42, 0x65, 0x20, Math.floor(rnd() * 256)]));
  check("formatList", 892, [hasParent ? type : null, hasParent ? data : null], () => formatList((hasParent ? { parent: { type, data } } : { parent: null }) as never));
}

// typeLabel: a name for each object type, or type-N
for (let i = 0; i < 400 * ROUNDS; i++) {
  const t = pick([2, 3, 5, 6, 9, 10, 11, 13, 14, 15, 17, 18, 21, 24, 25, 34, 38, 40, 63, 68, 71, 81, 84, 86, 113, 114, 122, 0, -0, 1, 7, 2.5, NaN, 1e21, -1]);
  check("typeLabel", 893, [t], () => typeLabel(t));
}

// readTree: records in pre-order, with the first's type; sometimes cut or out of order
for (let i = 0; i < 600 * ROUNDS; i++) {
  const root = pick([25, 114, 9]);
  const n = Math.floor(rnd() * 7);
  const list: { data: Uint8Array; parent: number }[] = [];
  const stack: number[] = [];
  for (let k = 0; k < n; k++) {
    const d = new Uint8Array(0x50 + Math.floor(rnd() * 8));
    new DataView(d.buffer).setBigUint64(0, BigInt(rnd() < 0.05 ? 7 : d.length), true);
    d[0x19] = k === 0 ? root : pick([root, 10, 11]);
    let parent = -1;
    if (k > 0) {
      while (stack.length && rnd() < 0.4) stack.pop();
      parent = stack.length && rnd() > 0.05 ? stack[stack.length - 1] : rnd() < 0.5 ? -1 : 9;
    }
    stack.push(k);
    list.push({ data: d, parent });
  }
  const wire = list.map((r) => [r.data, r.parent]);
  check("readTree", 894, [wire, root], () => {
    const t = readTree(list as never, root);
    return [t.recs, t.parent];
  }, (v) => v);
}

// locus3dRecord: a new 3D locus's bytes
for (let i = 0; i < 200 * ROUNDS; i++) {
  const x = num();
  const y = num();
  const z = num();
  const cls = pick([0, 1, 5, -1, 2.7, 4294967297, NaN]);
  check("locus3dRecord", 895, [x, y, z, cls], () => locus3dRecord(x, y, z, cls), (v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// poly3dRecord: a 3D polygon round a face, with a head's bytes and a like record's attributes
for (let i = 0; i < 600 * ROUNDS; i++) {
  const head = Uint8Array.from({ length: pick([0, 0x80, 0xd2, 0xd3, 0x120, 400]) + Math.floor(rnd() * 3) }, () => Math.floor(rnd() * 256));
  if (head.length > 0x19 && rnd() < 0.5) head[0x19] = pick([25, 9]);
  const face = triplesFlat(9);
  if (face.length % 3) face.length -= face.length % 3;
  const like = { classIndex: pick([0, 3, 77]), data: Uint8Array.from({ length: pick([0, 0x40, 0x68, 0x90]) }, () => Math.floor(rnd() * 256)) };
  const closed = rnd() < 0.5;
  check("poly3dRecord", 896, [head, face, like.classIndex, like.data, closed], () => poly3dRecord(head, face, like, closed), (v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// ownDirection: a light's direction in a plug-in's own frame, with and without a matrix
for (let i = 0; i < 800 * ROUNDS; i++) {
  const d = Uint8Array.from({ length: pick([0, 0x100, 0x138, 0x140, 0x150]) }, () => Math.floor(rnd() * 256));
  if (d.length >= 0x138 && rnd() < 0.7) {
    for (let k = 0; k < 9; k++) new DataView(d.buffer).setFloat64(0xf0 + 8 * k, pick([1, 0, -1, 0.5, 2, num()]), true);
  }
  const dir = pick([[0, 0, 1], [1, 2, 3], [0, 0, 0], [1, NaN, 0], [1, 2], [num(), num(), num()]]);
  check("ownDirection", 897, [d, dir], () => ownDirection(d, dir as [number, number, number]), (v) => v);
}

// visibilityCode: the stored code, or the error naming the three visibilities
for (const v of ["visible", "hidden", "grayed", "shown", "", "toString"]) {
  check("visibilityCode", 898, [v], () => visibilityCode(v as never));
}

// ---- helpers 899 to 909 (edit_solids.rs) ----------------------------------------------------------------------------

/** a node of a record tree for templateOf: [bytes, skip, children] for the wasm; the same nodes for the TypeScript */
function treeNode(depth: number): { data: Uint8Array; skip: boolean; children: unknown[] } {
  const data = Uint8Array.from({ length: 1 + Math.floor(rnd() * 12) }, () => Math.floor(rnd() * 256));
  const kids = depth < 4 ? Array.from({ length: Math.floor(rnd() * 3) }, () => treeNode(depth + 1)) : [];
  return { data, skip: rnd() < 0.15, children: kids };
}
const wireTree = (n: { data: Uint8Array; skip: boolean; children: unknown[] }): unknown[] => [n.data, n.skip, (n.children as typeof n[]).map(wireTree)];

/** a shape record's type and bytes: a drawable type, or any other, with random bytes in a plausible size */
function shapeRecord(): { type: number; data: Uint8Array } {
  const type = pick([2, 3, 5, 6, 13, 21, 9, 25, 3, 5, 21, 6, 2, 40]);
  const data = Uint8Array.from({ length: pick([0, 0x50, 0x68, 0x90, 0xd2, 0x100, 0x140]) + Math.floor(rnd() * 40) }, () => Math.floor(rnd() * 256));
  // many shapes read their points from bytes that are small whole numbers, so most of them decode
  if (rnd() < 0.6) {
    const view = new DataView(data.buffer);
    for (let at = 0x68; at + 8 <= data.length; at += 8) if (rnd() < 0.5) view.setFloat64(at, Math.floor(rnd() * 200) - 100 + (rnd() < 0.1 ? 1e-7 : 0), true);
  }
  return { type, data };
}

// helixPoints: a coil round a path, or the message about its points or its turns
for (let i = 0; i < 500 * ROUNDS; i++) {
  const path = Array.from({ length: 2 + Math.floor(rnd() * 5) }, () => [num(), num(), num()]);
  const closed = rnd() < 0.3;
  const turns = pick([0.5, 1, 2, 3.5, 200, 2000, 0]);
  const r0 = pick([0.5, 1, 3]);
  const r1 = pick([0.5, 2, 0]);
  const start = pick([0, 45, 180, -90, 1e3]);
  const reverse = rnd() < 0.5;
  const flat = path.flat();
  check("helixPoints", 899, [flat, closed, turns, r0, r1, start, reverse], () => helixPoints(path, closed, turns, r0, r1, start, reverse), flatten);
}

// halfSpaceBox: the box of the solid's half the 3D polygon cuts, or the message why not
for (let i = 0; i < 400 * ROUNDS; i++) {
  const L = pick([10, 100, 0.5]);
  const z = pick([0, 0, 0, 1e-9, 5]);
  const poly = [[-L, -L, z], [L, -L, z], [L, L, z], [-L, L, z]];
  if (rnd() < 0.2) poly.push([0, 0, z + (rnd() < 0.5 ? 0.0 : 3)]);
  if (rnd() < 0.2) poly.reverse();
  const solid = Array.from({ length: Math.floor(rnd() * 30) }, () => [(rnd() * 2 - 1) * L * 0.8, (rnd() * 2 - 1) * L * 0.8, (rnd() * 2 - 1) * 40]).flat();
  const reverse = rnd() < 0.5;
  check("halfSpaceBox", 900, [poly.flat(), reverse, solid], () => {
    const r = halfSpaceBox(poly, reverse, solid);
    return typeof r === "string" ? r : Array.from(r);
  });
}

// setViewportListName: an entry's name in a viewport's list, in lists the probe builds and in damaged ones
for (let i = 0; i < 400 * ROUNDS; i++) {
  const at = pick([0x338, 0x33c, 0x34e, 0x354]);
  const layers = Math.floor(rnd() * 4);
  const classes = Math.floor(rnd() * 3);
  const size = at + 6 + (layers + classes) * 8 + (rnd() < 0.1 ? 3 : 0);
  const d = new Uint8Array(size).map(() => Math.floor(rnd() * 256));
  const view = new DataView(d.buffer);
  view.setUint16(at, 0, true);
  view.setUint16(at + 2, layers, true);
  view.setUint16(at + 4, classes, true);
  const k = pick([0, 1, 2, 5, layers + classes - 1, layers + classes]);
  const name = pick([0, 7, 0xffff, 65536 + 3]);
  check("setViewportListName", 901, [d, k, name], () => {
    const c = d.slice();
    setViewportListName(c, k, name);
    return c;
  }, (v) => (v instanceof Uint8Array ? Array.from(v) : v));
}

// formatSignature: a record format's kind and its fields' types and places
for (let i = 0; i < 300 * ROUNDS; i++) {
  const d = Uint8Array.from({ length: Math.floor(rnd() * 80) }, () => Math.floor(rnd() * 256));
  check("formatSignature", 902, [d], () => formatSignature(d));
}

// mayHold and clipboardHolds: the copied records that may hold parts left in a file, as base64 text
for (let i = 0; i < 300 * ROUNDS; i++) {
  const records = Array.from({ length: Math.floor(rnd() * 4) }, () => {
    const d = Uint8Array.from({ length: 0x50 + Math.floor(rnd() * 8) }, () => Math.floor(rnd() * 256));
    d[0x19] = pick([114, 14, 10, 25]);
    let s = toBase64(d);
    if (rnd() < 0.1) s = s.slice(0, Math.floor(rnd() * s.length));
    return s;
  });
  const data = { records: records.map((data) => ({ data })) } as never;
  check("mayHold", 903, [records], () => mayHold(data), (v) => (Array.isArray(v) ? v.map((b) => Array.from(b as Uint8Array)) : v));
  check("clipboardHolds", 904, [records], () => clipboardHolds(data));
}

// templateOf: a record tree's records in pre-order, the skipped children left out
for (let i = 0; i < 400 * ROUNDS; i++) {
  const root = treeNode(0);
  const wire = wireTree(root);
  check("templateOf", 905, [wire], () => {
    const t = templateOf(root as never, (r) => (r as unknown as { skip: boolean }).skip);
    return [t.recs, t.parent];
  }, (v) => v);
}

const shapeHits = { profile: 0, path: 0, owned: 0 };
/**
 * A shape's parent as the module takes it: null, or [type, bytes]. Sometimes an extrude (type 24) whose 3D box is the
 * rectangle's own frame, or near it, which is what rectFrameIn reads (a rectangle in an extrude's profile), so the
 * owner's bytes decide the outline there. Returns the parent record too.
 */
function ownerFor(type: number, data: Uint8Array): { type: number; data: Uint8Array } | null {
  if (rnd() < 0.6) return null;
  const owner = Uint8Array.from({ length: pick([204, 240, 324]) }, () => Math.floor(rnd() * 256));
  if (type === 3 && rnd() < 0.7) {
    let fr: ReturnType<typeof readRectFrame> | null = null;
    try {
      fr = readRectFrame(data);
    } catch {
      fr = null;
    }
    if (fr) {
      const cs = rectCorners(fr);
      const xs = cs.map((p) => p.x);
      const ys = cs.map((p) => p.y);
      const box = [Math.max(...xs), Math.max(...ys), 0, Math.min(...xs), Math.min(...ys), 0];
      const dv = new DataView(owner.buffer);
      box.forEach((v, k) => dv.setFloat64(0x9c + 8 * k, rnd() < 0.2 ? v + pick([1e-3, -5, 1e-9]) : v, true));
    }
  }
  return { type: pick([24, 24, 24, 9, 2]), data: owner };
}
const ownerIn = (parent: { type: number; data: Uint8Array } | null): unknown[] | null => (parent ? [parent.type, parent.data] : null);
// profileRingOf, cornersOf, extrudable and pathPointsOf: a shape record's outline, corners, extrudability and path
for (let i = 0; i < 1500 * ROUNDS; i++) {
  const { type, data } = shapeRecord();
  const parent = ownerFor(type, data);
  if (parent && parent.type === 24) shapeHits.owned++;
  const rec = { type, data, children: [], parent } as never;
  check("profileRingOf", 906, [type, data, ownerIn(parent)], () => {
    const r = profileRingOf(rec);
    if (r) shapeHits.profile++;
    return r;
  });
  check("cornersOf", 907, [type, data], () => cornersOf(rec).flatMap((p) => [p.x, p.y]));
  check("extrudable", 908, [type, data], () => extrudable(rec));
  const z = pick([0, 2.5, -4]);
  check("pathPointsOf", 909, [type, data, z, ownerIn(parent)], () => {
    const r = pathPointsOf(rec, z);
    if (r) shapeHits.path++;
    return r === null ? null : [r.points.flat(), r.closed];
  }, flatten);
}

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

// ---- slice 12c: the last free functions (ops 910 to 916, ../rust/src/edit_free.rs) ----------------------------------------
// A record subtree as the module takes it: the records' bytes in pre-order, each one's holder (-1 for the root), and each
// Rec's index. The subtree's own records are all the module reads (a wall's children, a plug-in's, a viewport's).

function flatTree(root: Rec): { recs: Uint8Array[]; parents: number[]; index: Map<Rec, number>; list: Rec[] } {
  const recs: Uint8Array[] = [];
  const parents: number[] = [];
  const index = new Map<Rec, number>();
  const list: Rec[] = [];
  const visit = (r: Rec, holder: number): void => {
    const i = recs.length;
    recs.push(r.data);
    parents.push(holder);
    index.set(r, i);
    list.push(r);
    for (const c of r.children) visit(c, i);
  };
  visit(root, -1);
  return { recs, parents, index, list };
}

/** a tree operation's input: the subtree, the record asked about, then its other arguments */
const treeArgs = (flat: ReturnType<typeof flatTree>, r: Rec, ...rest: unknown[]): unknown[] => [flat.recs, flat.parents, flat.index.get(r), ...rest];

/** a compared outcome with a short label (the inputs are record trees: only the label is shown on a difference) */
function checkFree(name: string, op: number, input: unknown[], ts: () => unknown, shape: (v: unknown) => unknown = (v) => v): void {
  const got = runWasm(op, input);
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  const want = runTs(ts);
  const g = "v" in got ? { v: shape(got.v) } : got;
  const w = "v" in want ? { v: shape(want.v) } : want;
  const d = differ(g, w, name);
  if (d) {
    failures++;
    if (shown.length < 20) shown.push(`${d}  (${name}, ${input.length} args; the record tree's size ${(input[0] as unknown[]).length})`);
  }
}

const freeHits = { radial: 0, wall: 0, slab: 0, held: 0, dim: 0, rec: 0, sections: 0 };
/** a value or undefined when the call throws (the sample walks only count what reads; the compared calls catch in runTs) */
function quiet<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** a closed box's twelve triangles (9 numbers each), from (x0, y0, z0) to (x1, y1, z1) */
function boxTris(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number, j: number, k: number): number[] => [i ? x1 : x0, j ? y1 : y0, k ? z1 : z0];
  const quads = [
    [c(0, 0, 0), c(1, 0, 0), c(1, 1, 0), c(0, 1, 0)],
    [c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)],
    [c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)],
    [c(0, 1, 0), c(1, 1, 0), c(1, 1, 1), c(0, 1, 1)],
    [c(0, 0, 0), c(0, 1, 0), c(0, 1, 1), c(0, 0, 1)],
    [c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)],
  ];
  const out: number[] = [];
  for (const [a, b, cc, d] of quads) out.push(...a, ...b, ...cc, ...a, ...cc, ...d);
  return out;
}

/** keptPart and contourAt on one triangle list: the plane through its middle, turned and offset as the seed says */
function sectionChecks(t: ArrayLike<number>, label: string): void {
  let mx = Infinity, my = Infinity, Mx = -Infinity, My = -Infinity, mz = Infinity, Mz = -Infinity;
  for (let i = 0; i + 2 < t.length; i += 3) {
    mx = Math.min(mx, t[i]); Mx = Math.max(Mx, t[i]);
    my = Math.min(my, t[i + 1]); My = Math.max(My, t[i + 1]);
    mz = Math.min(mz, t[i + 2]); Mz = Math.max(Mz, t[i + 2]);
  }
  if (!Number.isFinite(mx + Mx + my + My)) return;
  const a = { x: (mx + Mx) / 2 + rnd() - 0.5, y: (my + My) / 2 + rnd() - 0.5 };
  const th = rnd() * Math.PI * 2;
  const frame = { a, ux: Math.cos(th), uy: Math.sin(th), side: rnd() < 0.5 ? 1 : -1 };
  check(`keptPart (${label})`, 917, [t, frame], () => keptPart(t, frame));
  const axis = Math.floor(rnd() * 3);
  const at = [(mx + Mx) / 2, (my + My) / 2, (mz + Mz) / 2][axis] + (rnd() - 0.5) * 10;
  check(`contourAt (${label})`, 918, [t, axis, at], () => contourAt(t, axis as 0 | 1 | 2, at));
}

for (let i = 0; i < 500 * ROUNDS; i++) {
  const box = boxTris(-rnd() * 500, -rnd() * 500, -rnd() * 500, rnd() * 500, rnd() * 500, rnd() * 500);
  // a box and a box beside it, or one with a second cut through its middle
  const tris = rnd() < 0.5 ? box : [...box, ...boxTris(100, 100, 100, 300, 300, 300)];
  if (rnd() < 0.3) tris.push(...Array.from({ length: 9 }, () => num()));
  sectionChecks(tris, "made-up boxes");
  const rand = Array.from({ length: 9 * Math.floor(rnd() * 12) }, () => (rnd() < 0.5 ? num() : rnd() * 200 - 100));
  sectionChecks(rand, "made-up triangles");
}


// defaultMappingOf: made-up changes, current types and boxes (none, and ones with NaN and infinities)
const RADIAL_TYPES = ["cylinder", "sphere", "plane", "autoPlane", "uv", undefined] as const;
for (let i = 0; i < 1500 * ROUNDS; i++) {
  const change: Record<string, unknown> = { mapType: pick(RADIAL_TYPES) };
  if (rnd() < 0.3) change.axes = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (rnd() < 0.2) change.origin = [num(), num(), num()];
  if (rnd() < 0.2) change.radius = num();
  if (rnd() < 0.2) change.scale = 2;
  if (rnd() < 0.1) change.mapType = undefined;
  const cur = pick([undefined, "cylinder", "sphere", "plane"]);
  const box = rnd() < 0.15 ? null : { min: [num(), num(), num()], max: [num(), num(), num()] };
  const boxFn = () => box as { min: [number, number, number]; max: [number, number, number] } | null;
  check("defaultMappingOf", 910, [change, cur, box], () => defaultMappingOf(structuredClone(change) as never, cur, boxFn));
}

// made-up records: random bytes with the type set, children that hang on them (the aux flag is the next flag of a record)
function madeRec(type: number, len: number, kids: Rec[] = []): Rec {
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(rnd() * 256);
  d[0x19] = type;
  const r = new Rec(d);
  r.children = kids;
  for (const k of kids) k.parent = r;
  return r;
}
/** a wall: its line set (y0, x0, y1, x1 at WALL_LINE) to made-up points, most of the time */
function madeWall(): Rec {
  const r = madeRec(68, 0x200, []);
  const dv = new DataView(r.data.buffer);
  const v = [num(), num(), num(), num()];
  v.forEach((x, k) => dv.setFloat64(0x9e + 8 * k, rnd() < 0.8 ? x * 100 : x, true));
  const kids: Rec[] = [];
  for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) {
    const line = madeRec(2, 0x100, []);
    new DataView(line.data.buffer).setFloat64(0x68, rnd() * 800, true);
    kids.push(line);
  }
  for (const k of kids) k.data[8] = 1;
  r.children = kids;
  for (const k of kids) k.parent = r;
  return r;
}
const madeOwners = (): Float64Array[] => {
  const out: Float64Array[] = [];
  for (let k = 0; k < Math.floor(rnd() * 3); k++) out.push(Float64Array.from({ length: 9 * Math.floor(rnd() * 4) }, () => (rnd() < 0.5 ? num() : rnd() * 1000)));
  return out;
};
for (let i = 0; i < 400 * ROUNDS; i++) {
  const w = madeWall();
  const owners = madeOwners();
  const flat = flatTree(w);
  checkFree("stretchableWallOf", 911, treeArgs(flat, w, owners), () => stretchableWallOf(w, () => owners));
}
for (let i = 0; i < 300 * ROUNDS; i++) {
  const p = madeRec(86, 0x200 + Math.floor(rnd() * 0x100), []);
  const owners = madeOwners();
  const name = pick(["Slab", "Wall", undefined]);
  const flat = flatTree(p);
  checkFree("stretchableSlabOf", 912, treeArgs(flat, p, name, owners), () => stretchableSlabOf(p, name, () => owners));
}
for (let i = 0; i < 300 * ROUNDS; i++) {
  const v = madeRec(122, 0x200, []);
  const flat = flatTree(v);
  checkFree("sheetHeld", 913, treeArgs(flat, v), () => [...sheetHeld(v)].map(([r, s]) => [flat.index.get(r), s]));
}
for (let i = 0; i < 300 * ROUNDS; i++) {
  const dim = madeRec(63, pick([848, 848, 847, 0x300]), []);
  const flat = flatTree(dim);
  checkFree("linearDimension", 914, treeArgs(flat, dim), () => {
    const out = linearDimension(dim);
    return out && { ...out, text: flat.index.get(out.text) };
  });
}

// cameraRecordThrough: a six-number camera format (the eye and look-to points as numbers) over made-up records, the points
// through made-up matrices (non-finite values and short records included)
const camFmt = {
  parametric: true,
  fields: ["__Point3DCameraX", "__Point3DCameraY", "__Point3DCameraZ", "__Point3DLookToX", "__Point3DLookToY", "__Point3DLookToZ"].map((name, i) => ({ name, type: 3, kind: "number", off: 8 * i })),
} as unknown as FormatDef;
for (let i = 0; i < 400 * ROUNDS; i++) {
  const d = new Uint8Array(pick([0x40, 0x80, 0x180]));
  for (let j = 0; j < d.length; j++) d[j] = Math.floor(rnd() * 256);
  const m = { a: num(), b: num(), c: num(), d: num(), e: num(), f: num() };
  check("cameraRecordThrough", 919, [d, camFmt, m], () => cameraRecordThrough(d.slice(), camFmt, m), (v) => v);
}

// the public samples: each wall, plug-in, viewport and dimension (with its subtree), and each root for sheetHeld; every
// record's recOfData reads. The owners are the 3D triangles objectTriangles gives, as the editor's own calls take them.
for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let doc: Model;
  try {
    doc = new Model(new Uint8Array(readFileSync(file)), file);
  } catch {
    continue;
  }
  const all: Rec[] = [];
  const visit = (r: Rec): void => {
    all.push(r);
    for (const c of r.children) visit(c);
  };
  for (const r of doc.roots) visit(r);
  for (const r of all) {
    checkFree("recOfData", 916, [r.data], () => {
      const q = new Rec(r.data);
      // (Rec keeps the halves signed; the module gives them unsigned)
      return { ownerLo: q.ownerLo >>> 0, ownerHi: q.ownerHi >>> 0, kind: q.kind };
    });
    freeHits.rec++;
    const owners = (): Float64Array[] => objectTriangles(doc, r).map((x) => x.triangles);
    if (r.type === 68) {
      const flat = flatTree(r);
      const ownersNow = quiet(owners) ?? [];
      checkFree("stretchableWall", 911, treeArgs(flat, r, ownersNow), () => stretchableWall(doc, r), (v) => v);
      if (quiet(() => stretchableWall(doc, r))) freeHits.wall++;
    }
    if (r.type === 86) {
      const flat = flatTree(r);
      const ownersNow = quiet(owners) ?? [];
      checkFree("stretchableSlab", 912, treeArgs(flat, r, doc.pluginName(r), ownersNow), () => stretchableSlab(doc, r));
      if (quiet(() => stretchableSlab(doc, r))) freeHits.slab++;
      const box = quiet(() => mappingBox(doc, r)) ?? null;
      check("defaultMappingOf", 910, [{ mapType: "cylinder" }, undefined, box], () => defaultMappingOf({ mapType: "cylinder" }, undefined, () => box));
    }
    if (r.type === 122 || r.children.some((c) => c.type === 122)) {
      const flat = flatTree(r);
      checkFree("sheetHeld", 913, treeArgs(flat, r), () => [...sheetHeld(r)].map(([x, s]) => [flat.index.get(x), s]));
      if ((quiet(() => sheetHeld(r))?.size ?? 0) > 0) freeHits.held++;
    }
    if (r.type === 63) {
      const flat = flatTree(r);
      checkFree("linearDimension", 914, treeArgs(flat, r), () => {
        const out = linearDimension(r);
        return out && { ...out, text: flat.index.get(out.text) };
      });
      checkFree("linearDimension with data", 914, treeArgs(flat, r, true), () => {
        const out = linearDimension(r, true);
        return out && { ...out, text: flat.index.get(out.text) };
      });
      if (quiet(() => linearDimension(r))) freeHits.dim++;
    }
    // keptPart and contourAt on each owner's triangles of the record (its own bounds give the plane)
    for (const { triangles: t } of quiet(() => objectTriangles(doc, r)) ?? []) {
      if (t.length < 9) continue;
      sectionChecks(t, `${file} record ${r.type}`);
      freeHits.sections++;
    }
  }
}

// ---- slice 12d: standExtrude, standSweep, meshRecords, readClipboard and readTexture (ops 920 to 924, ../rust/src/edit_stand.rs)
// The module gives meshRecords' aux bodies unwrapped (edit.ts's newAux stamps a random guid), so the check wraps them the
// way meshRecords does: stamp(body) as the aux callback, then setNext(first, true) and setNext(second, false).

/** a deterministic aux record of type 76 around a body (edit.ts's newAux with the guid left out) */
const stamp = (body: Uint8Array): Uint8Array => {
  const d = new Uint8Array(0x50 + body.length);
  d[0x19] = 76;
  d[0x1f] = 0x40;
  d[0x2f] = 0x02;
  d.set(body, 0x50);
  return d;
};

/** meshRecords' output as the module gives it (mesh, faces, term, bodies), composed as edit.ts composes it */
function composeMesh(v: unknown): unknown {
  const o = v as { mesh: Uint8Array; faces: Uint8Array[]; term: Uint8Array; bodies: Uint8Array[] | null };
  const aux = o.bodies ? o.bodies.map(stamp) : [];
  if (aux.length) {
    setNext(aux[0], true);
    setNext(aux[1], false);
  }
  return { recs: [o.mesh, ...aux, ...o.faces, o.term], parent: [-1, ...aux.map(() => 0), ...o.faces.map(() => 0), 0] };
}

/** a compared outcome whose module side is composed first (the TypeScript side is compared as it is) */
function check12d(name: string, op: number, input: unknown[], ts: () => unknown, compose: (v: unknown) => unknown = (v) => v): void {
  const got = runWasm(op, input);
  if (got === "handed") {
    handed++;
    return;
  }
  compared++;
  const want = runTs(ts);
  const g = "v" in got ? { v: compose(got.v) } : got;
  const d = differ(g, want, name);
  if (d) {
    failures++;
    if (shown.length < 20) shown.push(`${d}  (${name}; the inputs are records and made-up numbers)`);
  }
}

/** the record as edit.ts's standExtrude and standSweep take it: its class and bytes */
const asRec = (r: Rec): Rec => ({ classIndex: r.classIndex, data: r.data }) as unknown as Rec;
const copies = (list: Uint8Array[]): Uint8Array[] => list.map((d) => d.slice());
const polygonCorners = (pts: readonly Pt[], z: number): number[] => pts.flatMap((p) => [p.x, p.y, z]);
const twelveD = { files: 0, extrude: 0, sweep: 0, mesh: 0, clipboard: 0, texture: 0 };

// standExtrude and standSweep: every sample record with a bbox on the extrude's template, with made-up heights, lows and
// arcs (specials included), and made-up records and boxes (cut short, odd lengths).
const EXTRUDE_HEIGHTS = [0, 2.5, -4, 1000, -0];
const ARCS = [0, 90, 180, 270, 360, 450, 45.5, 720, -90, NaN];
for (let i = 0; i < 400 * ROUNDS; i++) {
  const data = bytes(pick([0x40, 0x68, 0x8c, 0x100, 0x180]));
  const box = { x0: num(), y0: num(), x1: num(), y1: num() };
  const made = extrudeShell().recs;
  const height = pick(EXTRUDE_HEIGHTS);
  const low = pick([0, 1.5, -2]);
  check12d("standExtrude", 920, [copies(made), { classIndex: 17, data }, box, height, low], () => {
    const m = copies(made);
    standExtrude(m, { classIndex: 17, data } as unknown as Rec, box, height, low);
    return m;
  });
  const arc = pick(ARCS);
  check12d("standSweep", 921, [copies(made), { classIndex: 17, data }, box, arc], () => {
    const m = copies(made);
    standSweep(m, { classIndex: 17, data } as unknown as Rec, box, arc);
    return m;
  });
}

for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  const all: Rec[] = [];
  const visitAll = (list: Rec[]) => {
    for (const r of list) {
      all.push(r);
      visitAll(r.children);
    }
  };
  visitAll(recs);
  twelveD.files++;
  const shellNow = meshShell();
  const shellIn = { head: shellNow.head, face: shellNow.face, term: shellNow.term };
  for (const r of all) {
    const bb = quiet(() => decodeShape(r)?.bbox ?? null) ?? null;
    const shape = quiet(() => decodeShape(r));
    // standExtrude and standSweep on the record's own box, at a few heights and arcs
    if (bb) {
      const made = extrudeShell().recs;
      for (const height of [0, 3.5]) {
        check12d("standExtrude", 920, [copies(made), { classIndex: r.classIndex, data: r.data }, bb, height, 0], () => {
          const m = copies(made);
          standExtrude(m, asRec(r), bb, height, 0);
          return m;
        });
        twelveD.extrude++;
      }
      const arc = pick(ARCS);
      check12d("standSweep", 921, [copies(made), { classIndex: r.classIndex, data: r.data }, bb, arc], () => {
        const m = copies(made);
        standSweep(m, asRec(r), bb, arc);
        return m;
      });
      twelveD.sweep++;
    }
    // meshRecords: the record's outline as a face, unmapped and mapped (its corners' (u, v) made up), and reversed
    const pts = shape?.points;
    if (pts && pts.length >= 3) {
      const corners = polygonCorners(pts, 0);
      const uvs = corners.filter((_, k) => k % 3 !== 2).map(() => num());
      const rev = polygonCorners([...pts].reverse(), 0);
      const plain = [{ like: r.data, corners }, { like: r.data, corners: rev }];
      check12d("meshRecords", 922, [shellIn, r.classIndex, r.data, plain.map((f) => ({ ...f, uvs: undefined })), null], () => meshRecords(shellNow, r.classIndex, r.data, plain, undefined), composeMesh);
      const mapped = [{ like: r.data, corners, uvs }, { like: r.data, corners: rev, uvs: uvs.slice().reverse() }];
      const texture = pick([0, 1, 7]);
      check12d("meshRecords", 922, [shellIn, r.classIndex, r.data, mapped, { texture }], () => meshRecords(shellNow, r.classIndex, r.data, mapped, { texture, aux: stamp }), composeMesh);
      twelveD.mesh++;
    }
    // readClipboard: the record's subtree as a copy, in this drawing and another, with its names, colours and parents as made
    const flat = flatTree(r);
    const copied = flat.recs.map((d, i) => ({
      data: toBase64(d),
      className: flat.parents[i] === -1 || i % 3 !== 0 ? "Shape" : "",
      parent: flat.parents[i],
      lineType: i % 2 ? "Dashed" : undefined,
      fill: rnd() < 0.3 ? "Solid" : undefined,
      colors: rnd() < 0.3 ? ["#aabbcc", "#001122", "#ffffff", "#000000"] : rnd() < 0.5 ? ["#zz", "x", "#ffffff", "#000000"] : undefined,
      textures: rnd() < 0.2 ? ["tex"] : undefined,
      listedLayers: rnd() < 0.2 ? ["L"] : undefined,
    }));
    for (const drawing of ["d1", "d2"]) {
      const data = { format: "openvwx-objects-1", records: copied, drawing: "d1" };
      check12d("readClipboard", 923, [data, drawing], () => readClipboard(data as never, drawing));
      twelveD.clipboard++;
    }
    // a perturbed copy: one record's parent or class name changed, its data cut short
    if (copied.length > 1) {
      const k = 1 + Math.floor(rnd() * (copied.length - 1));
      const bent = copied.map((c, i) => (i === k ? { ...c, parent: pick([-1, 0, copied.length, k - 1]), className: pick(["", "Shape"]) } : c));
      const data = { format: "openvwx-objects-1", records: bent, drawing: "d1" };
      check12d("readClipboard", 923, [data, "d1"], () => readClipboard(data as never, "d1"));
      const cut = copied.map((c, i) => (i === k ? { ...c, data: c.data.slice(0, 8) } : c));
      const cutData = { format: "openvwx-objects-1", records: cut, drawing: "d1" };
      check12d("readClipboard", 923, [cutData, "d1"], () => readClipboard(cutData as never, "d1"));
    }
    // readTexture: a texture subtree with the record formats of the sample's record-format subtrees, named
    if (r.type === 97) {
      const formats = all
        .filter((x) => x.type === 47)
        .slice(0, 2)
        .map((fr, k) => {
          const f = flatTree(fr);
          return { name: `F${k}`, list: "76 TMFH", records: f.recs.map((d, i) => ({ data: d, parent: f.parents[i] })) };
        });
      const tree = flatTree(r);
      const records = tree.recs.map((d, i) => ({ data: d, parent: tree.parents[i], format: rnd() < 0.4 ? pick(["F0", "F1", "missing", undefined]) : undefined }));
      const texData = { records, formats };
      check12d("readTexture", 924, [texData], () => readTexture(texData as never));
      twelveD.texture++;
    }
  }
}

// made-up texture and clipboard trees: parents in range or not, formats known or not, data cut or bytes replaced
for (let i = 0; i < 300 * ROUNDS; i++) {
  const n = 1 + Math.floor(rnd() * 5);
  const recs = Array.from({ length: n }, (_, k) => {
    const d = new Uint8Array(pick([0x50, 0x60, 0x80]));
    for (let j = 0; j < d.length; j++) d[j] = Math.floor(rnd() * 256);
    if (k === 0 || rnd() < 0.6) {
      d[0x19] = pick([97, 48, 47]);
    }
    new DataView(d.buffer).setBigUint64(0, BigInt(rnd() < 0.9 ? d.length : 7), true);
    return { data: d, parent: k === 0 ? -1 : pick([-1, k - 1, 0, k + 2]), format: pick(["F0", undefined, "x"]) };
  });
  const formats = [{ name: "F0", list: "76 TMFH", records: [{ data: recs[0].data.slice(), parent: -1 }] }];
  const texData = { records: recs, formats };
  check12d("readTexture", 924, [texData], () => readTexture(texData as never));
  const clip = { format: "openvwx-objects-1", records: recs.map((r) => ({ data: toBase64(r.data), className: pick(["", "Shape"]), parent: r.parent })), drawing: "d1" };
  check12d("readClipboard", 923, [clip, "d1"], () => readClipboard(clip as never, "d1"));
}

// profileRingOf, pathPointsOf, convexHull and sweepFaces on every record of the samples (each kind they take), and sweeps of
// each file's profile rings along its paths (the rings and paths of different records, paired in order)
const sampleShapes = { records: 0, rings: 0, paths: 0, hulls: 0, sweeps: 0 };
for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let recs: Rec[];
  try {
    recs = splitRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  } catch {
    continue;
  }
  buildTree(recs);
  const all: Rec[] = [];
  const visitShapes = (list: Rec[]) => {
    for (const r of list) {
      all.push(r);
      visitShapes(r.children);
    }
  };
  visitShapes(recs);
  const rings: number[][] = [];
  const paths: { points: number[][]; closed: boolean }[] = [];
  for (const r of all) {
    sampleShapes.records++;
    // the parent travels with the record: a rectangle in an extrude's profile reads the extrude's box (rectFrameIn)
    const owner = ownerIn(r.parent ? { type: r.parent.type, data: r.parent.data } : null);
    check("profileRingOf", 906, [r.type, r.data, owner], () => profileRingOf(r));
    const z = pick([0, 2.5]);
    check("pathPointsOf", 909, [r.type, r.data, z, owner], () => {
      const p = pathPointsOf(r, z);
      return p === null ? null : [p.points.flat(), p.closed];
    }, flatten);
    const s = quiet(() => decodeShape(r));
    if (s && s.points.length) {
      check("convexHull", 869, [s.points], () => convexHull(s.points));
      sampleShapes.hulls++;
    }
    const ring = quiet(() => profileRingOf(r));
    if (ring) {
      rings.push(ring);
      sampleShapes.rings++;
    }
    const path = quiet(() => pathPointsOf(r, 0));
    if (path && path.points.length >= 2) {
      paths.push(path);
      sampleShapes.paths++;
    }
  }
  for (let k = 0; k < rings.length && paths.length; k++) {
    const path = paths[k % paths.length]!;
    for (const closed of [path.closed, !path.closed]) {
      check("sweepFaces", 872, [rings[k], path.points, closed, 1, k % 2 === 0], () => sweepFaces(rings[k]!, path.points, closed, 1, k % 2 === 0));
      sampleShapes.sweeps++;
    }
  }
}

// linearDimension and cameraRecordThrough on records the package's own writers make in each sample (Session.addDimension
// and addCamera, with the drawing's dimension template and camera format), not only the made-up records
const writerHits = { files: 0, dims: 0, cams: 0, camFormats: 0 };
for (const file of walkDir(sampleDir).filter((_, i) => i % stride === 0)) {
  let session: Session;
  try {
    session = new Session(new Model(new Uint8Array(readFileSync(file)), file));
  } catch {
    continue;
  }
  const layer = session.doc.layers().find((l) => l.kind === "design");
  if (!layer) continue;
  writerHits.files++;
  const tpl = session.dimensionTemplate();
  for (let k = 0; tpl && k < 3; k++) {
    const dir = k === 1 ? [0.6, 0.8] : [1, 0];
    const a = { x: 10 * k, y: 5 };
    const b = { x: 100 + 7 * k, y: 5 + 3 * k };
    const at = { x: 50, y: 20 + k };
    const u = { x: dir[0]!, y: dir[1]! };
    let id: string | null = null;
    try {
      id = session.addDimension(layer.id, a, b, at, u, `${12 + k}.5`, tpl);
    } catch {
      continue;
    }
    const dim = session.doc.rec(id);
    if (!dim) continue;
    const flat = flatTree(dim);
    checkFree("linearDimension", 914, treeArgs(flat, dim), () => {
      const out = linearDimension(dim);
      return out && { ...out, text: flat.index.get(out.text) };
    });
    writerHits.dims++;
  }
  let camId: string | null = null;
  try {
    camId = session.addCamera(layer.id, [10, 10, 5], [40, 12, 3]);
  } catch {
    camId = null;
  }
  const camRec = camId ? session.doc.rec(camId) : null;
  const cam = camRec ? (session as unknown as { cameraParams(r: Rec): { rec: Rec; fmt: FormatDef } | null }).cameraParams(camRec) : null;
  if (cam) {
    writerHits.camFormats++;
    for (const m of [translation(10, -3), { a: 0, b: 1, c: -1, d: 0, e: 5, f: 7 }, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }]) {
      check("cameraRecordThrough", 919, [cam.rec.data, cam.fmt, m], () => cameraRecordThrough(cam.rec.data.slice(), cam.fmt, m), (v) => v);
      writerHits.cams++;
    }
  }
}

console.log(`slice 12d: shapes on ${sampleShapes.records} sample records (rings ${sampleShapes.rings}, paths ${sampleShapes.paths}, hulls ${sampleShapes.hulls}, sweeps ${sampleShapes.sweeps}); writer records: files ${writerHits.files}, dimensions ${writerHits.dims}, camera formats ${writerHits.camFormats}, camera checks ${writerHits.cams}`);
console.log(`slice 12d: sample files ${twelveD.files}, standExtrude and standSweep on ${twelveD.extrude} and ${twelveD.sweep} records, meshRecords on ${twelveD.mesh}, readClipboard on ${twelveD.clipboard} copies, readTexture on ${twelveD.texture} texture trees`);
console.log(`shape probes that decode: profileRingOf ${shapeHits.profile}, pathPointsOf ${shapeHits.path}`);
console.log(`slice 12c (ops 910-918) on the samples: walls ${freeHits.wall}, slabs ${freeHits.slab}, sheets ${freeHits.held}, dimensions ${freeHits.dim}, records ${freeHits.rec}, owners sectioned ${freeHits.sections}`);
console.log(`sample walls: ${sampleWalls}`);
console.log(`edit helpers (ops 840-909): ${compared} compared (${sampleRecords} sample records), ${handed} handed to the TypeScript, ${failures} differ`);
for (const s of shown) console.log(`  ${s}`);
console.log(`growBox3 over ${big.length / 3} points: TypeScript ${tsGrow.toFixed(2)} ms, wasm ${wasmGrow.toFixed(2)} ms (copies in and out)`);
if (failures > 0) process.exit(1);
