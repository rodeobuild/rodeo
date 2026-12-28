// Checks the Alembic (Ogawa) reader under Node. Run from web/:
//   npx tsx packages/alembic/src/alembic.check.ts </dev/null
// A small Ogawa writer builds archives in code: one cube under transforms (rotate then translate, a
// nested scale, inherits off, a matrix op, a mirror), a Points and a FaceSet object that are counted,
// and an animated mesh that is read at its first frame. Each placed cube must have the bounds the
// transforms give and point out of its faces. An HDF5 file, an unfinished file and a file that is not
// Alembic at all are refused with a message. Then every public sample in ABC_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/abc) is read, and the ones we know are asserted.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readAbcInfo } from "./read.ts";
import type { MeshPart } from "@rodeo.build/format";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;

// ---- a small Ogawa writer ----------------------------------------------------------------------

type Node = { d: Uint8Array } | { g: Node[] } | { empty: true };

const u8 = (...n: number[]): Uint8Array => Uint8Array.from(n);
const cat = (...a: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(a.reduce((s, x) => s + x.byteLength, 0));
  let p = 0;
  for (const x of a) { out.set(x, p); p += x.byteLength; }
  return out;
};
const le = (size: number, f: (v: DataView) => void): Uint8Array => {
  const b = new Uint8Array(size);
  f(new DataView(b.buffer));
  return b;
};
const i32 = (n: number): Uint8Array => le(4, (v) => v.setInt32(0, n, true));
const u32 = (n: number): Uint8Array => le(4, (v) => v.setUint32(0, n, true));
const u64 = (n: number): Uint8Array => le(8, (v) => { v.setUint32(0, n % 4294967296, true); v.setUint32(4, Math.floor(n / 4294967296), true); });
const f64s = (xs: number[]): Uint8Array => le(8 * xs.length, (v) => xs.forEach((x, i) => v.setFloat64(8 * i, x, true)));
const f32s = (xs: number[]): Uint8Array => le(4 * xs.length, (v) => xs.forEach((x, i) => v.setFloat32(4 * i, x, true)));
const i32s = (xs: number[]): Uint8Array => le(4 * xs.length, (v) => xs.forEach((x, i) => v.setInt32(4 * i, x, true)));
const KEY = new Uint8Array(16);
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Writes the tree depth first; a data block is its u64 size then bytes, a group its u64 count then child pointers. */
function emit(out: number[], n: Node): [number, number] {
  const put = (b: Uint8Array) => { for (const x of b) out.push(x); };
  if ("empty" in n) return [0, 0];
  if ("d" in n) {
    const pos = out.length;
    put(u64(n.d.byteLength));
    put(n.d);
    return [pos, 0x80000000];
  }
  const ptrs = n.g.map((c) => emit(out, c));
  const pos = out.length;
  put(u64(n.g.length));
  for (const [lo, hi] of ptrs) {
    put(le(8, (v) => { v.setUint32(0, lo, true); v.setUint32(4, hi >>> 0, true); }));
  }
  return [pos, 0];
}

/** An archive with the header's frozen byte and version as given (frozen 0xff and version 1 for a valid file). */
function writeOgawa(root: Node, frozen = 0xff): Uint8Array {
  const out: number[] = new Array(16).fill(0);
  const [pos] = emit(out, root);
  const bytes = Uint8Array.from(out);
  bytes.set(utf8("Ogawa"), 0);
  bytes[5] = frozen;
  bytes[6] = 0x00;
  bytes[7] = 0x01;
  bytes.set(u64(pos), 8);
  return bytes;
}

// The Alembic archive on top: the six root entries, indexed metadata, and the object tree.

interface PropSpec {
  name: string;
  /** 0 compound, 1 scalar, 2 array */
  ptype: 0 | 1 | 2;
  pod?: number;
  extent?: number;
  /** the sample groups: each sample's bytes (a key digest is added to each one) and, for an array, its dims */
  samples?: { data: Uint8Array; dims?: number[] }[];
  /** the compound's children, for ptype 0 */
  children?: PropSpec[];
  /** constant (the first sample only) or changing */
  constant?: boolean;
}

interface ObjSpec {
  name: string;
  schema?: string;
  props?: PropSpec[];
  children?: ObjSpec[];
}

const metaList: string[] = [];
function metaIndex(s: string | undefined): number {
  if (!s) return 0;
  let i = metaList.indexOf(s);
  if (i < 0) { metaList.push(s); i = metaList.length - 1; }
  return i + 1;
}

/** A property header, as ReadPropertyHeaders reads it (size hint 0: one byte per count and name length). */
function propHeader(p: PropSpec): Uint8Array {
  let info = p.ptype;
  const parts: Uint8Array[] = [];
  if (p.ptype !== 0) {
    info |= ((p.pod ?? 0) << 4) | ((p.extent ?? 1) << 12) | 0x400;
    if (p.constant) info |= 0x800;
    parts.push(u8(p.samples?.length ?? 1));
  }
  const name = utf8(p.name);
  return cat(u32(info), ...parts, u8(name.byteLength), name);
}

/** A group of property samples: the key digest then the bytes, and the dims for an array. */
function sampleGroup(p: PropSpec): Node {
  const kids: Node[] = [];
  for (const s of p.samples ?? []) {
    kids.push({ d: cat(KEY, s.data) });
    if (p.ptype === 2) kids.push({ d: u64s(s.dims ?? [s.data.byteLength / ((p.extent ?? 1) * 4)]) });
  }
  return { g: kids };
}
const u64s = (xs: number[]): Uint8Array => cat(...xs.map((x) => u64(x)));

/** A compound property: its children's groups, then the headers of those children. */
function compoundNode(children: PropSpec[]): Node {
  const kids: Node[] = children.map((c) => (c.ptype === 0 ? compoundNode(c.children ?? []) : sampleGroup(c)));
  kids.push({ d: cat(...children.map(propHeader)) });
  return { g: kids };
}

/** The object's properties: a compound of its own (child 0 of the object's group), or the empty group. */
function propsNode(o: ObjSpec): Node {
  if (!o.props || o.props.length === 0) return { empty: true };
  return compoundNode(o.props);
}

/** The object tree: the object's group is its props compound (child 0), its children, then their headers. */
function objectNode(o: ObjSpec): Node {
  const kids = o.children ?? [];
  const headers = kids.map((k) => {
    const name = utf8(k.name);
    // the object's metadata string: key=value pairs separated by semicolons, as the writer serializes them
    return cat(u32(name.byteLength), name, u8(metaIndex(k.schema ? `schema=${k.schema}` : undefined)));
  });
  const kidNodes = kids.map(objectNode);
  return { g: [propsNode(o), ...kidNodes, { d: cat(...headers, new Uint8Array(32)) }] };
}

/** An object whose properties are the given compound, with `.geom` or `.xform` (or any named one) inside it. */
function withProps(name: string, schema: string | undefined, props: PropSpec[], children: ObjSpec[] = []): ObjSpec {
  return { name, schema, props, children };
}

function archive(top: ObjSpec): Uint8Array {
  metaList.length = 0;
  const topNode = objectNode({ name: "ABC", children: [top] });
  const indexed = cat(...metaList.map((s) => cat(u8(utf8(s).byteLength), utf8(s))));
  const root: Node = {
    g: [
      { d: i32(0) },
      { d: i32(10701) },
      topNode,
      { d: utf8("_ai_Application=Rodeo check") },
      { d: cat(u32(1), f64s([1.0]), u32(1), f64s([0.0])) },
      { d: indexed },
    ],
  };
  return writeOgawa(root);
}

// The cube: eight corners and six quads, counter-clockwise seen from outside (the right-handed way).
const CUBE_P = [-0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5];
const CUBE_QUADS: number[][] = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];

/**
 * A cube as an Alembic PolyMesh writes it: the faces reversed, since Alembic's corners run clockwise
 * seen from outside (as the public Maya and Houdini cubes show). read.ts turns them back.
 */
/** The `visible` scalar (int8: 0 hidden, 1 shown, -1 inherited) an object's properties may carry. */
const visibleProp = (v: number): PropSpec => ({ name: "visible", ptype: 1, pod: 2, extent: 1, samples: [{ data: u8(v & 0xff) }] });

function cubeMesh(name: string, schemaMesh = "AbcGeom_PolyMesh_v1", extraP?: number[][], visible?: number): ObjSpec {
  const idx: number[] = [];
  for (const q of CUBE_QUADS) idx.push(...[...q].reverse());
  const counts = CUBE_QUADS.map(() => 4);
  const geom: PropSpec = {
    name: ".geom",
    ptype: 0,
    children: [
      { name: "P", ptype: 2, pod: 10, extent: 3, samples: [{ data: f32s(CUBE_P), dims: [8] }, ...(extraP ?? []).map((p) => ({ data: f32s(p), dims: [8] }))] },
      { name: ".faceIndices", ptype: 2, pod: 6, extent: 1, samples: [{ data: i32s(idx), dims: [idx.length] }], constant: true },
      { name: ".faceCounts", ptype: 2, pod: 6, extent: 1, samples: [{ data: i32s(counts), dims: [counts.length] }], constant: true },
    ],
  };
  return withProps(name, schemaMesh, visible === undefined ? [geom] : [geom, visibleProp(visible)]);
}

// A transform's ops: each op is its code (type << 4) and its channels, and the vals are all of them in order.
const OP = { scale: 0x00, translate: 0x10, rotateZ: 0x60, matrix: 0x30 };
function xform(name: string, ops: { code: number; ch: number[] }[], children: ObjSpec[], inherits = true, visible?: number): ObjSpec {
  const codes = u8(...ops.map((o) => o.code));
  const vals = ops.flatMap((o) => o.ch);
  const xc: PropSpec = {
    name: ".xform",
    ptype: 0,
    children: [
      { name: ".ops", ptype: 1, pod: 1, extent: codes.byteLength, samples: [{ data: codes }] },
      { name: ".vals", ptype: 2, pod: 11, extent: 1, samples: [{ data: f64s(vals), dims: [vals.length] }] },
      { name: ".inherits", ptype: 1, pod: 0, extent: 1, samples: [{ data: u8(inherits ? 1 : 0) }] },
    ],
  };
  return withProps(name, "AbcGeom_Xform_v3", visible === undefined ? [xc] : [xc, visibleProp(visible)], children);
}

// ---- the bounds and the faces ------------------------------------------------------------------

function boundsOf(parts: MeshPart[]): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of facesOf(p)) for (let k = 0; k < f.length; k += 3) for (let c = 0; c < 3; c++) {
    b[c] = Math.min(b[c], f[k + c]);
    b[c + 3] = Math.max(b[c + 3], f[k + c]);
  }
  return b;
}
const triCount = (parts: MeshPart[]): number => parts.reduce((s, p) => s + faceCount(p), 0);

/** The signed volume (divergence theorem): +1 for a unit cube whose faces point out. */
function volumeOf(parts: MeshPart[]): number {
  let v = 0;
  for (const p of parts) for (const t of facesOf(p)) {
    const [ax, ay, az, bx, by, bz, qx, qy, qz] = t;
    v += (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6;
  }
  return v;
}

const boundsOk = (b: number[], want: number[]): boolean => b.every((v, i) => near(v, want[i], 1e-5));

/** Whether `f` throws an Error whose message has `text` (case-insensitive). */
function throwsWith(f: () => unknown, text: RegExp): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return text.test((e as Error).message);
  }
}

// ---- the synthetic archives --------------------------------------------------------------------

// A unit cube, rotated a quarter turn about z and then moved by (1, 2, 3): the rotation is applied first, so
// x' = -y + 1, y' = x + 2, z' = z + 3.
{
  const bytes = archive(xform("cube_xf", [{ code: OP.translate, ch: [1, 2, 3] }, { code: OP.rotateZ, ch: [90] }], [cubeMesh("cube")]));
  const r = readAbcInfo(bytes);
  const b = boundsOf(r.file.parts);
  check(r.file.parts.length === 1, "cube under rotate and translate: one part");
  check(r.file.parts[0]?.name === "cube" && r.file.parts[0]?.group === "cube_xf", "cube part named by its object, grouped by its top-level object");
  check(triCount(r.file.parts) === 12, `cube: 12 triangles (got ${triCount(r.file.parts)})`);
  check(boundsOk(b, [0.5, 1.5, 2.5, 1.5, 2.5, 3.5]), `cube: placed bounds 0.5..1.5, 1.5..2.5, 2.5..3.5 (got ${b.map((v) => v.toFixed(3)).join(",")})`);
  check(near(volumeOf(r.file.parts), 1, 1e-6), `cube: faces point outward, volume +1 (got ${volumeOf(r.file.parts).toFixed(4)})`);
  check(r.info.schemas["AbcGeom_Xform_v3"] === 1 && r.info.schemas["AbcGeom_PolyMesh_v1"] === 1, "cube: the schemas are counted");
}

// A child translate inside a parent scale: the child's ops come first, so p -> (p + 1) * 2.
{
  const child = xform("inner", [{ code: OP.translate, ch: [1, 0, 0] }], [cubeMesh("cube")]);
  const bytes = archive(xform("outer", [{ code: OP.scale, ch: [2, 2, 2] }], [child]));
  const b = boundsOf(readAbcInfo(bytes).file.parts);
  check(boundsOk(b, [1, -1, -1, 3, 1, 1]), `nested transforms: parent scale then child translate (got ${b.map((v) => v.toFixed(3)).join(",")})`);
}

// inherits off: the child ignores its parent's transform.
{
  const child = xform("inner", [{ code: OP.translate, ch: [1, 0, 0] }], [cubeMesh("cube")], false);
  const bytes = archive(xform("outer", [{ code: OP.scale, ch: [2, 2, 2] }], [child]));
  const b = boundsOf(readAbcInfo(bytes).file.parts);
  check(boundsOk(b, [0.5, -0.5, -0.5, 1.5, 0.5, 0.5]), `inherits off: parent's scale left out (got ${b.map((v) => v.toFixed(3)).join(",")})`);
}

// A matrix op: row 3 carries the translation (indexes 12 to 14, as Imath lays it out).
{
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
  const bytes = archive(xform("matrix_xf", [{ code: OP.matrix, ch: m }], [cubeMesh("cube")]));
  const b = boundsOf(readAbcInfo(bytes).file.parts);
  check(boundsOk(b, [4.5, -0.5, -0.5, 5.5, 0.5, 0.5]), `matrix op: translation in row 3 (got ${b.map((v) => v.toFixed(3)).join(",")})`);
}

// A mirror: the faces turn inside out in the placement, and the reader turns them back.
{
  const bytes = archive(xform("mirror_xf", [{ code: OP.scale, ch: [-1, 1, 1] }], [cubeMesh("cube")]));
  const parts = readAbcInfo(bytes).file.parts;
  check(near(volumeOf(parts), 1, 1e-6), `mirror: faces still point outward (volume ${volumeOf(parts).toFixed(4)})`);
}

// Points, FaceSet and material objects are counted under their singular kinds, not read.
{
  const pts: ObjSpec = { name: "points", schema: "AbcGeom_Points_v1" };
  const fs: ObjSpec = { name: "faces", schema: "AbcGeom_FaceSet_v1" };
  const other: ObjSpec = { name: "mat", schema: "AbcMaterial_Materials_v1" };
  const bytes = archive(xform("scene", [], [cubeMesh("cube", "AbcGeom_PolyMesh_v1"), pts, fs, other]));
  const f = readAbcInfo(bytes).file;
  check(f.parts.length === 1, "skipped schemas: the mesh alone is a part");
  check(f.skipped["point"] === 1 && f.skipped["face set"] === 1 && f.skipped["material"] === 1,
    `skipped: point, face set and material counted (got ${JSON.stringify(f.skipped)})`);
}

// An animated mesh: two samples of P; the first is read, and the mesh is named in a warning.
{
  const animated = cubeMesh("cube", "AbcGeom_PolyMesh_v1", [CUBE_P.map((x) => x * 4)]);
  const geom = animated.props?.[0];
  if (geom?.children?.[0]) geom.children[0].constant = false;
  const bytes = archive(xform("anim_xf", [{ code: OP.translate, ch: [0, 0, 0] }], [animated]));
  const f = readAbcInfo(bytes).file;
  const b = boundsOf(f.parts);
  check(boundsOk(b, [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), "animated mesh: its first frame is read");
  check((f.warnings ?? []).some((w) => /animated/.test(w) && /cube/.test(w)), "animated mesh: named in a warning");
}

// A large grid (250,000 quads, 500,000 triangles) read from one Ogawa archive: the time is printed, not asserted.
{
  const n = 500;
  const P: number[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) P.push(x * 0.01, y * 0.01, 0);
  const idx: number[] = [];
  const counts: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    idx.push(a, a + n + 1, a + n + 2, a + 1); // clockwise seen from +z, as Alembic writes it
    counts.push(4);
  }
  const geom: PropSpec = {
    name: ".geom",
    ptype: 0,
    children: [
      { name: "P", ptype: 2, pod: 10, extent: 3, samples: [{ data: f32s(P), dims: [P.length / 3] }], constant: true },
      { name: ".faceIndices", ptype: 2, pod: 6, extent: 1, samples: [{ data: i32s(idx), dims: [idx.length] }], constant: true },
      { name: ".faceCounts", ptype: 2, pod: 6, extent: 1, samples: [{ data: i32s(counts), dims: [counts.length] }], constant: true },
    ],
  };
  const bytes = archive(withProps("big_xf", "AbcGeom_Xform_v3", [], [withProps("grid", "AbcGeom_PolyMesh_v1", [geom])]));
  const t0 = Date.now();
  const f = readAbcInfo(bytes).file;
  const ms = Date.now() - t0;
  check(triCount(f.parts) === 2 * n * n, `big grid: ${2 * n * n} triangles (got ${triCount(f.parts)})`);
  const t = facesOfMaybe(f.parts[0])[0] ?? [];
  // the z of (corner 1 - corner 0) x (corner 2 - corner 0)
  const nz = (t[3] - t[0]) * (t[7] - t[1]) - (t[4] - t[1]) * (t[6] - t[0]);
  check(nz > 0, "big grid: its faces point up (+z) after the reader turns them");
  console.log(`      big grid: ${triCount(f.parts).toLocaleString("en")} triangles read in ${ms} ms`);
}

// Visibility at the first sample: a hidden mesh is left out and counted; -1 inherits a hidden parent's
// hiding; a shown mesh under a hidden parent is shown again.
{
  const hidden = readAbcInfo(archive(xform("scene", [], [cubeMesh("cube", undefined, undefined, 0)]))).file;
  check(hidden.parts.length === 0 && hidden.skipped["hidden mesh"] === 1, "visibility 0: the mesh is left out and counted");
  const inherit = readAbcInfo(archive(xform("scene", [], [cubeMesh("cube", undefined, undefined, -1)], true, 0))).file;
  check(inherit.parts.length === 0 && inherit.skipped["hidden mesh"] === 1, "visibility -1 under a hidden parent: hidden too");
  const shown = readAbcInfo(archive(xform("scene", [], [cubeMesh("cube", undefined, undefined, 1)], true, 0))).file;
  check(shown.parts.length === 1, "visibility 1 under a hidden parent: shown");
}

// A SubD object is subdivided two levels: a cube's 6 faces become 96, its corner drawn in to 55/108 of where it was.
// A crease of sharpness 10 round a face keeps it flat, and another scheme keeps the cage, counted.
{
  const sub = cubeMesh("box", "AbcGeom_SubD_v1");
  const bytes = archive(xform("sd_xf", [], [sub]));
  const f = readAbcInfo(bytes).file;
  const cage = readAbcInfo(archive(xform("sd_xf", [], [cubeMesh("box")]))).file;
  check(triCount(f.parts) === 192 && triCount(cage.parts) === 12, `SubD: 192 triangles (got ${triCount(f.parts)})`);
  const reach = (p: typeof f.parts): number => Math.max(...p.flatMap((x) => Array.from(x.xyz, Math.abs)));
  check(Math.abs(reach(cage.parts) - reach(f.parts)) > 1e-3, `SubD: drawn inside its cage (${reach(f.parts)} of ${reach(cage.parts)})`);
  const loop = cubeMesh("box", "AbcGeom_SubD_v1");
  (loop.props![0] as PropSpec).children!.push({ name: ".scheme", ptype: 1, pod: 12, extent: 1, samples: [{ data: new TextEncoder().encode("loop") }] });
  const kept = readAbcInfo(archive(xform("sd_xf", [], [loop]))).file;
  check(triCount(kept.parts) === 12 && kept.skipped["smooth mesh kept as its cage"] === 1, `SubD: another scheme stays its cage (${triCount(kept.parts)})`);
}

// Refusals: HDF5 (Alembic 1.0 to 1.1), an unfinished file, and a file that is not Alembic.
{
  const hdf = new Uint8Array(64);
  hdf.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  check(throwsWith(() => readAbcInfo(hdf), /HDF5/), "HDF5 file refused, naming the HDF5 layout");
  check(throwsWith(() => readAbcInfo(hdf), /re-export/i) && throwsWith(() => readAbcInfo(hdf), /Ogawa/), "HDF5 refusal tells the user to re-export as Ogawa");
  const unfinished = writeOgawa({ g: [] }, 0x00);
  check(throwsWith(() => readAbcInfo(unfinished), /not closed cleanly/), "unfinished file (header not frozen) refused");
  check(throwsWith(() => readAbcInfo(new Uint8Array(40).fill(7)), /Not an Alembic file/), "non-Alembic bytes refused");
}

// ---- the public samples ------------------------------------------------------------------------

const samples = process.env.ABC_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/abc`;
if (!existsSync(samples)) {
  console.log(`skipped: no samples folder at ${samples}`);
} else {
  const expect: Record<string, { parts?: number; tris?: number; bounds?: number[]; volume?: number }> = {
    // its `visible` is 0 at every sample, so the cube is hidden and left out (counted as a hidden mesh)
    "unity/cube_visibility_enabled.abc": { parts: 0 },
    "unity-visibility/mesh_static_visibilityAnim_15_24fps.abc": { parts: 1, tris: 2, bounds: [-1, 0, -1, 1, 0, 1] },
    "unity-visibility/mesh_xTranslate_visibilityAnim_15_24fps.abc": { parts: 1, tris: 2, bounds: [-1, 0, -1, 1, 0, 1] },
    "unity-visibility/xform_static_visibilityAnim_15_24fps.abc": { parts: 0 },
    "unity/cubes_coloured.abc": { parts: 3, tris: 36, bounds: [7.5, -0.5, -0.5, 8.5, 4.5, 0.5] },
    "unity/cubes_normals.abc": { parts: 3, tris: 36, bounds: [-0.5, -0.5, -0.5, 0.5, 0.5, 10.5] },
    "unity/rgba_grid.abc": { parts: 3, tris: 12 },
    "unity/twoTriangles_facesetOrder_1f_24fps.abc": { parts: 1, tris: 2, bounds: [0, 0, 0, 1, 1, 1] },
    "unity/tri_weirdnormals_1f.abc": { parts: 1, tris: 1 },
    "unity/triangleRigged_asymetricalVertexTransform_24fps_2f.abc": { parts: 1, tris: 1 },
    "unity/staticSubdTest.abc": { parts: 1, tris: 3072 },
    "unity/deformingSubdTest.abc": { parts: 1, tris: 3072 },
    "unity/singleCurve.abc": { parts: 0 },
    "ofx/example-read-sample_ogawa.abc": { parts: 0 },
    "alembic-repo/bad_strings_ogawa.abc": { parts: 0 },
  };
  for (const dir of ["alembic-repo", "unity", "unity-visibility", "ofx", "ofx-big"]) {
    const d = join(samples, dir);
    if (!existsSync(d)) continue;
    for (const name of readdirSync(d).filter((x) => x.endsWith(".abc")).sort()) {
      const key = `${dir}/${name}`;
      const bytes = new Uint8Array(readFileSync(join(d, name)));
      let r;
      try {
        r = readAbcInfo(bytes);
      } catch (e) {
        const msg = (e as Error).message;
        console.log(`sample ${key}: refused: ${msg}`);
        const hdf5 = bytes[0] === 0x89 && bytes[1] === 0x48 && bytes[2] === 0x44 && bytes[3] === 0x46;
        if (hdf5) check(/HDF5/.test(msg) && /re-export/i.test(msg), `sample ${key} is HDF5: refused with the re-export advice`);
        else check(/version 61697|Alembic data runs past|not the six entries|root does not hold/.test(msg), `sample ${key} refused (a fuzzed or bad file)`);
        continue;
      }
      const b = boundsOf(r.file.parts);
      const faces = triCount(r.file.parts);
      const shown = r.file.parts.length ? b.map((v) => v.toFixed(2)).join(" ") : "none";
      console.log(`sample ${key}: lib ${r.info.libraryVersion}, objects ${r.info.objects}, ${JSON.stringify(r.info.schemas)}; parts ${r.file.parts.length}, triangles ${faces}, bounds ${shown}; skipped ${JSON.stringify(r.file.skipped)}`);
      for (const w of r.file.warnings ?? []) console.log(`   warning: ${w}`);
      const e = expect[key];
      if (!e) continue;
      if (e.parts !== undefined) check(r.file.parts.length === e.parts, `sample ${key}: ${e.parts} part(s)`);
      if (e.tris !== undefined) check(faces === e.tris, `sample ${key}: ${e.tris} triangles (got ${faces})`);
      if (e.bounds) check(boundsOk(b, e.bounds), `sample ${key}: bounds as expected`);
      if (e.volume !== undefined) check(near(volumeOf(r.file.parts), e.volume, 1e-4), `sample ${key}: outward faces, volume ${e.volume}`);
    }
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
