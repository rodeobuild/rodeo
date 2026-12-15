// Checks alembic.wasm (the Rust in ../rust) against read.ts: the same parts and facts, or the same error, to the bit. Run from web/:
//   npx tsx packages/alembic/src/alembicWasm.check.ts </dev/null
// On the archives alembic.check.ts builds with its Ogawa writer (copied here), on thousands of made-up archives from
// that writer (random transforms, meshes, subdivision cages, points, face sets, several frames, odd property types),
// the same archives cut short and scrambled, on every .abc under ABC_SAMPLES (default ~/Desktop/openvwx-scratch/
// version-samples/abc, recursively; a file read.ts takes over a minute on is skipped), and on a 1,000,000-quad archive,
// timed. ALEMBIC_WASM_ROUNDS scales the made-up archives (default 1). `npx tsx scripts/rust.ts check` makes sure
// alembic.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, type MeshPart, faceCount } from "@rodeo.build/format";
import { readAbc as readAbcTs, readAbcInfo as readAbcInfoTs } from "./read.ts";
import { readAbc, readAbcInfo } from "./index.ts";
import { wasm } from "./wasm.ts";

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


// ---- the check --------------------------------------------------------------------------------------------------

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesOfModule = readFileSync(new URL("../alembic.wasm", import.meta.url));
await wasm.use(bytesOfModule);
check(wasm.inUse(), `alembic.wasm starts (${bytesOfModule.length.toLocaleString("en")} bytes)`);

/** A result or the error message it throws, as an object: a trap is its own kind, so it never matches read.ts. */
function outcome(f: () => unknown): unknown {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
/** Both operations on one file: readAbc (op 0) and readAbcInfo (op 1), TypeScript against alembic.wasm. */
function compare(file: Uint8Array, name: string): void {
  const pairs: [string, unknown, unknown][] = [
    ["readAbc", outcome(() => readAbcTs(file, name)), outcome(() => wasm.strict(0, [file, name]))],
    ["readAbcInfo", outcome(() => readAbcInfoTs(file)), outcome(() => wasm.strict(1, [file]))],
  ];
  for (const [op, ts, rust] of pairs) {
    compared++;
    const d = differ(rust, ts);
    if (d && !firstDiff) firstDiff = `${op}: ${d}\n     in a ${file.byteLength}-byte file named "${name}"`;
  }
}
function report(what: string): void {
  check(!firstDiff, `${what}${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- the archives of alembic.check.ts ----------------------------------------------------------------------

{
  const cube = (name: string, schemaMesh = "AbcGeom_PolyMesh_v1", extraP?: number[][], visible?: number) => cubeMesh(name, schemaMesh, extraP, visible);
  const fixed: Uint8Array[] = [
    archive(xform("cube_xf", [{ code: OP.translate, ch: [1, 2, 3] }, { code: OP.rotateZ, ch: [90] }], [cube("cube")])),
    archive(xform("outer", [{ code: OP.scale, ch: [2, 2, 2] }], [xform("inner", [{ code: OP.translate, ch: [1, 0, 0] }], [cube("cube")])])),
    archive(xform("outer", [{ code: OP.scale, ch: [2, 2, 2] }], [xform("inner", [{ code: OP.translate, ch: [1, 0, 0] }], [cube("cube")], false)])),
    archive(xform("matrix_xf", [{ code: OP.matrix, ch: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] }], [cube("cube")])),
    archive(xform("mirror_xf", [{ code: OP.scale, ch: [-1, 1, 1] }], [cube("cube")])),
    archive(xform("scene", [], [cube("cube"), { name: "points", schema: "AbcGeom_Points_v1" }, { name: "faces", schema: "AbcGeom_FaceSet_v1" }, { name: "mat", schema: "AbcMaterial_Materials_v1" }])),
    archive(xform("scene", [], [cube("cube", undefined, undefined, 0)])),
    archive(xform("scene", [], [cube("cube", undefined, undefined, -1)], true, 0)),
    archive(xform("sd_xf", [], [cube("box", "AbcGeom_SubD_v1")])),
    archive(xform("empty", [], [])),
  ];
  for (const [i, f] of fixed.entries()) compare(f, `fixed ${i}`);
  const hdf = new Uint8Array(64);
  hdf.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  compare(hdf, "hdf5");
  compare(writeOgawa({ g: [] }, 0x00), "unfinished");
  compare(new Uint8Array(40).fill(7), "not alembic");
  compare(new Uint8Array(0), "empty");
  report(`${fixed.length + 4} archives of the check's own (and refusals) read the same`);
}

// ---- made-up archives: random transforms, meshes, subdivision cages, points, face sets, frames, odd types ----

let seed = 1209;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const chance = (p: number): boolean => rand() < p;
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const PODS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const SCHEMAS = [
  "AbcGeom_PolyMesh_v1", "AbcGeom_PolyMesh_v1", "AbcGeom_PolyMesh_v1", "AbcGeom_SubD_v1", "AbcGeom_SubD_v2",
  "AbcGeom_Points_v1", "AbcGeom_Curves_v2", "AbcGeom_NuPatch_v2", "AbcGeom_Camera_v1", "AbcGeom_Light_v1",
  "AbcGeom_FaceSet_v1", "AbcMaterial_Materials_v1", "AbcGeom_PolyMesh_v", "AbcGeom_PolyMesh_v1x", "", "constructor",
  "toString", "__proto__", "valueOf", "hasOwnProperty", "schema=x", "AbcGeom_Xform_v3",
];
const NAMES = ["a", "b", "cube", "x/y", "__proto__", "constructor", "hasOwnProperty", "n", "m", "a"];

/** Values of a POD type: whole numbers for the integer types (small, so indices and counts are plausible), random
 * floats for the float types, and random bytes for the rest. */
function values(pod: number, n: number, lo: number, hi: number): Uint8Array {
  const size = [1, 1, 1, 2, 2, 4, 4, 8, 8, 2, 4, 8, 1, 1, 1, 1][pod] ?? 1;
  const out = new Uint8Array(n * size);
  const v = new DataView(out.buffer);
  for (let i = 0; i < n; i++) {
    const o = i * size;
    const whole = lo + int(hi - lo + 1);
    switch (pod) {
      case 10: v.setFloat32(o, rand() * 4 - 2, true); break;
      case 11: v.setFloat64(o, rand() * 4 - 2, true); break;
      case 9: v.setUint16(o, int(0x7c00 + 1), true); break;
      case 6: v.setInt32(o, whole, true); break;
      case 5: v.setUint32(o, Math.max(0, whole), true); break;
      case 4: v.setInt16(o, whole, true); break;
      case 3: v.setUint16(o, Math.max(0, whole), true); break;
      case 2: v.setInt8(o, whole); break;
      case 8: v.setInt32(o, whole, true); v.setInt32(o + 4, chance(0.1) ? 1 : 0, true); break;
      case 7: v.setUint32(o, Math.max(0, whole), true); v.setUint32(o + 4, 0, true); break;
      default: for (let b = 0; b < size; b++) out[o + b] = int(256);
    }
  }
  return out;
}

/** A property of arrays (or scalars) with its samples, sometimes odd: a POD or extent off the usual, dims that don't fit. */
function randArrayProp(name: string, nVals: number, pod: number, extent: number, lo: number, hi: number, frames: number): PropSpec {
  const samples = Array.from({ length: frames }, () => {
    const data = values(pod, Math.max(0, nVals) * extent, lo, hi);
    const dims = [chance(0.9) ? Math.max(0, nVals) : int(nVals * 2 + 2)];
    return { data, dims };
  });
  return { name, ptype: 2, pod, extent, samples, constant: chance(0.5) };
}

/** A mesh's geometry: its points, face indices and face counts, usually right and sometimes not. */
function randGeom(): PropSpec {
  const nv = 3 + int(9);
  const nf = int(7);
  const counts = Array.from({ length: nf }, () => pick([3, 3, 3, 4, 4, 4, 5, 6, 0, 1, 2, -1]));
  const total = counts.reduce((s, c) => s + Math.max(0, c), 0);
  const idxLen = Math.max(0, total + pick([0, 0, 0, 0, -1, 1, 3, -4]));
  const idx = Array.from({ length: idxLen }, () => (chance(0.92) ? int(nv) : pick([-1, nv, nv + 5, 2, 0])));
  const pPod = chance(0.9) ? 10 : pick(PODS);
  const pExt = chance(0.9) ? 3 : pick([1, 2, 4]);
  const frames = chance(0.25) ? 1 + int(3) : 1;
  return {
    name: ".geom",
    ptype: 0,
    children: [
      randArrayProp("P", nv, pPod, pExt, -2, 2, frames),
      {
        name: ".faceIndices", ptype: 2, pod: chance(0.9) ? 6 : pick(PODS), extent: 1,
        samples: [{ data: i32s(idx), dims: [chance(0.95) ? idx.length : int(idx.length + 3)] }], constant: chance(0.5),
      },
      {
        name: ".faceCounts", ptype: 2, pod: chance(0.9) ? 6 : pick(PODS), extent: 1,
        samples: [{ data: i32s(counts), dims: [counts.length] }], constant: chance(0.5),
      },
    ],
  };
}

/** A transform: ops of most kinds, with channel counts that sometimes don't match their op. */
function randXform(name: string, children: ObjSpec[], visible?: number): ObjSpec {
  const ops = Array.from({ length: int(4) }, () => {
    const code = pick([0x00, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70]);
    const need = [3, 3, 4, 16, 1, 1, 1, 0][code >> 4] ?? 0;
    const n = chance(0.9) ? need : int(17);
    return { code, ch: Array.from({ length: n }, () => (chance(0.8) ? rand() * 4 - 2 : pick([0, -0, 1, 90, 0.5]))) };
  });
  return xform(name, ops, children, chance(0.8), visible);
}

function randObject(depth: number): ObjSpec {
  const name = chance(0.02) ? "" : pick(NAMES);
  const children = depth < 3 && chance(0.45) ? Array.from({ length: 1 + int(3) }, () => randObject(depth + 1)) : [];
  const schema = pick(SCHEMAS);
  const visible = chance(0.3) ? pick([0, 1, -1, 2, -128]) : undefined;
  if (/Xform/.test(schema) || chance(0.15)) return randXform(name, children, visible);
  const props: PropSpec[] = [];
  if (/PolyMesh|SubD|Points|Curves|NuPatch|FaceSet/.test(schema) && chance(0.85)) props.push(randGeom());
  if (visible !== undefined) props.push(visibleProp(visible));
  if (chance(0.1)) props.push(randArrayProp("junk", int(5), pick(PODS), pick([1, 3]), 0, 9, 1));
  return withProps(name, schema, props, children);
}

/** A random archive as a whole, for the given seed of random choices. */
function randomArchive(): Uint8Array {
  metaList.length = 0;
  return archive(randXform("root", Array.from({ length: 1 + int(3) }, () => randObject(0)), chance(0.2) ? 0 : undefined));
}

/** Random bytes changed, or the file cut short, or both: what a broken export or a bad disk looks like. */
function damaged(bytes: Uint8Array): Uint8Array[] {
  const cut = bytes.slice(0, int(bytes.byteLength + 1));
  const scrambled = bytes.slice();
  for (let k = 1 + int(4); k > 0; k--) scrambled[int(scrambled.length)] = int(256);
  const header = bytes.slice();
  header[pick([5, 6, 7, 8, 9, 10, 11, 12])] = int(256);
  return [cut, scrambled, header];
}

const rounds = Number(process.env.ALEMBIC_WASM_ROUNDS ?? 1);
const MADE = 2500 * rounds;
let madeCount = 0;
for (let k = 0; k < MADE; k++) {
  const file = randomArchive();
  for (const f of [file, ...damaged(file)]) {
    compare(f, "made up");
    madeCount++;
  }
}
report(`${madeCount.toLocaleString("en")} made-up archives, whole, cut and scrambled, read the same`);

// ---- the public samples ------------------------------------------------------------------------------------

const samples = process.env.ABC_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/abc`;
function* abcFiles(dir: string): Generator<string> {
  for (const n of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, n.name);
    if (n.isDirectory()) yield* abcFiles(p);
    else if (n.name.endsWith(".abc")) yield p;
  }
}
if (existsSync(samples)) {
  let n = 0;
  for (const path of abcFiles(samples)) {
    const file = new Uint8Array(readFileSync(path));
    const label = path.slice(samples.length + 1);
    const t0 = performance.now();
    const ts = outcome(() => readAbcTs(file, label));
    const tsMs = performance.now() - t0;
    if (tsMs > 60000) {
      console.log(`skipped ${label}: read.ts takes ${(tsMs / 1000).toFixed(0)} s`);
      continue;
    }
    compare(file, label);
    n++;
    void ts;
  }
  report(`${n} samples under ${samples} read the same`);
} else console.log(`no Alembic sample folder at ${samples}; samples not compared`);

// ---- one big archive, timed --------------------------------------------------------------------------------

{
  const n = 1000;
  const P: number[] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) P.push(x * 0.001, y * 0.001, Math.sin(x / 50) * 0.01);
  const idx: number[] = [];
  const counts: number[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x;
    idx.push(a, a + n + 1, a + n + 2, a + 1);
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
  metaList.length = 0;
  const big = archive(withProps("big_xf", "AbcGeom_Xform_v3", [], [withProps("grid", "AbcGeom_PolyMesh_v1", [geom])]));
  let t = performance.now();
  const tsOut = readAbcTs(big, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rustOut = wasm.strict(0, [big, "big"]);
  const rustMs = performance.now() - t;
  let triangles = 0;
  for (const p of (tsOut as { parts: MeshPart[] }).parts) triangles += faceCount(p);
  check(differ(rustOut, tsOut) === "", `a ${n * n} quad mesh (${(big.byteLength / 1e6).toFixed(1)} MB archive, ${triangles.toLocaleString("en")} triangles): read.ts ${tsMs.toFixed(0)} ms, alembic.wasm ${rustMs.toFixed(0)} ms`);
  console.log(`      big archive: read.ts ${tsMs.toFixed(0)} ms, alembic.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing: with no module, the index's functions are read.ts's ------------------------------------------

await wasm.use(null);
{
  const cube = archive(xform("cube_xf", [{ code: OP.translate, ch: [1, 2, 3] }], [cubeMesh("cube")]));
  const routedOk = differ(readAbc(cube, "cube"), readAbcTs(cube, "cube")) === "" && differ(readAbcInfo(cube), readAbcInfoTs(cube)) === "";
  check(routedOk, "with no module, readAbc and readAbcInfo give read.ts's values");
  check(wasm.call(0, [cube, "cube"]) === NO_WASM, "with no module, wasm.call gives NO_WASM");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
