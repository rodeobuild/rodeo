// Checks vwx.wasm's model3d textures (rust/src/model3d_textures.rs, ops 720 to 750) against model3d.ts, to the bit.
// Run from web/:
//   npx tsx packages/vwx/src/vwxModel3dTexturesWasm.check.ts </dev/null
// Sections: every textured object of the public samples (VWX_SAMPLES, default ~/Desktop/openvwx-scratch/version-samples/vwx,
// recursively), with every probe on it; made-up TDMD records and polygons (seeded: VWX_ROUNDS scales the counts); corrupted
// copies of the sample records (cut short, bytes flipped). Textures for the samples are made up per file (seeded), the
// class records are the file's own. A difference or a trap fails; an error must have the same message on both sides. A
// hand-off (HandedToTypeScript) is counted, not compared. Ends with the timing of texturedPieces and fitUvs over every
// textured object of the largest public sample: the TypeScript loop against one module call over the list (warm).

import { savedBefore2013 } from "./container.ts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import { readTextureParts, textureDict } from "./texmap.ts";
import {
  boxMappedUvs,
  clampFields,
  clampOf,
  componentTexture,
  extrudeGeometry,
  fitsParent,
  fitUvs,
  lowerCornerOf,
  meshFaceTextures,
  meshUvMap,
  multiExtrudeGeometry,
  noteBox,
  overallPart,
  overallUvs,
  partOfCap,
  partUvs,
  planeUvs,
  polyFrame,
  polyPartUvs,
  resolvePart,
  sweepGeometry,
  tdmdF64s,
  tdmdInt,
  tdmdInts,
  tdmdRec,
  tdmdValues,
  texturedPieces,
  textureOf,
  unit,
  upperCornerOf,
  ownTexture,
  classTextureOf,
} from "./model3d.ts";
import type { Model } from "./model.ts";
import { buildTree, Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));
let failures = 0;
let compared = 0;
let handed = 0;
const shown: string[] = [];
const timing = new Map<string, { module: number; ts: number; calls: number }>();

const perOp = new Map<string, number>();
function fail(what: string): void {
  failures++;
  const op = what.match(/\(op (\d+)\)/)?.[1] ?? "other";
  perOp.set(op, (perOp.get(op) ?? 0) + 1);
  if ((perOp.get(op) ?? 0) <= 2 && shown.length < 200) shown.push(what);
}

type Outcome = { v: unknown } | { err: string };

function attempt(f: () => unknown): Outcome {
  try {
    return { v: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

/** The module's result for `op` against the TypeScript's `ts`, to the bit, or the same error message from both. */
function same(op: number, input: unknown[], ts: () => unknown, label: string): void {
  compared++;
  if (compared % 5000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  const a = performance.now();
  let got: Outcome;
  try {
    got = { v: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    got = { err: (e as Error).message ?? String(e) };
  }
  const b = performance.now();
  const want = attempt(ts);
  const c = performance.now();
  const t = timing.get(`op ${op}`) ?? { module: 0, ts: 0, calls: 0 };
  t.module += b - a;
  t.ts += c - b;
  t.calls++;
  timing.set(`op ${op}`, t);
  if ("err" in want || "err" in got) {
    if (!("err" in want && "err" in got && want.err === got.err)) {
      fail(`${label} (op ${op}): module ${"err" in got ? `threw "${got.err}"` : "returned a value"}, TypeScript ${"err" in want ? `threw "${want.err}"` : "returned a value"}`);
    }
    return;
  }
  const d = differ(got.v, want.v);
  if (d) fail(`${label} (op ${op}): ${d}`);
}

/** Seeded made-up inputs: mulberry32, so a failure's seed reproduces it. */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(xs: readonly T[]): T {
    return xs[this.int(0, xs.length - 1)]!;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  bytes(n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = this.int(0, 255);
    return out;
  }
}

// ---- records as plain values ----------------------------------------------------------------------------------------

type Snap = Record<string, unknown>;

function up(r: Rec): Snap {
  const o: Snap = { type: r.type, data: r.data, hasNext: r.hasNext };
  if (r.parent) o.parent = up(r.parent);
  return o;
}

/** A record as the module reads it: its children in full, its parents shallow. */
function snap(r: Rec, top = true): Snap {
  const o: Snap = { type: r.type, data: r.data, hasNext: r.hasNext, children: r.children.map((c) => snap(c, false)) };
  if (top && r.parent) o.parent = up(r.parent);
  return o;
}

/** A record made from `data`, held by `children` (each re-parented to it), above `parent`. */
function made(data: Uint8Array, children: Rec[] = [], parent: Rec | null = null): Rec {
  const r = new Rec(data);
  r.children = children;
  r.parent = parent;
  for (const c of children) c.parent = r;
  return r;
}

/** A copy of r's data, changed by `edit` (cut short by `cut` bytes), with r's children. */
function withData(r: Rec, edit: (d: Uint8Array) => void, cut = 0): Rec {
  let d = r.data.slice();
  edit(d);
  if (cut > 0 && cut < d.length) d = d.slice(0, d.length - cut);
  const m = new Rec(d);
  m.children = r.children;
  m.parent = r.parent;
  return m;
}

/** A record's data of `size` bytes, its type at 0x19 and class index at 0x20. */
function ownerData(size: number, type: number, rng: Rng): Uint8Array {
  const d = rng.bytes(size);
  d[0x19] = type;
  return d;
}

/** A TDMD record of `kind` holding `entries` (key, type, values), laid out as the textures' records are. */
function tdmdBytes(kind: string, entries: { key: number; type: number; values: number[] }[], tail = 0): Uint8Array {
  const base = 0x60;
  const dirEnd = base + 6 * entries.length;
  const sizes = entries.map((e) => 6 + (e.type === 8 ? 4 : e.type === 6 ? 8 : 1) * e.values.length);
  const total = sizes.reduce((a, b) => a + b, dirEnd) + tail;
  const d = new Uint8Array(total);
  const dv = new DataView(d.buffer);
  const tag = "TDMD";
  for (let i = 0; i < 4; i++) d[0x50 + i] = tag.charCodeAt(i);
  for (let i = 0; i < 4; i++) d[0x56 + i] = kind.charCodeAt(i);
  dv.setUint16(0x5a, entries.length, true);
  let at = dirEnd;
  entries.forEach((e, i) => {
    dv.setUint16(base + 6 * i, e.key, true);
    dv.setUint32(base + 6 * i + 2, at - base, true);
    dv.setUint16(at, e.type, true);
    dv.setUint32(at + 2, e.values.length, true);
    let p = at + 6;
    for (const v of e.values) {
      if (e.type === 8) dv.setInt32(p, v, true), (p += 4);
      else if (e.type === 6) dv.setFloat64(p, v, true), (p += 8);
      else d[p++] = v & 0xff;
    }
    at += sizes[i]!;
  });
  return d;
}

/** A texture record (AUX, "ttwr") holding per-part mappings, textures, places and axes. */
function ttwrRecord(rng: Rng, parts: number): Rec {
  const ints = (n: number) => Array.from({ length: n }, () => rng.int(-1, 9));
  const texture = ints(parts);
  const mapping = Array.from({ length: parts }, () => rng.pick([0, 1, 2, 3, 4, 5, 6]));
  const place: number[] = [];
  for (let i = 0; i < parts; i++) place.push(rng.range(-50, 50), rng.range(-50, 50), rng.pick([0.5, 1, 2, rng.range(0.1, 4)]), rng.pick([0.5, 1, 2]), rng.pick([0, Math.PI / 2, rng.range(-3, 3)]), 0);
  const axes: number[] = [];
  for (let i = 0; i < parts; i++) for (let k = 0; k < 12; k++) axes.push(rng.range(-1, 1));
  const entries = [
    { key: 3, type: 8, values: texture },
    { key: 5, type: 8, values: mapping },
    { key: 6, type: 6, values: place },
    { key: 7, type: 6, values: axes },
    { key: 4, type: 1, values: Array.from({ length: parts }, () => rng.int(0, 127)) },
  ];
  const data = tdmdBytes("ttwr", entries);
  const r = new Rec(new Uint8Array(0x100));
  void r;
  return new Rec(new Uint8Array(withAux(data)));
}

/** An AUX record's bytes: its header (type 76) and the TDMD body, as the records of a file are. */
function withAux(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.max(0x60, body.length));
  out.set(body);
  out[0x19] = 76;
  return out;
}

/** A texture settings record (AUX "ttwr") owned by `owner` (the record it is a child of). */
function ttwrAux(data: Uint8Array): Rec {
  return made(data);
}

// ---- the public samples ---------------------------------------------------------------------------------------------

function walkDir(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkDir(p));
    // a file saved before 2013 is one Rodeo refuses: left out
    else if (/\.(vwx|sta)$/i.test(name) && !savedBefore2013(readFileSync(p))) out.push(p);
  }
  return out;
}

type TexEntry = { key: number; imageSize?: number; imagePixels?: { width: number; height: number } };

/** Textures made up for a file: most have an image, some have none, some are missing from the resources. */
function texturesFor(rng: Rng, n: number): TexEntry[] {
  const out: TexEntry[] = [];
  for (let k = -1; k <= n; k++) {
    const p = rng.next();
    if (p < 0.7) out.push({ key: k, imageSize: rng.pick([0, 40, 128, 256, rng.range(10, 500)]), imagePixels: { width: rng.int(1, 900), height: rng.int(1, 900) } });
    else if (p < 0.85) out.push({ key: k });
  }
  return out;
}

/** The box a context's TypeScript side holds after a call, as the module gives it (null without one). */
function boxOut(ts: unknown): { min: number[]; max: number[] } | null {
  const b = (ts as { boxOf?: { min: number[]; max: number[] } }).boxOf;
  return b ? { min: [...b.min], max: [...b.max] } : null;
}

/** The module's context and the TypeScript's, from one set of plain values. */
function ctxFor(doc: { classes: { index: number; data: Uint8Array }[] }, textures: TexEntry[], look: Rec | undefined, texture: number, box?: { own: boolean; min: number[]; max: number[] }, c?: Rec) {
  const doc_ts = { classRecs: new Map(doc.classes.map((x) => [x.index, { data: x.data }])) } as unknown as Model;
  const texMap = new Map(textures.map((t) => [t.key, { imageSize: t.imageSize, imagePixels: t.imagePixels }]));
  const boxOf = box ? { rec: box.own && c ? c : {}, min: box.min.slice(), max: box.max.slice() } : undefined;
  const ts = { doc: doc_ts, fills: new Map(), textures: texMap, shades: new Map(), layerId: "L", out: [], depth: 0, texture, recessed: false, repeat: 1, look, boxOf };
  const mod = {
    doc: { classes: doc.classes.map((x) => ({ index: x.index, data: x.data })) },
    textures: textures.map((t) => ({ key: t.key, imageSize: t.imageSize, imagePixels: t.imagePixels })),
    look: look ? snap(look) : undefined,
    texture,
    boxOf: box ? { own: box.own, min: box.min.slice(), max: box.max.slice() } : undefined,
  };
  return { ts: ts as unknown as Parameters<typeof texturedPieces>[0], mod };
}

type Ctx = ReturnType<typeof ctxFor>;

/** A sample record's triangles: its extrude, sweep or multiple extrude geometry, a polygon's fan, or a mesh's faces' fans. */
function trisOf(r: Rec): Float64Array | null {
  try {
    if (r.type === 24) return extrudeGeometry(r)?.triangles ?? null;
    if (r.type === 34) return sweepGeometry(r)?.triangles ?? null;
    if (r.type === 38) return multiExtrudeGeometry(r)?.triangles ?? null;
    if (r.type === 25) return fanOfPoly(r);
    if (r.type === 40) return fanOfMesh(r);
  } catch {
    return null;
  }
  return null;
}

function fanOfPoly(r: Rec): Float64Array | null {
  const d = r.data;
  if (d.length < 0xd2) return null;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const n = dv.getUint16(0xd0, true);
  if (n < 3 || 0xd2 + 24 * n > d.length) return null;
  const out: number[] = [];
  const v = (i: number) => [dv.getFloat64(0xd2 + 24 * i, true), dv.getFloat64(0xd2 + 24 * i + 8, true), dv.getFloat64(0xd2 + 24 * i + 16, true)];
  for (let i = 1; i + 1 < n; i++) out.push(...v(0), ...v(i), ...v(i + 1));
  return new Float64Array(out);
}

function fanOfMesh(r: Rec): Float64Array | null {
  const d = r.data;
  if (d.length < 0xd4) return null;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const count = dv.getUint32(0xd0, true);
  const vert = (i: number) => (i >= 1 && i <= count && 0xd4 + 28 * i <= d.length ? [dv.getFloat64(0xd4 + 28 * (i - 1), true), dv.getFloat64(0xd4 + 28 * (i - 1) + 8, true), dv.getFloat64(0xd4 + 28 * (i - 1) + 16, true)] : null);
  const out: number[] = [];
  for (const f of r.children) {
    if (f.type !== 41 || f.data.length < 0xce) continue;
    const fv = new DataView(f.data.buffer, f.data.byteOffset, f.data.byteLength);
    const k = fv.getUint16(0xcc, true);
    const corners: number[][] = [];
    for (let i = 0; i < k; i++) {
      const at = 0xce + 4 * i;
      if (at + 4 > f.data.length) break;
      const p = vert(fv.getUint32(at, true));
      if (p) corners.push(p);
    }
    for (let i = 1; i + 1 < corners.length; i++) out.push(...corners[0]!, ...corners[i]!, ...corners[i + 1]!);
  }
  return out.length ? new Float64Array(out) : null;
}

/** The probes on one textured object, with the triangles and the textures its own file gives. */
function probeObject(r: Rec, doc: Ctx["mod"]["doc"], textures: TexEntry[], rng: Rng, label: string): void {
  const dictTs = textureDict(r);
  const docMod = { classes: doc.classes };
  const classes = (doc.classes as { index: number; data: Uint8Array }[]);
  const plain = { classes };
  const texture = rng.pick([-1, 0, 1, 2, 3]);
  const look = rng.chance(0.3) && r.parent ? r.parent : undefined;
  const box = { own: rng.chance(0.7), min: [rng.range(-10, 10), rng.range(-10, 10), rng.range(-10, 10)], max: [rng.range(-5, 40), rng.range(-5, 40), rng.range(-5, 40)] };
  const C = ctxFor(plain, textures, look, texture, box, r);
  const C2 = ctxFor(plain, textures, undefined, -1, undefined, r);
  const s = snap(r);
  const tris = trisOf(r);
  const d = tdmdRec(r, "ttwr");
  void docMod;

  for (const k of ["ttwr", "eMeT", "dcep"]) same(721, [s, k], () => tdmdRec(r, k), `${label} tdmdRec ${k}`);
  for (const key of [0, 2, 3, 5, 6, 7]) {
    same(720, [s, "ttwr", key], () => tdmdInt(r, "ttwr", key), `${label} tdmdInt ${key}`);
    same(720, [s, "dcep", key], () => tdmdInt(r, "dcep", key), `${label} tdmdInt dcep ${key}`);
  }
  same(745, [s], () => ownTexture(r), `${label} ownTexture`);
  same(746, [plain, s], () => classTextureOf(C.ts.doc, r), `${label} classTextureOf`);
  same(747, [plain, s, texture], () => textureOf(C.ts.doc, r, texture), `${label} textureOf`);
  if (d) {
    for (const key of [3, 5, 6, 7, 99]) {
      same(722, [d, key], () => tdmdValues(d, key), `${label} tdmdValues ${key}`);
      same(723, [d, key], () => tdmdInts(d, key), `${label} tdmdInts ${key}`);
      same(724, [d, key], () => tdmdF64s(d, key), `${label} tdmdF64s ${key}`);
    }
  }
  const meshUv = (() => {
    try {
      return meshUvMap(r);
    } catch {
      return null;
    }
  })();
  same(726, [s], () => meshUvMap(r), `${label} meshUvMap`);
  const dict = dictTs;
  const parts = dict ? readTextureParts(dict.data, r.type) : [];
  same(735, [s], () => overallPart(r), `${label} overallPart`);
  for (const p of [undefined, ...parts]) {
    same(733, [p], () => clampOf(p as never), `${label} clampOf`);
    same(734, [p], () => clampFields(p as never), `${label} clampFields`);
  }
  const lo = trisOf(r) ? lowerCornerOf(tris ?? new Float64Array(0)) : [Infinity, Infinity, Infinity];
  if (tris && tris.length) {
    same(731, [tris], () => lowerCornerOf(tris), `${label} lowerCornerOf`);
    same(732, [tris], () => upperCornerOf(tris), `${label} upperCornerOf`);
    const place = { offsetU: rng.range(-20, 20), offsetV: rng.range(-20, 20), scaleU: rng.pick([1, 2, 0.5]), scaleV: rng.pick([1, 3]), rotation: rng.pick([0, 0.5, Math.PI / 2]) };
    const img = rng.range(10, 300);
    const asp = rng.range(0.2, 3);
    same(730, [tris, [place.offsetU, place.offsetV, place.scaleU, place.scaleV, place.rotation], img, asp], () => boxMappedUvs(tris, place, img, asp), `${label} boxMappedUvs`);
    const zlo = Math.min(...Array.from({ length: Math.floor(tris.length / 3) }, (_, i) => tris[3 * i + 2]!));
    const zhi = Math.max(...Array.from({ length: Math.floor(tris.length / 3) }, (_, i) => tris[3 * i + 2]!));
    for (let t = 0; t < Math.min(tris.length / 9, 200); t++) same(740, [tris, t, zlo, zhi], () => partOfCap(tris, t, zlo, zhi), `${label} partOfCap ${t}`);
    same(729, [s, tris], () => fitUvs(r, tris), `${label} fitUvs`);
    same(727, [C.mod, s, tris], () => planeUvs(C.ts, r, tris), `${label} planeUvs`);
    same(743, [C.mod, s, tris], () => ({ result: polyPartUvs(C.ts, r, tris), box: boxOut(C.ts) }), `${label} polyPartUvs`);
  }
  same(744, [s], () => polyFrame(r), `${label} polyFrame`);
  if (r.parent) {
    same(728, [plain, snap(r.parent), s], () => fitsParent(C2.ts.doc, r.parent!, r), `${label} fitsParent`);
  }
  if (r.parent) {
    same(748, [plain, snap(r.parent), s, textures], () => componentTexture(C2.ts.doc, r.parent!, r, C2.ts.textures as never), `${label} componentTexture`);
  }
  // the parts: each part's uvs, its resolved texture, and the faces' textures
  if (tris && tris.length) {
    const lo2 = lowerCornerOf(tris);
    const hi2 = upperCornerOf(tris);
    const overall = parts.find((p) => p.part === 3);
    for (const p of parts) {
      const tex = p.texture > 0 ? p.texture : texture;
      const outline = rng.chance(0.2);
      same(737, [C.mod, p, tex, tris, lo2, hi2, outline], () => partUvs(C.ts, p as never, tex, tris, lo2, hi2, outline), `${label} partUvs part ${p.part}`);
      same(738, [C.mod, s, p, overall?.texture ?? -1], () => resolvePart(C.ts, r, p as never, overall?.texture ?? -1), `${label} resolvePart ${p.part}`);
    }
  }
  if (meshUv && r.type === 40) {
    const ids = meshUv.faceParts ?? [];
    const overall = parts.find((p) => p.part === 3);
    same(739, [C.mod, s, ids, overall?.texture ?? -1], () => meshFaceTextures(C.ts, r, ids, overall?.texture ?? -1), `${label} meshFaceTextures`);
  }
  // the bodies' pieces, overall uvs and 3D polygons' uvs, with and without uvs of their own
  if (tris && tris.length) {
    const g = { triangles: tris, edges: new Float64Array(0) };
    same(741, [C.mod, s, { triangles: tris, edges: new Float64Array(0) }], () => ({ pieces: texturedPieces(C.ts, r, g as never), box: C.ts.boxOf ? { min: C.ts.boxOf.min, max: C.ts.boxOf.max } : null }), `${label} texturedPieces`);
    const uvs = new Float64Array((tris.length / 3) * 2).map(() => rng.next());
    const gu = { triangles: tris, edges: new Float64Array(0), uvs };
    same(741, [C.mod, s, gu], () => ({ pieces: texturedPieces(C.ts, r, gu as never), box: boxOut(C.ts) }), `${label} texturedPieces uvs`);
    same(742, [C.mod, s, g], () => ({ result: overallUvs(C.ts, r, g as never), box: boxOut(C.ts) }), `${label} overallUvs`);
  }
  void lo;
  void meshUv;
  void unit;
  void boxMappedUvs;
  void clampFields;
  void noteBox;
  void extrudeGeometry;
  void multiExtrudeGeometry;
  void sweepGeometry;
  void polyFrame;
  void resolvePart;
}

// ---- the sample section -------------------------------------------------------------------------------------------

function sampleSection(): void {
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  const files = walkDir(dir);
  const rng = new Rng(1234);
  let objects = 0;
  for (const file of files) {
    const bytes = new Uint8Array(readFileSync(file));
    let recs: Rec[];
    try {
      recs = splitRecords(readContainer(bytes).raw);
    } catch (e) {
      console.log(`not read as a container: ${file.split("/").pop()} (${(e as Error).message})`);
      continue;
    }
    buildTree(recs);
    const classes = recs.filter((r) => r.type === 94).map((r) => ({ index: r.nameIndex, data: r.data }));
    const textures = texturesFor(rng, 40);
    const doc = { classes };
    const label = (what: string) => `${file.split("/").pop()} ${what}`;
    const all = recs.flatMap(function walk(r: Rec): Rec[] {
      return [r, ...r.children.flatMap(walk)];
    });
    for (const r of all) {
      if (!(textureDict(r) || tdmdRec(r, "ttwr"))) continue;
      objects++;
      probeObject(r, doc as never, textures, rng, label(`object ${r.index}`));
      if (r.type === 25 || r.type === 40 || r.type === 24 || r.type === 34 || r.type === 38) {
        // the corrupt copies: the record cut short, then a byte flipped in its texture settings
        for (let k = 0; k < 2; k++) {
          const cut = rng.int(1, Math.max(1, r.data.length - 0x30));
          const m = withData(r, () => {}, cut);
          probeObject(m, doc as never, textures, rng, label(`cut ${r.index} by ${cut}`));
        }
        for (let k = 0; k < 2; k++) {
          const at = rng.int(0, r.data.length - 1);
          const m = withData(r, (d) => (d[at] = rng.int(0, 255)));
          probeObject(m, doc as never, textures, rng, label(`flip ${r.index} at ${at}`));
        }
      }
    }
  }
  console.log(`samples: ${files.length} files, ${objects} textured objects`);
}

// ---- made-up records -----------------------------------------------------------------------------------------------

function madeUpSection(): void {
  const rng = new Rng(77);
  const n = 400 * ROUNDS;
  for (let i = 0; i < n; i++) {
    const parts = rng.int(0, 7);
    const ttwr = ttwrRecord(rng, parts);
    const tex = texturesFor(rng, 6);
    const owner = made(ownerData(0x100, rng.pick([24, 25, 34, 38, 40, 68, 84, 71]), rng), [ttwr]);
    const classes = [{ index: rng.int(0, 3), data: rng.bytes(rng.int(0, 0x120)) }];
    const doc = { classes };
    const s = snap(owner);
    const label = `made-up ${i}`;
    same(720, [s, "ttwr", 3], () => tdmdInt(owner, "ttwr", 3), label);
    same(721, [s, "ttwr"], () => tdmdRec(owner, "ttwr"), label);
    const d = ttwr.data;
    same(722, [d, 6], () => tdmdValues(d, 6), label);
    same(723, [d, 5], () => tdmdInts(d, 5), label);
    same(724, [d, 6], () => tdmdF64s(d, 6), label);
    {
      const v: [number, number, number] = [rng.range(-1, 1), rng.range(-1, 1), rng.pick([0, 1e-12, rng.range(-3, 3)])];
      same(725, [v], () => unit(v), label);
    }
    const C = ctxFor(doc, tex, undefined, rng.pick([-1, 0, 2]), undefined, owner);
    const tris = new Float64Array(rng.int(0, 6) * 9).map(() => rng.range(-5, 5));
    same(730, [tris, [1, 2, 0.5, 2, 0.3], 100, 0.5], () => boxMappedUvs(tris, { offsetU: 1, offsetV: 2, scaleU: 0.5, scaleV: 2, rotation: 0.3 }, 100, 0.5), label);
    same(727, [C.mod, s, tris], () => planeUvs(C.ts, owner, tris), label);
    same(729, [s, tris], () => fitUvs(owner, tris), label);
    same(744, [s], () => polyFrame(owner), label);
    same(740, [tris, 0, -1, 1], () => partOfCap(tris, 0, -1, 1), label);
    const pieceCtx = ctxFor(doc, tex, undefined, -1, { own: true, min: [0, 0, 0], max: [0, 0, 0] }, owner);
    const g = { triangles: tris, edges: new Float64Array(0) };
    same(741, [pieceCtx.mod, s, g], () => ({ pieces: texturedPieces(pieceCtx.ts, owner, g as never), box: boxOut(pieceCtx.ts) }), label);
    same(742, [pieceCtx.mod, s, g], () => ({ result: overallUvs(pieceCtx.ts, owner, g as never), box: boxOut(pieceCtx.ts) }), label);
    same(743, [pieceCtx.mod, s, tris], () => ({ result: polyPartUvs(pieceCtx.ts, owner, tris), box: boxOut(pieceCtx.ts) }), label);
    // component textures of a slab and its body
    const slab = made(ownerData(0x100, 71, rng), [ttwrAux(tdmdBytes("dcep", [{ key: 0, type: 8, values: [rng.int(0, 2)] }]))]);
    const body = made(ownerData(0x100, 114, rng), [ttwrAux(tdmdBytes("dcep", [{ key: 0, type: 8, values: [rng.int(0, 2)] }]))]);
    slab.children.push(made(ownerData(0x100, 71, rng), [ttwr]));
    same(748, [doc, snap(slab), snap(body), tex], () => componentTexture(C.ts.doc, slab, body, C.ts.textures as never), label);
    // a cut of the texture settings record
    const cut = withData(ttwr, () => {}, rng.int(1, Math.max(1, ttwr.data.length - 0x30)));
    const cs = snap(cut);
    same(721, [cs, "ttwr"], () => tdmdRec(cut, "ttwr"), label);
    same(722, [cut.data, 3], () => tdmdValues(cut.data, 3), label);
    same(723, [cut.data, 5], () => tdmdInts(cut.data, 5), label);
    same(724, [cut.data, 6], () => tdmdF64s(cut.data, 6), label);
  }
  console.log(`made-up: ${n} records`);
}

// ---- timing: the textured objects of the largest sample ------------------------------------------------------------

function timingSection(): void {
  const dir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
  const files = walkDir(dir);
  let largest = files[0]!;
  let size = -1;
  for (const f of files) {
    const s = statSync(f).size;
    if (s > size) {
      size = s;
      largest = f;
    }
  }
  const recs = splitRecords(readContainer(new Uint8Array(readFileSync(largest))).raw);
  buildTree(recs);
  const rng = new Rng(9);
  const textures = texturesFor(rng, 40);
  const classes = recs.filter((r) => r.type === 94).map((r) => ({ index: r.nameIndex, data: r.data }));
  const doc = { classes };
  const all = recs.flatMap(function walk(r: Rec): Rec[] {
    return [r, ...r.children.flatMap(walk)];
  });
  const objs = all.filter((r) => textureDict(r) || tdmdRec(r, "ttwr"));
  const items749: { ctx: Ctx["mod"]; c: Snap; g: { triangles: Float64Array; edges: Float64Array } }[] = [];
  const items750: { r: Snap; tris: Float64Array }[] = [];
  const tsItems: { c: Rec; g: { triangles: Float64Array; edges: Float64Array }; tris: Float64Array; ctx: ReturnType<typeof ctxFor> }[] = [];
  for (const r of objs) {
    const tris = trisOf(r);
    if (!tris || !tris.length) continue;
    const C = ctxFor(doc, textures, undefined, -1, undefined, r);
    const g = { triangles: tris, edges: new Float64Array(0) };
    items749.push({ ctx: C.mod, c: snap(r), g });
    items750.push({ r: snap(r), tris });
    tsItems.push({ c: r, g, tris, ctx: C });
  }
  console.log(`timing: ${largest.split("/").pop()}, ${items749.length} textured objects with triangles`);
  if (!items749.length) return;
  // warm both sides, then time
  for (let rep = 0; rep < 2; rep++) {
    const a = performance.now();
    const got = wasm.strict(749, [items749]) as unknown[];
    const b = performance.now();
    const want = tsItems.map((x) => texturedPieces(x.ctx.ts, x.c, x.g as never));
    const c = performance.now();
    const got2 = wasm.strict(750, [items750]) as unknown[];
    const d = performance.now();
    const want2 = tsItems.map((x) => fitUvs(x.c, x.tris));
    const e = performance.now();
    if (rep === 1) {
      const dd = differ(got, want);
      if (dd) fail(`timing list texturedPieces: ${dd}`);
      const d2 = differ(got2, want2);
      if (d2) fail(`timing list fitUvs: ${d2}`);
      console.log(`texturedPieces over ${items749.length} objects: module ${(b - a).toFixed(1)} ms, TypeScript ${(c - b).toFixed(1)} ms`);
      console.log(`fitUvs over ${items750.length} objects: module ${(d - c).toFixed(1)} ms, TypeScript ${(e - d).toFixed(1)} ms`);
    }
  }
}

sampleSection();
madeUpSection();
timingSection();

console.log(`\n${compared.toLocaleString("en")} comparisons, ${handed} handed to the TypeScript, ${failures} failure(s), ${((performance.now() - t0) / 1000).toFixed(1)} s`);
for (const [op, t] of timing) console.log(`  ${op}: ${t.calls} calls, module ${t.module.toFixed(0)} ms, TypeScript ${t.ts.toFixed(0)} ms`);
for (const [op, n] of perOp) console.log(`  failures op ${op}: ${n}`);
for (const s of shown) console.log(`FAIL ${s}`);
if (failures) process.exit(1);
