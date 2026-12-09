// Checks ply.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/ply/src/plyWasm.check.ts </dev/null
// On PLY files made up here (ASCII with CRLF and LF, binary little and big endian, every scalar type, lists, colours
// as bytes and as floats, alpha, texture coordinates under each name, comment TextureFile with a PNG or a TGA beside
// the file, edges, extra elements, a point cloud, bad indices and counts), then the same files cut short and changed,
// on PLY_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/ply, walked recursively, each with the other files
// of its folder beside it) and on a big binary and a big ASCII mesh and a point cloud, timed. Set PLY_WASM_ROUNDS for
// more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure ply.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parsePly as parsePlyTs } from "./read.ts";
import { parsePly, plyFromWasm } from "./index.ts";
import type { MeshModel } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../ply.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `ply.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and ply.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, files?: Map<string, Uint8Array>): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parsePlyTs(file, name, files)), rust: run(() => plyFromWasm(wasm.strict(0, [file, name, files] as const) as MeshModel)) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array, name: string, files?: Map<string, Uint8Array>): void {
  const { ts, rust } = both(file, name, files);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff && process.env.PLY_DUMP) writeFileSync(process.env.PLY_DUMP, file);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${file.length} bytes, head ${JSON.stringify(new TextDecoder("latin1").decode(file.subarray(0, 160)))}\n     read.ts: ${JSON.stringify(ts, (_, v) => (typeof v === "object" && v && !Array.isArray(v) && !(v instanceof Uint8Array) ? v : v)).slice(0, 300)}\n     ply.wasm: ${JSON.stringify(rust).slice(0, 300)}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// a 2 by 2 TGA (24-bit, uncompressed, bottom-left origin) and a PNG-looking bytes that is not a picture
const TGA = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0]);
const NOT_A_PICTURE = enc("definitely not a picture");

/** the bytes of one scalar of a PLY type, in the byte order given */
const SIZE: Record<string, number> = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
function putScalar(dv: DataView, at: number, type: string, v: number, little: boolean): void {
  switch (type) {
    case "char":
    case "int8":
      return dv.setInt8(at, v);
    case "uchar":
    case "uint8":
      return dv.setUint8(at, v);
    case "short":
    case "int16":
      return dv.setInt16(at, v, little);
    case "ushort":
    case "uint16":
      return dv.setUint16(at, v, little);
    case "int":
    case "int32":
      return dv.setInt32(at, v, little);
    case "uint":
    case "uint32":
      return dv.setUint32(at, v, little);
    case "float":
    case "float32":
      return dv.setFloat32(at, v, little);
    default:
      return dv.setFloat64(at, v, little);
  }
}

// ---- the check's own files (ply.check.ts's shapes) ----------------------------------------------------------------

const FIXED: { bytes: Uint8Array; files?: Map<string, Uint8Array> }[] = [
  { bytes: enc("ply\r\nformat ascii 1.0\r\nelement vertex 4\r\nproperty float x\r\nproperty float y\r\nproperty float z\r\nproperty uchar red\r\nproperty uchar green\r\nproperty uchar blue\r\nelement face 1\r\nproperty list uchar int vertex_indices\r\nend_header\r\n0 0 0 255 0 0\r\n1 0 0 0 255 0\r\n1 1 0 0 0 255\r\n0 1 0 255 255 255\r\n4 0 1 2 3\r\n") },
  { bytes: enc("ply\nformat ascii 1.0\ncomment TextureFile wood.tga\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nproperty float s\nproperty float t\nelement face 2\nproperty list uchar int vertex_indices\nend_header\n0 0 0 0 0\n1 0 0 1 0\n1 1 0 1 1\n0 1 0 0 1\n3 0 1 2\n3 0 2 3\n"), files: new Map([["WOOD.TGA", TGA]]) },
  { bytes: enc("ply\nformat ascii 1.0\ncomment texturefile wood.tga\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nproperty list uchar float texcoord\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 6 0 0 1 0 0 1\n") },
  { bytes: enc("ply\nformat ascii 1.0\ncomment TextureFile sky.jpg\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nproperty list uchar float texcoord\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 6 0 0 1 0 0 1\n"), files: new Map([["sky.jpg", NOT_A_PICTURE]]) },
  { bytes: enc("ply\nformat ascii 1.0\ncomment TextureFile missing.png\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nproperty list uchar float texcoord\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 6 0 0 1 0 0 1\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement edge 2\nproperty int vertex1\nproperty int vertex2\nend_header\n0 0 0\n1 0 0\n0 1 0\n0 1\n1 9\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 0 0\n0 1 0\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 2\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 9\n2 0 1\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 nan\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement material 1\nproperty int a\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n0\n0 0 0\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nproperty uchar alpha\nend_header\n0 0 0 255 0 0 128\n") },
  { bytes: enc("ply\nformat ascii 2.0\nend_header\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex x\nend_header\n") },
  { bytes: enc("ply\nformat ascii 1.0\nproperty float x\nend_header\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 1\nend_header\n") },
  { bytes: enc("not a ply file") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\n") },
  // counts past the data: an element with no properties has nothing to read, a vertex count past the data is refused
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nelement junk 1000000000000\nend_header\n0 0 0\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement vertex 4000000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n") },
  { bytes: enc("ply\nformat ascii 1.0\nelement __proto__ 2\nproperty float x\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4\n") },
];
{
  // big-endian binary with double positions
  const head = enc("ply\nformat binary_big_endian 1.0\nelement vertex 3\nproperty double x\nproperty double y\nproperty double z\nelement face 1\nproperty list uchar uint vertex_indices\nend_header\n");
  const body = new Uint8Array(3 * 24 + 1 + 12);
  const dv = new DataView(body.buffer);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => dv.setFloat64(8 * i, v, false));
  dv.setUint8(72, 3);
  [0, 1, 2].forEach((v, i) => dv.setUint32(73 + 4 * i, v, false));
  FIXED.push({ bytes: new Uint8Array([...head, ...body]) });
}
FIXED.forEach((f, i) => compare(f.bytes, `fixed ${i}`, f.files));
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const SCALARS = ["char", "uchar", "short", "ushort", "int", "uint", "float", "double", "int8", "uint8", "int16", "uint16", "int32", "uint32", "float32", "float64"];
const VERTEX_NAMES = ["x", "y", "z", "red", "green", "blue", "alpha", "r", "g", "b", "a", "diffuse_red", "s", "t", "u", "v", "texture_u", "texture_v", "texture_s", "texture_t", "nx", "ny", "nz", "foo"];
const COLOUR_TYPES = ["uchar", "float", "uchar", "ushort", "double"];
const LIST_COUNTS = ["uchar", "uchar", "int", "ushort", "uint8", "int32", "float"];

interface El {
  name: string;
  count: number;
  props: { name: string; type: string; list?: string }[];
}

function madeUpElements(): El[] {
  const els: El[] = [];
  const vcount = int(8);
  const vprops: El["props"] = [{ name: "x", type: pick(["float", "double"]) }, { name: "y", type: pick(["float", "double"]) }, { name: "z", type: pick(["float", "double"]) }];
  if (rand() < 0.4) for (const n of ["red", "green", "blue"]) vprops.push({ name: rand() < 0.2 ? n[0]! : n, type: pick(COLOUR_TYPES) });
  if (rand() < 0.2) vprops.push({ name: "alpha", type: pick(COLOUR_TYPES) });
  if (rand() < 0.3) for (const n of [pick(["s", "u", "texture_u"]), pick(["t", "v", "texture_v"])]) vprops.push({ name: n, type: pick(["float", "double"]) });
  for (let k = 0; k < int(3); k++) vprops.push({ name: pick(VERTEX_NAMES), type: pick(SCALARS) });
  if (rand() < 0.1) vprops.push({ name: "x", type: "float" });
  els.push({ name: "vertex", count: vcount, props: vprops });
  if (rand() < 0.2) els.push({ name: pick(["material", "__proto__", "constructor", "7"]), count: int(4), props: [{ name: "id", type: pick(SCALARS) }] });
  if (rand() < 0.8) {
    const fprops: El["props"] = [{ name: pick(["vertex_indices", "vertex_indices", "vertex_index"]), type: "int", list: pick(LIST_COUNTS) }];
    if (rand() < 0.3) for (const n of ["red", "green", "blue", "alpha"]) if (rand() < 0.7) fprops.push({ name: n, type: pick(COLOUR_TYPES) });
    if (rand() < 0.3) fprops.push({ name: pick(["texcoord", "texture_coordinates"]), type: pick(["float", "double"]), list: pick(LIST_COUNTS) });
    if (rand() < 0.2) fprops.push({ name: "flags", type: pick(SCALARS), list: pick(LIST_COUNTS) });
    if (rand() < 0.2) fprops.push({ name: "extra", type: pick(SCALARS) });
    els.push({ name: "face", count: int(6), props: fprops });
  }
  if (rand() < 0.2) els.push({ name: "edge", count: int(4), props: [{ name: "vertex1", type: "int" }, { name: "vertex2", type: "int" }, { name: "flag", type: "uchar" }] });
  return els;
}

/** a value of a scalar type, a little wild: NaN and infinities now and then, the integer types in their range */
function value(type: string): number {
  const r = rand();
  if (r < 0.03) return Number.NaN;
  if (r < 0.05) return pick([Infinity, -Infinity, -0]);
  if (type.startsWith("float") || type === "double" || type === "float64") return rand() * 4 - 2;
  if (type.includes("uint") || type === "uchar" || type === "ushort" || type === "uint8" || type === "uint16" || type === "uint32") return int(70000) % (SIZE[type]! >= 4 ? 4000 : 256);
  return int(255) - 127;
}

function madeUpPly(): { bytes: Uint8Array; files?: Map<string, Uint8Array> } {
  const format = pick(["ascii", "binary_little_endian", "binary_big_endian", "ascii", "binary_little_endian"]);
  const elements = madeUpElements();
  const nl = pick(["\n", "\r\n"]);
  const head: string[] = ["ply", `format ${format} ${rand() < 0.9 ? "1.0" : pick(["2.0", "x", ""])}`];
  if (rand() < 0.3) head.push(pick(["comment made up", "obj_info x", "comment TextureFile wood.png", "comment texturefile Wood.TGA", "comment TextureFile sub/sky.tga", "comment TextureFile  spaced name.jpg  ", "comment TextureFile  x", "comment texturefile"]));
  for (const el of elements) {
    head.push(`element ${el.name} ${el.count}`);
    for (const p of el.props) head.push(p.list ? `property list ${p.list} ${p.type} ${p.name}` : `property ${p.type} ${p.name}`);
  }
  if (rand() < 0.05) head.push(pick(["property float zz", "element bad x", "property list uchar foo bar", "property mystery q"]));
  head.push("end_header");
  const headText = head.join(nl) + nl;
  const little = format !== "binary_big_endian";
  let body: Uint8Array;
  if (format === "ascii") {
    const lines: string[] = [];
    for (const el of elements) {
      for (let i = 0; i < el.count; i++) {
        const toks: string[] = [];
        for (const p of el.props) {
          if (p.list) {
            const n = int(4);
            toks.push(String(rand() < 0.03 ? -1 : n));
            for (let k = 0; k < n; k++) toks.push(String(rand() < 0.1 ? int(20) : rand() < 0.5 ? int(Math.max(1, el.count)) : rand() * 3));
          } else toks.push(rand() < 0.02 ? pick(["nan", "x", "1_0", "", "0x10", "Infinity"]) : String(value(p.type)));
        }
        lines.push(toks.join(pick([" ", "  ", "\t"])));
      }
    }
    body = enc(lines.join(nl) + (rand() < 0.8 ? nl : " "));
  } else {
    const parts: Uint8Array[] = [];
    for (const el of elements) {
      for (let i = 0; i < el.count; i++) {
        for (const p of el.props) {
          if (p.list) {
            const n = int(4);
            const cb = new Uint8Array(SIZE[p.list]!);
            putScalar(new DataView(cb.buffer), 0, p.list, rand() < 0.03 ? 255 : n, little);
            parts.push(cb);
            for (let k = 0; k < n; k++) {
              const vb = new Uint8Array(SIZE[p.type]!);
              putScalar(new DataView(vb.buffer), 0, p.type, rand() < 0.1 ? int(20) : rand() < 0.5 ? int(Math.max(1, el.count)) : rand() * 3, little);
              parts.push(vb);
            }
          } else {
            const vb = new Uint8Array(SIZE[p.type]!);
            putScalar(new DataView(vb.buffer), 0, p.type, value(p.type), little);
            parts.push(vb);
          }
        }
      }
    }
    const total = parts.reduce((n, p) => n + p.length, 0);
    body = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      body.set(p, at);
      at += p.length;
    }
  }
  let all = new Uint8Array([...enc(headText), ...body]);
  const files = new Map<string, Uint8Array>();
  if (rand() < 0.5) files.set(pick(["wood.tga", "WOOD.TGA", "sky.jpg", "wood.png", "other.png"]), rand() < 0.5 ? TGA : NOT_A_PICTURE);
  if (rand() < 0.3) files.set("sub/wood.tga", TGA);
  // cut or changed now and then
  const r = rand();
  if (r < 0.1) all = all.subarray(0, int(all.length + 1));
  else if (r < 0.15 && all.length) {
    all = all.slice();
    all[int(all.length)] = int(256);
  }
  return { bytes: all, files: rand() < 0.6 ? files : undefined };
}

const rounds = Number(process.env.PLY_WASM_ROUNDS ?? 1);
for (let k = 0; k < 2000 * rounds; k++) {
  const made = madeUpPly();
  compare(made.bytes, pick(["model", "", "日本 part", "a b"]), made.files);
  const cut = made.bytes.subarray(0, int(made.bytes.length + 1));
  compare(cut, "cut", made.files);
}
check(!firstDiff, `${(2000 * rounds).toLocaleString("en")} made-up files, whole and cut, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples: each with the other files of its folder beside it ----------------------------------------------------

const folder = process.env.PLY_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/ply`;
if (existsSync(folder)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.ply$/i.test(n) ? [p] : [];
    });
  const files = walk(folder).sort();
  for (const f of files) {
    const dir = f.slice(0, f.lastIndexOf("/"));
    const siblings = new Map<string, Uint8Array>();
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (p !== f && statSync(p).isFile()) siblings.set(n, new Uint8Array(readFileSync(p)));
    }
    compare(new Uint8Array(readFileSync(f)), f.slice(folder.length + 1), siblings);
  }
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no PLY sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 200;
  const verts: number[][] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) verts.push([x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7), (x * 255) / n, (y * 255) / n, 128]);
  const faces: number[][] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      faces.push([a, a + 1, a + n + 2, a + n + 1]);
    }
  // binary little endian: float x y z, uchar red green blue, list of uint indices per face
  const head = `ply\nformat binary_little_endian 1.0\nelement vertex ${verts.length}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${faces.length}\nproperty list uchar uint vertex_indices\nend_header\n`;
  const bodyLen = verts.length * 15 + faces.length * 17;
  const big = new Uint8Array(head.length + bodyLen);
  big.set(enc(head), 0);
  const dv = new DataView(big.buffer);
  let at = head.length;
  for (const v of verts) {
    dv.setFloat32(at, v[0]!, true);
    dv.setFloat32(at + 4, v[1]!, true);
    dv.setFloat32(at + 8, v[2]!, true);
    dv.setUint8(at + 12, v[3]!);
    dv.setUint8(at + 13, v[4]!);
    dv.setUint8(at + 14, v[5]!);
    at += 15;
  }
  for (const f of faces) {
    dv.setUint8(at, 4);
    f.forEach((i, k) => dv.setUint32(at + 1 + 4 * k, i, true));
    at += 17;
  }
  let t = performance.now();
  const ts = parsePlyTs(big, "big");
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parsePly(big, "big");
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a binary PLY of ${faces.length.toLocaleString("en")} faces reads the same: TypeScript ${tsMs.toFixed(0)} ms, ply.wasm ${rustMs.toFixed(0)} ms`);

  const lines = [`ply\nformat ascii 1.0\nelement vertex ${verts.length}\nproperty float x\nproperty float y\nproperty float z\nelement face ${faces.length}\nproperty list uchar int vertex_indices\nend_header`];
  for (const v of verts) lines.push(`${v[0]} ${v[1]} ${v[2]}`);
  for (const f of faces) lines.push(`4 ${f.join(" ")}`);
  const text = enc(lines.join("\n"));
  t = performance.now();
  const ts2 = parsePlyTs(text, "big");
  const ts2Ms = performance.now() - t;
  t = performance.now();
  const rust2 = parsePly(text, "big");
  const rust2Ms = performance.now() - t;
  check(differ(rust2, ts2) === "", `an ASCII PLY of ${faces.length.toLocaleString("en")} faces (${(text.length / 1e6).toFixed(1)} MB) reads the same: TypeScript ${ts2Ms.toFixed(0)} ms, ply.wasm ${rust2Ms.toFixed(0)} ms`);

  const cloud = new Uint8Array(enc(`ply\nformat ascii 1.0\nelement vertex 250000\nproperty float x\nproperty float y\nproperty float z\nend_header\n${Array.from({ length: 250000 }, (_, i) => `${i % 97} ${i % 89} ${i % 83}`).join("\n")}\n`));
  t = performance.now();
  const c1 = parsePlyTs(cloud, "cloud");
  const c1Ms = performance.now() - t;
  t = performance.now();
  const c2 = parsePly(cloud, "cloud");
  const c2Ms = performance.now() - t;
  check(differ(c2, c1) === "", `a point cloud of 250,000 points reads the same: TypeScript ${c1Ms.toFixed(0)} ms, ply.wasm ${c2Ms.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), "", undefined]) === NO_WASM && differ(parsePly(FIXED[0]!.bytes, "sq"), parsePlyTs(FIXED[0]!.bytes, "sq")) === "", "with no module, parsePly is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
