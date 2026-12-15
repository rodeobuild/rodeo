// The 3ds Max scene file (.max): its OLE container, the release that saved it, the class table, the
// scene's nodes and their stored transforms, and the Editable Mesh and Editable Poly geometry of its
// objects. Written by Rodeo from facts only. The fact sources are Tzeentchnet/BlenderMax (GPL-3.0:
// docs/file-structure.md and docs/scene-data.md, which give the chunk framing, the class-table layout,
// the node and mesh chunk ids and the class ids) and nrgsille76/io_scene_max (GPL-2.0, source/import_max.py:
// the class record, the node name chunk and the 0x8B1F stream root, cross-checked against BlenderMax).
// No code of either was copied or translated; the structure here is Rodeo's.
//
// What is read, and what is not. Anything not read is counted in `skipped` or named in `warnings`:
// primitives (Plane, Box and the like), splines, lights, cameras, materials, bitmaps, modifiers other
// than the base object, and transform controllers other than the Position/Rotation/Scale and its
// Position XYZ, Euler XYZ, Bezier/TCB and list forms, which are evaluated at time 0 (maxControllers.ts).
// Hidden node flags are not read (BlenderMax does not read them either). Units are not read from Config:
// inches are assumed (3ds Max's default) and the file is z up.

import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { chunksOf, firstChunk, readChunks, u32, unwrapStream, utf16, type MaxChunk } from "./maxChunks.ts";
import { ControllerReader, identityMat, keyZeroRef, objectOffset } from "./maxControllers.ts";
import { MODIFIER_SUPER, PRIMITIVES, extrudeCurves, liftOf, primitiveMesh, primitiveParameters } from "./maxPrimitives.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { flatFaces } from "@rodeo.build/format";

/** One entry of the class table: the class's id (a 64-bit value), its superclass and its name as the file says it. */
export interface MaxClass {
  /** the 64-bit class id, PartB << 32 | PartA, as BlenderMax writes it */
  id: bigint;
  superId: number;
  /** the index into the DllDirectory's entries, or -1 for a class built into 3ds Max */
  dll: number;
  /** the name the file gives the class, in the language the release was installed in */
  name: string;
}

/** What a 3ds Max file says about the release that saved it. */
export interface MaxRelease {
  /** the version as the file's summary text gives it, e.g. "9.0" or "14.00" */
  version: string;
  /** the year, when the major number is past 10 (3ds Max 2008 is 10.0): major + 1998; null when not */
  year: number | null;
}

// The combined class ids this reader acts on (values from BlenderMax's docs/scene-data.md).
const NODE_CLASS = 1n;
const NODE_SUPER = 1;
/** GEOMOBJECT_CLASS_ID: the superclass of geometric objects, primitives among them. */
const GEOM_SUPER = 0x10;
const EDITABLE_MESH = 0xe44f10b3n;
const EDITABLE_POLY = 0x192f60981bf8338dn;
const POLY_MESH_OBJECT = 0x5d21369an;
const DERIVED_TYPE = 0x2032;
const DERIVED_WORLD_TYPE = 0x2033;
const STANDARD_CLASS = 2n;
const STANDARD_SUPER = 0xc00;
/** The Physical material (3ds Max 2017 on), BlenderMax's PHYS_MTL. */
const PHYSICAL_CLASS = 0xdeadc0013d6b1cecn;
const LEGACY_PARAMBLOCK = 8n;

const MAX_DEPTH = 64;
/** millimetres per unit: inches, 3ds Max's default (the Config stream is not read) */
const frameMm = 25.4;

/** The summary text's release: "3ds max Version: 9.0" (2008-era file) or "3ds Max " then ": 14.00" (2012). */
export function maxRelease(summary: Uint8Array): MaxRelease | null {
  // the version is UTF-16 in 2008 to 2012 files and ASCII in newer ones (2022's "3ds Max Version: 24.00")
  const runs = [...utf16Runs(summary), ...asciiRuns(summary)].sort((a, b) => a.at - b.at);
  for (let j = 0; j < runs.length; j++) {
    if (!/^3ds\s?max/i.test(runs[j].text)) continue;
    for (let k = j; k < Math.min(j + 3, runs.length); k++) {
      const m = /(\d+)\.(\d+)/.exec(runs[k].text);
      if (m) {
        const major = Number(m[1]);
        return { version: `${m[1]}.${m[2]}`, year: major > 10 ? major + 1998 : null };
      }
    }
  }
  return null;
}

/** The ASCII text runs of a stream of at least three characters, in order. */
function asciiRuns(data: Uint8Array): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let text = "";
  let at = 0;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c >= 0x20 && c < 0x7f) {
      if (!text) at = i;
      text += String.fromCharCode(c);
    } else {
      if (text.length >= 3) out.push({ at, text });
      text = "";
    }
  }
  if (text.length >= 3) out.push({ at, text });
  return out;
}

/** The UTF-16 text runs of a stream of at least three characters, in order. */
function utf16Runs(data: Uint8Array): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = [];
  let text = "";
  let at = 0;
  for (let i = 0; i + 1 < data.length; i += 2) {
    const c = data[i] | (data[i + 1] << 8);
    if (c >= 0x20 && c < 0x7f) {
      if (!text) at = i;
      text += String.fromCharCode(c);
    } else {
      if (text.length >= 3) out.push({ at, text });
      text = "";
    }
  }
  if (text.length >= 3) out.push({ at, text });
  return out;
}

/** The class table from ClassDirectory3, ClassDirectory2 or ClassDirectory (the first one present). */
export function readClassTable(chunks: MaxChunk[]): MaxClass[] {
  const out: MaxClass[] = [];
  for (const c of chunksOf(chunks, 0x2040)) {
    const ids = firstChunk(c.children, 0x2060);
    if (!ids || ids.data.length < 16) throw new Error("a class in the scene's class table has no id record");
    const v = new DataView(ids.data.buffer, ids.data.byteOffset, ids.data.byteLength);
    const nameChunk = firstChunk(c.children, 0x2042);
    out.push({
      dll: v.getInt32(0, true),
      id: v.getBigUint64(4, true),
      superId: v.getUint32(12, true),
      name: nameChunk ? utf16(nameChunk.data) : "",
    });
  }
  return out;
}

/** The chunk types a list of chunks holds, counted (the per-stream census the ledger page logs). */
export function chunkCensus(chunks: MaxChunk[], into = new Map<number, number>()): Map<number, number> {
  for (const c of chunks) {
    into.set(c.type, (into.get(c.type) ?? 0) + 1);
    chunkCensus(c.children, into);
  }
  return into;
}

/** The references of a node or object: a positional 0x2034 list of scene indices. */
function positionalRefs(c: MaxChunk): number[] {
  const r = firstChunk(c.children, 0x2034);
  if (!r) return [];
  const out: number[] = [];
  for (let at = 0; at + 4 <= r.data.length; at += 4) out.push(u32(r.data, at));
  return out;
}

/** The keyed references of a node or object: a 0x2035 header, then (key, scene index) pairs. */
function keyedRefs(c: MaxChunk): Map<number, number> {
  const out = new Map<number, number>();
  const r = firstChunk(c.children, 0x2035);
  if (!r) return out;
  for (let at = 4; at + 8 <= r.data.length; at += 8) out.set(u32(r.data, at), u32(r.data, at + 4));
  return out;
}

// --- transforms: a row-major 4 x 4 matrix, column vectors ---------------------------------------------------

type Mat = number[];

const identity = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c];
  return o;
}

// --- geometry -------------------------------------------------------------------------------------------------

/** Triangles of an Editable Mesh (its 0x0914 positions and 0x0912 faces), in object space, each as 9 numbers. */
function editableMesh(container: MaxChunk, skipped: Record<string, number>): number[][] {
  const vertsChunk = firstChunk(container.children, 0x0914);
  const facesChunk = firstChunk(container.children, 0x0912);
  if (!vertsChunk || !facesChunk) return [];
  const vd = vertsChunk.data;
  const vv = new DataView(vd.buffer, vd.byteOffset, vd.byteLength);
  const nv = Math.min(u32(vd, 0), Math.floor((vd.length - 4) / 12));
  const verts = (i: number) => [vv.getFloat32(4 + i * 12, true), vv.getFloat32(8 + i * 12, true), vv.getFloat32(12 + i * 12, true)];
  const fd = facesChunk.data;
  const fv = new DataView(fd.buffer, fd.byteOffset, fd.byteLength);
  const nf = Math.min(u32(fd, 0), Math.floor((fd.length - 4) / 20));
  const out: number[][] = [];
  for (let f = 0; f < nf; f++) {
    const at = 4 + f * 20;
    const a = fv.getUint32(at, true), b = fv.getUint32(at + 4, true), c = fv.getUint32(at + 8, true);
    if (a >= nv || b >= nv || c >= nv) {
      skipped["face with a bad vertex index"] = (skipped["face with a bad vertex index"] ?? 0) + 1;
      continue;
    }
    out.push([...verts(a), ...verts(b), ...verts(c)]);
  }
  return out;
}

/**
 * Polygons of an Editable Poly's 0x011A variable records: a count and that many point indices, then a
 * uint16 flags word. Flag 0x01 adds two uint16s, 0x08 a uint16 material group, 0x10 a uint32 smoothing
 * group, and 0x20 2 * (count - 3) uint32s of extra bits (BlenderMax's docs; the extra bits are skipped).
 */
function polyRecords(data: Uint8Array): { points: number[]; material: number }[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: { points: number[]; material: number }[] = [];
  // a leading uint32 counts the polygons (102 in the Batak House roof); each record follows it
  const polygons = v.getUint32(0, true);
  let at = 4;
  for (let p = 0; p < polygons && at + 4 <= data.length; p++) {
    const n = v.getUint32(at, true);
    at += 4;
    if (n < 3 || at + n * 4 + 2 > data.length) break;
    const points: number[] = [];
    for (let i = 0; i < n; i++) points.push(v.getUint32(at + i * 4, true));
    at += n * 4;
    const flags = v.getUint16(at, true);
    at += 2;
    let material = 0;
    if (flags & 0x01) at += 4;
    if (flags & 0x08) { material = v.getUint16(at, true); at += 2; }
    if (flags & 0x10) at += 4;
    if (flags & 0x20) at += 8 * (n - 3);
    if (at > data.length) break;
    out.push({ points, material });
  }
  return out;
}

/**
 * Triangles of an Editable Poly (or PolyMeshObject): 0x0100 records (index, x, y, z) give the points.
 * Polygons come from the 0x011A variable records (BlenderMax's layout, the one 3ds Max 2022 files use),
 * or from older 0x0118 face containers whose 0x0110 lists their points by index. Each polygon is fanned into triangles.
 */
function editablePoly(container: MaxChunk, skipped: Record<string, number>): number[][] {
  const pts = new Map<number, number[]>();
  const pChunk = firstChunk(container.children, 0x0100);
  if (pChunk) {
    const d = pChunk.data;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const n = Math.min(u32(d, 0), Math.floor((d.length - 4) / 16));
    // each record is a uint32 then x, y, z. The uint32 is the point's index when those differ from record to
    // record; in the 2022 files it is one constant (0x02000301), and the polygons then count points by position.
    const fields = new Set<number>();
    for (let i = 0; i < n; i++) fields.add(v.getUint32(4 + i * 16, true));
    const byField = fields.size === n;
    for (let i = 0; i < n; i++) {
      const at = 4 + i * 16;
      const key = byField ? v.getUint32(at, true) : i;
      pts.set(key, [v.getFloat32(at + 4, true), v.getFloat32(at + 8, true), v.getFloat32(at + 12, true)]);
    }
  }
  const polys: number[][] = [];
  const variable = firstChunk(container.children, 0x011a);
  if (variable) for (const p of polyRecords(variable.data)) polys.push(p.points);
  for (const face of chunksOf(container.children, 0x0118)) {
    const list = firstChunk(face.children, 0x0110);
    if (!list) continue;
    const d = list.data;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const n = Math.min(u32(d, 0), Math.floor((d.length - 4) / 4));
    polys.push(Array.from({ length: n }, (_, i) => v.getUint32(4 + i * 4, true)));
  }
  const out: number[][] = [];
  for (const indices of polys) {
    const corners: number[][] = [];
    let missing = false;
    for (const i of indices) {
      const p = pts.get(i);
      if (!p) { missing = true; break; }
      corners.push(p);
    }
    if (missing || corners.length < 3) {
      skipped["polygon with a missing point"] = (skipped["polygon with a missing point"] ?? 0) + 1;
      continue;
    }
    for (let i = 1; i + 1 < corners.length; i++) out.push([...corners[0], ...corners[i], ...corners[i + 1]]);
  }
  return out;
}

/** Reads a scene's `.max` bytes into a MeshFile: its nodes placed by their stored transforms, its meshes as parts. */
/** A spline's knot record: 52 bytes (knot type, line type, an aux float, the point, its in and out vectors, a trailing word). */
const KNOT_BYTES = 52;
const SPLINE_COUNT = 0x2900;
const SPLINE_KNOTS = 0x290a;
const SPLINE_CLOSED = 0x290d;
/** 3ds Max 3 splits the knot record: 0x2908 (knot type, line type, aux; 12 bytes) and 0x290C (point, in, out; 36 bytes). */
const SPLINE_KNOT_TYPES = 0x2908;
const SPLINE_KNOT_POINTS = 0x290c;
/** Points per curved span when a spline's Bezier segments are flattened. */
const CURVE_STEPS = 12;

/** Whether a scene object holds a saved BezierShape: a 0x290A knot record (or the split 0x2908/0x290C pair) somewhere in it. */
function hasSpline(chunks: readonly MaxChunk[], depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (chunks.some((c) => c.type === SPLINE_KNOTS || c.type === SPLINE_KNOT_POINTS)) return true;
  return chunks.some((c) => c.container && hasSpline(c.children, depth + 1));
}

type Knot = { p: number[]; inV: number[]; outV: number[]; straight: boolean };

/**
 * The splines of a saved BezierShape, in its own coordinates, flattened to points. Each spline is a container holding
 * 0x2900 (its knot count), 0x290A (the knot records) and 0x290D (closed, 0 or 1); a shape with several splines (a
 * Text's letters and holes) has one such container per spline. The in and out vectors are absolute points, and a knot
 * whose line type is 1 starts a straight segment, whose handles are a third of the way along it (BlenderMax's
 * `compact_splines` and `build_curve`, read for the facts).
 */
function readSplines(root: readonly MaxChunk[]): { curves: { points: number[]; closed: boolean }[]; knotCountDisagrees: number } {
  const curves: { points: number[]; closed: boolean }[] = [];
  let knotCountDisagrees = 0;
  const visit = (chunks: readonly MaxChunk[], depth: number, dx = 0, dy = 0): void => {
    if (depth > MAX_DEPTH) return;
    const records = firstChunk(chunks, SPLINE_KNOTS);
    const types = firstChunk(chunks, SPLINE_KNOT_TYPES);
    const pointsChunk = firstChunk(chunks, SPLINE_KNOT_POINTS);
    if (!records && !(types && pointsChunk)) {
      for (const c of chunks) if (c.container) visit(c.children, depth + 1, dx, dy);
      return;
    }
    const knots: Knot[] = [];
    const f32 = (d: Uint8Array, at: number) => new DataView(d.buffer, d.byteOffset, d.byteLength).getFloat32(at, true);
    const triple = (d: Uint8Array, at: number) => [f32(d, at), f32(d, at + 4), f32(d, at + 8)];
    if (records) {
      const d = records.data;
      for (let at = 0; at + KNOT_BYTES <= d.length; at += KNOT_BYTES) {
        knots.push({ p: triple(d, at + 12), inV: triple(d, at + 24), outV: triple(d, at + 36), straight: u32(d, at + 4) === 1 });
      }
    } else {
      const t = types!.data, d = pointsChunk!.data;
      for (let k = 0; (k + 1) * 12 <= t.length && (k + 1) * 36 <= d.length; k++) {
        knots.push({ p: triple(d, k * 36), inV: triple(d, k * 36 + 12), outV: triple(d, k * 36 + 24), straight: u32(t, k * 12 + 4) === 1 });
      }
    }
    if (knots.some((k) => [...k.p, ...k.inV, ...k.outV].some((n) => !Number.isFinite(n)))) return;
    const declared = firstChunk(chunks, SPLINE_COUNT);
    if (declared && declared.data.length >= 4 && u32(declared.data, 0) !== knots.length) knotCountDisagrees++;
    const closedChunk = firstChunk(chunks, SPLINE_CLOSED);
    const closed = closedChunk !== null && closedChunk.data.length >= 4 && u32(closedChunk.data, 0) !== 0;
    const points = flattenKnots(knots, closed);
    for (let i = 0; i < points.length; i += 3) { points[i] += dx; points[i + 1] += dy; }
    curves.push({ points, closed });
  };
  const text = textGlyphs(root);
  if (!text) visit(root, 0);
  else {
    // a Text object: one glyph per character, laid out along its string by their advances, lines down by the tallest glyph
    let x = 0, y = 0;
    for (const ch of text.string) {
      if (ch === "\n" || ch === "\r") { x = 0; y -= text.lineHeight; continue; }
      const g = text.glyphs.get(ch.codePointAt(0)!);
      if (!g) { x += text.space; continue; }
      visit(g.chunks, 1, x, y);
      x += g.advance;
    }
  }
  return { curves, knotCountDisagrees };
}

/**
 * A Text object's glyphs and string. The object keeps its string as a 0x1010 (a uint32 byte count, then the bytes and a
 * NUL; GBK in a Chinese file) and one 0x1030 container per different character: its 0x1000 the character code, its
 * 0x1010 the advance as a float, its 0x1020 the glyph's splines in font units from the glyph's origin. Read from a 2012
 * file (`SALVIA`: five glyphs, the A used twice); the size, kerning and leading parameters are not found, so glyphs sit
 * at their advances and lines go down by 1.25 times the tallest glyph.
 */
function textGlyphs(root: readonly MaxChunk[]): { string: string; glyphs: Map<number, { chunks: readonly MaxChunk[]; advance: number }>; space: number; lineHeight: number } | null {
  const glyphs = new Map<number, { chunks: readonly MaxChunk[]; advance: number }>();
  let tallest = 0;
  for (const c of root) {
    if (c.type !== 0x1030 || !c.container) continue;
    const code = firstChunk(c.children, 0x1000), adv = firstChunk(c.children, 0x1010);
    if (!code || code.data.length !== 4 || !adv || adv.data.length !== 4) continue;
    const advance = new DataView(adv.data.buffer, adv.data.byteOffset, 4).getFloat32(0, true);
    if (!Number.isFinite(advance)) continue;
    glyphs.set(u32(code.data, 0), { chunks: c.children, advance });
    const knots = (function find(ch: readonly MaxChunk[], depth: number): MaxChunk[] {
      return depth > MAX_DEPTH ? [] : ch.flatMap((k) => (k.type === SPLINE_KNOTS ? [k] : k.container ? find(k.children, depth + 1) : []));
    })(c.children, 0);
    for (const k of knots) {
      const v = new DataView(k.data.buffer, k.data.byteOffset, k.data.byteLength);
      for (let at = 0; at + KNOT_BYTES <= k.data.length; at += KNOT_BYTES) tallest = Math.max(tallest, v.getFloat32(at + 16, true));
    }
  }
  const str = root.find((c) => c.type === 0x1010 && !c.container && c.data.length >= 4);
  if (glyphs.size === 0 || !str) return null;
  const n = Math.min(u32(str.data, 0), str.data.length - 4);
  let bytes = str.data.subarray(4, 4 + n);
  while (bytes.length && bytes[bytes.length - 1] === 0) bytes = bytes.subarray(0, bytes.length - 1);
  let string = "";
  if (bytes.every((b) => b < 0x80)) string = latin1(bytes);
  else {
    try { string = new TextDecoder("gbk", { fatal: true }).decode(bytes); } catch { string = latin1(bytes); }
  }
  // a string none of whose characters has a glyph (an encoding not read) is laid out in glyph order instead
  if (![...string].some((ch) => glyphs.has(ch.codePointAt(0)!))) string = [...glyphs.keys()].map((c) => String.fromCodePoint(c)).join("");
  const advances = [...glyphs.values()].map((g) => g.advance);
  return { string, glyphs, space: advances.reduce((a, b) => a + b, 0) / advances.length / 2, lineHeight: (tallest || 1) * 1.25 };
}

/**
 * The Latin-1 string of bytes, built in chunks: `String.fromCharCode(...bytes)` passes every byte as an argument, and the
 * engine refuses a call with more than about a hundred thousand of them (a Text's string is as long as the file says).
 */
function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}

/** A spline's knots as points: each span from a knot to the next is a cubic Bezier through their out and in handles, or a line. */
function flattenKnots(knots: Knot[], closed: boolean): number[] {
  const out: number[] = [];
  const n = knots.length;
  if (n === 0) return out;
  out.push(...knots[0].p);
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const a = knots[i], b = knots[(i + 1) % n];
    const lineSpan = a.straight || (same(a.outV, a.p) && same(b.inV, b.p));
    if (!lineSpan) {
      for (let s = 1; s < CURVE_STEPS; s++) {
        const t = s / CURVE_STEPS, u = 1 - t;
        const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
        for (let c = 0; c < 3; c++) out.push(w0 * a.p[c] + w1 * a.outV[c] + w2 * b.inV[c] + w3 * b.p[c]);
      }
    }
    // a closed spline's last span ends at its first knot, which the closed outline already joins to
    if (!(closed && i === n - 1)) out.push(...b.p);
  }
  return out;
}

const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 1e-6 * Math.max(1, Math.abs(v)));

export function readMax(bytes: Uint8Array, name: string): MeshFile {
  if (!isCompoundFile(bytes)) throw new Error(`${name} isn't a 3ds Max scene: it has no compound-file header`);
  const streams = readCompoundFile(bytes);
  const stream = (n: string): Uint8Array | null => {
    const f = streams.get(n);
    return f ? f() : null;
  };
  const sceneRaw = stream("Scene");
  if (!sceneRaw) throw new Error(`${name} has no Scene stream: it isn't a 3ds Max scene`);
  let classDir: Uint8Array | null = null;
  for (const n of ["ClassDirectory3", "ClassDirectory2", "ClassDirectory"]) {
    classDir = stream(n);
    if (classDir) break;
  }
  if (!classDir) throw new Error(`${name} has no class directory stream, so its objects can't be named`);
  const classes = readClassTable(readChunks(unwrapStream(classDir)));

  const sceneTop = readChunks(unwrapStream(sceneRaw));
  const sceneRoot = sceneTop.find((c) => c.container);
  if (!sceneRoot) throw new Error(`${name}'s Scene stream holds no scene`);
  const kids = sceneRoot.children;

  // a class named "constructor" or "__proto__" is a key of its own, not a name the object already has
  const skipped = Object.create(null) as Record<string, number>;
  const warnings: string[] = [];
  const classOf = (i: number): MaxClass | null => {
    const k = kids[i];
    return k && k.type < classes.length ? classes[k.type] : null;
  };
  const className = (i: number): string => {
    const c = classOf(i);
    if (!c) return "unknown class";
    return c.name || `class 0x${c.id.toString(16)}`;
  };

    /** A spline behind any derived wrappers: its knot chunks' owner, and the modifiers stacked on it (top first). */
  const splineAt = (index: number, depth = 0): { owner: readonly MaxChunk[]; modifiers: number[] } | null => {
    if (depth > MAX_DEPTH) return null;
    const obj = kids[index];
    if (!obj) return null;
    if (obj.type === DERIVED_TYPE || obj.type === DERIVED_WORLD_TYPE) {
      const refs = positionalRefs(obj);
      if (refs.length === 0) return null;
      const inner = splineAt(refs[refs.length - 1], depth + 1);
      return inner ? { owner: inner.owner, modifiers: [...refs.slice(0, -1), ...inner.modifiers] } : null;
    }
    const cls = classOf(index);
    if (!cls || cls.id === EDITABLE_MESH || cls.id === EDITABLE_POLY || cls.id === POLY_MESH_OBJECT) return null;
    return hasSpline(obj.children) ? { owner: obj.children, modifiers: [] } : null;
  };

/** The mesh of a scene object, in object space; a derived wrapper's base object is the last reference. */
  const primitivesBuilt = new Map<string, number>();
  const meshOf = (index: number, depth = 0): number[][] | null => {
    if (depth > MAX_DEPTH) throw new Error(`${name}'s objects are nested too deeply`);
    const obj = kids[index];
    if (!obj) return null;
    // An object-space or world-space derived wrapper has a fixed chunk type (0x2032, 0x2033), not a class index:
    // its positional references are the modifiers from the top of the stack down, then the base object.
    if (obj.type === DERIVED_TYPE || obj.type === DERIVED_WORLD_TYPE) {
      const refs = positionalRefs(obj);
      if (refs.length === 0) return null;
      for (const m of refs.slice(0, -1)) skipped[`modifier ${className(m)}`] = (skipped[`modifier ${className(m)}`] ?? 0) + 1;
      return meshOf(refs[refs.length - 1], depth + 1);
    }
    const cls = classOf(index);
    if (!cls) {
      // a chunk type past the class table: the file names a class this reader does not have, so it is counted
      const key = `unmapped class 0x${obj.type.toString(16)}`;
      skipped[key] = (skipped[key] ?? 0) + 1;
      return null;
    }
    if (cls.superId === GEOM_SUPER && PRIMITIVES.has(cls.id)) {
      // a standard primitive keeps only its parameters: its mesh is built from them (maxPrimitives.ts)
      const refs = positionalRefs(obj);
      const tris = primitiveMesh(cls.id, primitiveParameters(refs.length ? kids[refs[0]] : null));
      if (tris) {
        primitivesBuilt.set(PRIMITIVES.get(cls.id)!, (primitivesBuilt.get(PRIMITIVES.get(cls.id)!) ?? 0) + 1);
        return tris;
      }
    }
    if (cls.id !== EDITABLE_MESH && cls.id !== EDITABLE_POLY && cls.id !== POLY_MESH_OBJECT) {
      skipped[className(index)] = (skipped[className(index)] ?? 0) + 1;
      return null;
    }
    const container = firstChunk(obj.children, 0x08fe);
    if (!container) {
      skipped[`${className(index)} without a mesh`] = (skipped[`${className(index)} without a mesh`] ?? 0) + 1;
      return null;
    }
    return cls.id === EDITABLE_MESH ? editableMesh(container, skipped) : editablePoly(container, skipped);
  };

  // The nodes: each node's parent (0x0960, a scene index), its name (0x0962), its object (slot 1 of its keyed
  // references), its material (slot 3), its placement (its key-0 controller at time 0, parent not included) and its
  // object offset (the pivot, 0x096A to 0x096C), which BlenderMax applies to the object's geometry.
  type Node = { index: number; name: string; parent: number | null; local: Mat; pivot: Mat; object: number | null; material: number | null };
  const nodes = new Map<number, Node>();
  let badControllers = 0;
  const reader = new ControllerReader({
    chunkAt: (i) => kids[i] ?? null,
    classIdAt: (i) => classOf(i)?.id ?? null,
    nameAt: (i) => className(i),
    refsOf: positionalRefs,
  });
  kids.forEach((node, index) => {
    const cls = classOf(index);
    if (!cls || cls.id !== NODE_CLASS || cls.superId !== NODE_SUPER) return;
    const p = firstChunk(node.children, 0x0960);
    const parentIndex = p ? u32(p.data, 0) : 0xffffffff;
    const nm = firstChunk(node.children, 0x0962);
    const refs = keyedRefs(node);
    let local: Mat;
    try {
      local = reader.controllerMatrix(keyZeroRef(node));
    } catch (e) {
      // a controller whose key records don't fit their layout: place the node at its parent, say so, and read on
      local = identityMat();
      badControllers++;
      if (badControllers === 1) warnings.push(`a node's controller could not be read (${(e as Error).message}): it is placed at its parent's origin`);
    }
    nodes.set(index, {
      index,
      name: nm ? utf16(nm.data) : "",
      parent: parentIndex < kids.length && parentIndex !== index ? parentIndex : null,
      local,
      pivot: objectOffset(node),
      object: refs.get(1) ?? null,
      material: refs.get(3) ?? null,
    });
  });
  if (badControllers > 1) warnings.push(`${badControllers} nodes' controllers could not be read and were placed at their parents' origins`);
  for (const [name, count] of reader.unevaluated) skipped[`controller ${name}`] = count;
  if (reader.unevaluated.size > 0) warnings.push(`${[...reader.unevaluated.values()].reduce((a, b) => a + b, 0)} controller(s) not evaluated (${[...reader.unevaluated.keys()].join(", ")}): those parts of the placement are left as identity`);
  if (reader.keyed > 0) warnings.push(`${reader.keyed} keyed controller value(s) taken at their earliest key (time 0 is not the key's time; no animation is read)`);
  warnings.push("node hidden flags are not read: every node is shown");
  warnings.push("units are not read from Config: inches assumed (3ds Max's default); z up");

  // A node's world matrix is its parent's times its own, with a guard against cycles.
  const worldOf = (i: number, seen = new Set<number>()): Mat => {
    const n = nodes.get(i);
    if (!n) return identity();
    if (seen.has(i)) throw new Error(`${name}'s nodes have a parent cycle`);
    seen.add(i);
    return n.parent === null ? n.local : mul(worldOf(n.parent, seen), n.local);
  };

  /**
   * A Standard material's diffuse colour, as BlenderMax reads it: the material's second positional reference holds its
   * colours, whose first reference is the parameter block; property 0x01 is the diffuse, its three floats the last 12 bytes.
   * "legacy" when the material uses the pre-ParamBlock2 layout, which is not read.
   */
  const blockColour = (block: MaxChunk | undefined, property: number, fromEnd: number): { r: number; g: number; b: number } | null => {
    if (!block) return null;
    for (const c of block.children) {
      if (c.container || c.data.length < fromEnd + 2) continue;
      const v = new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength);
      if (v.getUint16(0, true) !== property) continue;
      const at = c.data.length - fromEnd;
      const rgb = [v.getFloat32(at, true), v.getFloat32(at + 4, true), v.getFloat32(at + 8, true)];
      if (rgb.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) return null;
      return { r: rgb[0], g: rgb[1], b: rgb[2] };
    }
    return null;
  };
  const standardDiffuse = (index: number): { r: number; g: number; b: number } | "legacy" | null => {
    const obj = kids[index];
    const cls = classOf(index);
    // a Physical material: its first positional reference is the parameter block, property 0x02 its base colour,
    // the three floats before a trailing alpha (BlenderMax's get_physical_material and get_rgb)
    if (obj && cls && cls.id === PHYSICAL_CLASS && cls.superId === STANDARD_SUPER) {
      const refs = positionalRefs(obj);
      return refs.length ? blockColour(kids[refs[0]], 0x02, 16) : null;
    }
    if (!obj || !cls || cls.id !== STANDARD_CLASS || cls.superId !== STANDARD_SUPER) return null;
    const refs = positionalRefs(obj);
    if (refs.length < 3) return null;
    const first = classOf(refs[0]);
    if (first && first.id === LEGACY_PARAMBLOCK) return "legacy";
    const colours = kids[refs[2]];
    if (!colours) return null;
    const colourRefs = positionalRefs(colours);
    return blockColour(colourRefs.length ? kids[colourRefs[0]] : undefined, 0x01, 12);
  };

  const parts: MeshFile["parts"] = [];
  const shapes: NonNullable<MeshFile["shapes"]> = [];
  let splines = 0, knotDisagree = 0, colours = 0, legacyColours = 0, outlinedBevels = 0;
  const lifted = new Map<string, number>();
  for (const n of nodes.values()) {
    if (n.object === null) continue;
    // a spline (a Line) is read as a 2D polyline through its knots, in plan, placed by its node's world matrix
    const spline = splineAt(n.object);
    if (spline) {
      const sp = readSplines(spline.owner);
      knotDisagree += sp.knotCountDisagrees;
      const w = worldOf(n.index);
      // the Extrude or Bevel nearest the shape in its stack (the stack lists the top first) makes it a solid
      let lift: ReturnType<typeof liftOf> = null, lifter = -1;
      for (let k = spline.modifiers.length - 1; k >= 0 && !lift; k--) {
        const m = spline.modifiers[k], cls = classOf(m);
        if (!cls || cls.superId !== MODIFIER_SUPER) continue;
        const refs = kids[m] ? positionalRefs(kids[m]) : [];
        lift = liftOf(cls.id, primitiveParameters(refs.length ? kids[refs[0]] : null));
        if (lift) lifter = m;
      }
      for (const m of spline.modifiers) if (m !== lifter) skipped[`modifier ${className(m)}`] = (skipped[`modifier ${className(m)}`] ?? 0) + 1;
      if (lift) {
        const tris = extrudeCurves(sp.curves.filter((c) => c.points.length >= 6), lift.height, lift.capStart, lift.capEnd);
        if (tris.length > 0) {
          const faces = tris.map((t) => {
            const o: number[] = [];
            for (let c = 0; c < 3; c++) {
              const x = t[c * 3], y = t[c * 3 + 1], z = t[c * 3 + 2];
              o.push(w[0] * x + w[1] * y + w[2] * z + w[3], w[4] * x + w[5] * y + w[6] * z + w[7], w[8] * x + w[9] * y + w[10] * z + w[11]);
            }
            return o;
          });
          const diffuse = n.material !== null ? standardDiffuse(n.material) : null;
          parts.push({ name: n.name || `Node ${n.index}`, ...flatFaces(faces), ...(diffuse && diffuse !== "legacy" ? { color: diffuse } : {}) });
          lifted.set(className(lifter), (lifted.get(className(lifter)) ?? 0) + 1);
          if (lift.outlined) outlinedBevels++;
          continue;
        }
      }
      for (const curve of sp.curves) {
        if (curve.points.length < 6) continue;
        const pts: { x: number; y: number }[] = [];
        for (let k = 0; k < curve.points.length; k += 3) {
          const x = curve.points[k], y = curve.points[k + 1], z = curve.points[k + 2];
          pts.push({
            x: (w[0] * x + w[1] * y + w[2] * z + w[3]) * frameMm,
            y: (w[4] * x + w[5] * y + w[6] * z + w[7]) * frameMm,
          });
        }
        shapes.push({ shape: { kind: "polyline", points: pts, closed: curve.closed }, source: n.name || `Node ${n.index}` });
        splines++;
      }
      continue;
    }
    const tris = meshOf(n.object);
    if (!tris || tris.length === 0) continue;
    // BlenderMax: the object's vertices go through its object offset, then the node's world matrix
    const w = mul(worldOf(n.index), n.pivot);
    const faces = tris.map((tri) => {
      const out: number[] = [];
      for (let c = 0; c < 3; c++) {
        const x = tri[c * 3], y = tri[c * 3 + 1], z = tri[c * 3 + 2];
        out.push(w[0] * x + w[1] * y + w[2] * z + w[3], w[4] * x + w[5] * y + w[6] * z + w[7], w[8] * x + w[9] * y + w[10] * z + w[11]);
      }
      return out;
    });
    const diffuse = n.material !== null ? standardDiffuse(n.material) : null;
    if (diffuse === "legacy") legacyColours++;
    else if (diffuse) colours++;
    parts.push({ name: n.name || `Node ${n.index}`, ...flatFaces(faces), ...(diffuse && diffuse !== "legacy" ? { color: diffuse } : {}) });
  }

  if (colours > 0) warnings.push(`${colours} part(s) take their node's Standard diffuse or Physical base colour (a Multi/Sub-Object material's sub-materials are not read)`);
  if (legacyColours > 0) warnings.push(`${legacyColours} part(s) with a Standard material in the pre-ParamBlock2 layout: their colour is not read`);
  if (lifted.size > 0) warnings.push(`${[...lifted].map(([k, n]) => `${n} shape(s) under ${k}`).join(", ")} built as solids from their height${outlinedBevels ? `; ${outlinedBevels} bevel outline(s) not applied, so those sides are straight` : ""}`);
  if (splines > 0) warnings.push(`${splines} spline(s) read as 2D polylines, their curves flattened to ${CURVE_STEPS} steps a span`);
  if (primitivesBuilt.size > 0) warnings.push(`${[...primitivesBuilt].map(([k, n]) => `${n} ${k}`).join(", ")} built from their parameters (sliced, hemisphere and smoothing settings are not applied)`);
  if (knotDisagree > 0) warnings.push(`${knotDisagree} spline(s) whose declared knot count disagrees with their knot records`);
  return { parts, ...(shapes.length ? { shapes } : {}), skipped, frame: { mm: frameMm, yUp: false }, warnings };
}

/** What a scan of a `.max` file finds about its structure, for the ledger's census (not for drawing). */
export interface MaxScan {
  release: MaxRelease | null;
  /** the stream names, in the file's directory order */
  streams: string[];
  /** the class table's length */
  classes: number;
  /** the scene's nodes (class 1, superclass 1) */
  nodes: number;
  /** how many chunk-framed streams were walked, and how many were not chunk-framed (FileAssetMetaData and the like) */
  chunkedStreams: number;
  unchunkedStreams: string[];
  /** the chunk types seen across the walked streams, with how many of each */
  census: Map<number, number>;
}

/** The streams that hold chunk-framed scene data (the rest are summary or record tables). */
const CHUNK_STREAMS = ["Scene", "ClassDirectory3", "ClassDirectory2", "ClassDirectory", "DllDirectory", "Config", "ClassData", "VideoPostQueue"];

/** Walks a `.max` file's streams and counts what is in them, without reading its geometry. */
export function scanMax(bytes: Uint8Array): MaxScan {
  if (!isCompoundFile(bytes)) throw new Error("not a compound file, so not a 3ds Max scene");
  const streams = readCompoundFile(bytes);
  const names = [...streams.keys()];
  const summary = streams.get("\x05DocumentSummaryInformation")?.();
  const release = summary ? maxRelease(summary) : null;
  const census = new Map<number, number>();
  const unchunked: string[] = [];
  let chunked = 0;
  let classes = 0;
  let nodes = 0;
  for (const name of names) {
    if (!CHUNK_STREAMS.includes(name)) continue;
    let chunks: MaxChunk[];
    try {
      chunks = readChunks(unwrapStream(streams.get(name)!()));
    } catch {
      unchunked.push(name);
      continue;
    }
    chunked++;
    chunkCensus(chunks, census);
    if (name.startsWith("ClassDirectory")) {
      classes = readClassTable(chunks).length;
    }
    if (name === "Scene") {
      const table = readClassTable(readChunks(unwrapStream(streams.get("ClassDirectory3")?.() ?? streams.get("ClassDirectory2")?.() ?? streams.get("ClassDirectory")!())));
      const root = chunks.find((c) => c.container);
      nodes = (root?.children ?? []).filter((k) => k.type < table.length && table[k.type].id === NODE_CLASS && table[k.type].superId === NODE_SUPER).length;
    }
  }
  return { release, streams: names, classes, nodes, chunkedStreams: chunked, unchunkedStreams: unchunked, census };
}
