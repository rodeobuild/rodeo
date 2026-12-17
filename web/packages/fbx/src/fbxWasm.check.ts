// Checks fbx.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/fbx/src/fbxWasm.check.ts </dev/null
// On binary and ASCII FBX files made up here (versions 6100 to 7700, nested records, every property type, raw and
// zlib arrays, skins and NURBS, plus the same files cut and scrambled), on the public samples under
// FBX_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/fbx, searched recursively) and on a 90,000-quad
// mesh, timed. Set FBX_WASM_ROUNDS for more made-up files (default 1). `npx tsx scripts/rust.ts check` makes sure
// fbx.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseFbx as parseFbxTs } from "./read.ts";
import { parseFbx, wasm } from "./index.ts";
import { WARM_FBX_74, WARM_FBX_75 } from "./warm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../fbx.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `fbx.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and fbx.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => parseFbxTs(file)), rust: run(() => wasm.strict(0, [file])) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array): void {
  const { ts, rust } = both(file);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     first bytes ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 120)))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- the check's own files --------------------------------------------------------------------------------------

/** A binary FBX file: header, records (32-bit offsets before 7500, 64-bit after), then the null record. */
type Prop = { t: "S" | "R" | "Y" | "C" | "I" | "F" | "D" | "L"; v: number | string | Uint8Array } | { arr: "d" | "f" | "l" | "i" | "b" | "c"; v: number[]; zlib?: boolean };
type Node = { name: string; props: Prop[]; children?: Node[] };

class Buf {
  bytes: number[] = [];
  u8(x: number): void { this.bytes.push(x & 0xff); }
  u32(x: number): void { for (let i = 0; i < 4; i++) this.bytes.push((x >>> (8 * i)) & 0xff); }
  u64(x: number): void { const b = new DataView(new ArrayBuffer(8)); b.setBigInt64(0, BigInt(x), true); for (let i = 0; i < 8; i++) this.bytes.push(b.getUint8(i)); }
  raw(a: ArrayLike<number>): void { for (let i = 0; i < a.length; i++) this.bytes.push(a[i]!); }
  get length(): number { return this.bytes.length; }
}

function writeProp(out: Buf, p: Prop): void {
  if ("arr" in p) {
    out.u8(p.arr.charCodeAt(0));
    const dv = new DataView(new ArrayBuffer(p.v.length * (p.arr === "d" || p.arr === "l" ? 8 : p.arr === "f" || p.arr === "i" ? 4 : 1)));
    p.v.forEach((x, i) => {
      if (p.arr === "d") dv.setFloat64(i * 8, x, true);
      else if (p.arr === "l") dv.setBigInt64(i * 8, BigInt(x), true);
      else if (p.arr === "f") dv.setFloat32(i * 4, x, true);
      else if (p.arr === "i") dv.setInt32(i * 4, x, true);
      else dv.setUint8(i, x ? 1 : 0);
    });
    const data = new Uint8Array(dv.buffer);
    const body = p.zlib ? deflateSync(data) : data;
    out.u32(p.v.length);
    out.u32(p.zlib ? 1 : 0);
    out.u32(body.length);
    out.raw(body);
    return;
  }
  out.u8(p.t.charCodeAt(0));
  if (p.t === "S" || p.t === "R") {
    const b = typeof p.v === "string" ? enc(p.v) : (p.v as Uint8Array);
    out.u32(b.length);
    out.raw(b);
  } else if (p.t === "Y") { const dv = new DataView(new ArrayBuffer(2)); dv.setInt16(0, p.v as number, true); out.raw(new Uint8Array(dv.buffer)); }
  else if (p.t === "C") out.u8(p.v ? 1 : 0);
  else if (p.t === "I") { const dv = new DataView(new ArrayBuffer(4)); dv.setInt32(0, p.v as number, true); out.raw(new Uint8Array(dv.buffer)); }
  else if (p.t === "F") { const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, p.v as number, true); out.raw(new Uint8Array(dv.buffer)); }
  else if (p.t === "D") { const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, p.v as number, true); out.raw(new Uint8Array(dv.buffer)); }
  else out.u64(p.v as number);
}

function writeNode(out: Buf, n: Node, version: number): void {
  const wide = version >= 7500;
  const head = wide ? 25 : 13;
  const start = out.length;
  const body = new Buf();
  for (const p of n.props) writeProp(body, p);
  const nameBytes = enc(n.name);
  // the header's end offset is patched once the record and its children are written, as absolute file offsets
  if (wide) { out.u64(0); out.u64(n.props.length); out.u64(body.length); }
  else { out.u32(0); out.u32(n.props.length); out.u32(body.length); }
  out.u8(nameBytes.length);
  out.raw(nameBytes);
  out.raw(body.bytes);
  for (const c of n.children ?? []) writeNode(out, c, version);
  if ((n.children ?? []).length) out.raw(new Array(head).fill(0));
  const end = out.length;
  const at = start;
  const field = wide ? 8 : 4;
  for (let i = 0; i < field; i++) out.bytes[at + i] = wide ? Number((BigInt(end) >> BigInt(8 * i)) & 0xffn) : (end >>> (8 * i)) & 0xff;
}

function binaryFbx(version: number, top: Node[]): Uint8Array {
  const out = new Buf();
  out.raw(enc("Kaydara FBX Binary  \0"));
  out.u8(0x1a);
  out.u8(0x00);
  out.u32(version);
  for (const n of top) writeNode(out, n, version);
  out.raw(new Array(version >= 7500 ? 25 : 13).fill(0));
  out.raw(new Array(20).fill(0)); // the footer's padding, as writers add
  return Uint8Array.from(out.bytes);
}

/** A grid of quads as an FBX Geometry, Model and the connections that place it, in version `version`. */
function gridScene(version: number, nx: number, ny: number, opts: { zlib?: boolean; colours?: boolean; uv?: boolean } = {}): Node[] {
  const verts: number[] = [];
  for (let y = 0; y <= ny; y++) for (let x = 0; x <= nx; x++) verts.push(x, y, Math.sin(x / 3) * Math.cos(y / 5));
  const idx: number[] = [];
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const a = y * (nx + 1) + x;
      idx.push(a, a + 1, a + nx + 2, -(a + nx + 1) - 1);
    }
  const geomProps: Prop[] = [{ t: "L", v: 1001 }, { t: "S", v: "Grid\x00\x01Geometry" }, { t: "S", v: "Mesh" }];
  const geomKids: Node[] = [
    { name: "Vertices", props: [{ arr: "d", v: verts, zlib: opts.zlib }] },
    { name: "PolygonVertexIndex", props: [{ arr: "i", v: idx, zlib: opts.zlib }] },
    { name: "GeometryVersion", props: [{ t: "I", v: 124 }] },
  ];
  if (opts.colours) geomKids.push({ name: "LayerElementColor", props: [{ t: "I", v: 0 }], children: [{ name: "Colors", props: [{ arr: "d", v: verts.map((_, i) => (i % 3) / 2) }] }] });
  if (opts.uv) geomKids.push({ name: "LayerElementUV", props: [{ t: "I", v: 0 }], children: [{ name: "UV", props: [{ arr: "d", v: verts.map((_, i) => (i % 2 ? 0.5 : 0.25)) }] }] });
  const model: Node = {
    name: "Model",
    props: [{ t: "L", v: 2001 }, { t: "S", v: "Grid\x00\x01Model" }, { t: "S", v: "Mesh" }],
    children: [
      { name: "Version", props: [{ t: "I", v: 232 }] },
      { name: "Properties70", props: [], children: [{ name: "P", props: [{ t: "S", v: "Lcl Translation" }, { t: "S", v: "Lcl Translation" }, { t: "S", v: "" }, { t: "S", v: "A" }, { t: "D", v: 0 }, { t: "D", v: 0 }, { t: "D", v: 0 }] }] },
    ],
  };
  return [
    { name: "FBXHeaderExtension", props: [], children: [{ name: "FBXVersion", props: [{ t: "I", v: version }] }] },
    { name: "Objects", props: [], children: [{ name: "Geometry", props: geomProps, children: geomKids }, model] },
    { name: "Connections", props: [], children: [{ name: "C", props: [{ t: "S", v: "OO" }, { t: "L", v: 1001 }, { t: "L", v: 2001 }] }] },
  ];
}

const FIXED: Uint8Array[] = [
  binaryFbx(7400, gridScene(7400, 2, 2)),
  binaryFbx(6100, gridScene(6100, 1, 1)),
  binaryFbx(7500, gridScene(7500, 3, 2, { zlib: true })),
  binaryFbx(7700, gridScene(7700, 2, 2, { zlib: true, colours: true, uv: true })),
  enc("; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\nObjects:  {\n\tGeometry: 1, \"Geometry::Cube\", \"Mesh\" {\n\t\tVertices: *24 {\n\t\t\ta: 0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1\n\t\t}\n\t\tPolygonVertexIndex: *6 {\n\t\t\ta: 0,1,2,-4\n\t\t}\n\t}\n}\nConnections:  {\n\tC: \"OO\",1,0\n}\n"),
  enc("FBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\nObjects:  {\n}\n"),
  enc("Objects: {\n\tGeometry: 1, \"G\", \"Mesh\" {\n\t\tVertices: *3 { a: 1.5e3,-2,nan }\n\t}\n}\n"),
  enc("Objects: {\n\tGeometry: 1, \"G\", \"Mesh\" {\n\t\tVertices: *2 { a: 1,2,3 }\n\t}\n}\n"),
  enc("Objects: {\n\tModel: 0, \"M\", \"Mesh\" {\n\t\tProperties70: {\n\t\t\tP: \"Lcl Scaling\", \"Lcl Scaling\", \"\", \"A\", 1,1,1\n\t\t}\n\t}\n}\n"),
];
for (const f of FIXED) compare(f);
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 7;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** A random FBX: binary (several versions, nested, odd property types) or ASCII, sometimes damaged. */
function madeUp(): Uint8Array {
  const version = pick([6100, 6400, 7100, 7200, 7300, 7400, 7500, 7600, 7700]);
  const nx = 1 + int(4), ny = 1 + int(4);
  if (rand() < 0.5) {
    const scene = gridScene(version, nx, ny, { zlib: rand() < 0.5, colours: rand() < 0.3, uv: rand() < 0.3 });
    if (rand() < 0.3) scene.push({ name: "Extra", props: [{ t: "Y", v: int(9) }, { t: "C", v: rand() < 0.5 ? 1 : 0 }, { t: "F", v: rand() }, { t: "D", v: rand() }, { t: "I", v: int(99) }, { t: "L", v: int(99) }, { t: "S", v: "x" }, { t: "R", v: new Uint8Array([1, 2, 3]) }], children: [{ name: "Deep", props: [], children: [{ name: "Deeper", props: [{ arr: "f", v: [rand(), rand()], zlib: rand() < 0.5 }, { arr: "b", v: [1, 0, 1] }, { arr: "c", v: [1, 0] }, { arr: "l", v: [3, 4] }] }] }] });
    return binaryFbx(version, scene);
  }
  const verts = Array.from({ length: 3 * (1 + int(6)) }, () => (rand() < 0.05 ? pick(["nan", "1e999", "-", "x"]) : String(Math.round((rand() * 20 - 10) * 100) / 100)));
  const idx = Array.from({ length: 1 + int(8) }, () => (rand() < 0.1 ? String(int(40) - 20) : String(int(verts.length / 3 + 1))));
  const text = `; FBX 7.${pick([1, 2, 4])}.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: ${version}\n}\nObjects:  {\n\tGeometry: ${pick(["1", "1", "2", "x"])}, "G", "Mesh" {\n\t\tVertices: *${verts.length} { a: ${verts.join(",")} }\n\t\tPolygonVertexIndex: *${idx.length} { a: ${idx.join(",")} }\n\t}\n}\nConnections:  {\n\tC: "OO",1,0\n}\n`;
  return enc(text);
}

/** The same file cut short or with a byte changed. */
function damaged(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.35) return file.slice(0, int(file.length));
  const out = file.slice();
  const flips = 1 + int(4);
  for (let i = 0; i < flips; i++) out[int(out.length)] = int(256);
  return out;
}

const rounds = Number(process.env.FBX_WASM_ROUNDS ?? 1);
const made = 2000 * rounds;
const t0 = performance.now();
for (let k = 0; k < made; k++) {
  const file = madeUp();
  compare(file);
  compare(damaged(file));
  compare(damaged(file));
}
check(!firstDiff, `${(made * 3).toLocaleString("en")} made-up files, whole, cut and bit-flipped, read the same (${((performance.now() - t0) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ----------------------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const folder = process.env.FBX_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/fbx`;
if (existsSync(folder)) {
  const files = walk(folder).filter((p) => /\.fbx$/i.test(p)).sort();
  const t1 = performance.now();
  for (const f of files) compare(new Uint8Array(readFileSync(f)));
  check(!firstDiff, `${files.length} samples read the same (${((performance.now() - t1) / 1000).toFixed(1)} s)${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no FBX sample folder; samples not compared");
firstDiff = "";

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const big = binaryFbx(7400, gridScene(7400, 300, 300));
  let t = performance.now();
  const ts = parseFbxTs(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parseFbx(big);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB binary mesh of 90,000 quads reads the same: TypeScript ${tsMs.toFixed(0)} ms, fbx.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- nested past the module's depth ------------------------------------------------------------------------------

// The module traps on purpose past 512 levels (no real file nests more than a few), and parseFbx then reads in TypeScript:
// a 600-deep binary and ASCII file, and a 20,000-deep ASCII one that runs read.ts's stack out too.
{
  const chain = (d: number): Node => (d <= 1 ? { name: "Leaf", props: [{ t: "I", v: 1 }] } : { name: "N", props: [], children: [chain(d - 1)] });
  const ascii = (d: number): Uint8Array => enc(`; FBX 7.4.0 project file\n${"N: {\n".repeat(d)}Leaf: 1\n${"}\n".repeat(d)}`);
  const deep: [string, Uint8Array][] = [
    ["a binary file nested 600 deep", binaryFbx(7400, [chain(600)])],
    ["an ASCII file nested 600 deep", ascii(600)],
    ["an ASCII file nested 20,000 deep", ascii(20000)],
  ];
  const outcome = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  // a trapped module is spent and started afresh in the background: wait for the fresh one before each call
  const fresh = async (): Promise<void> => {
    while (!wasm.inUse()) await new Promise((r) => setTimeout(r, 5));
  };
  for (const [what, file] of deep) {
    await fresh();
    const routed = outcome(() => parseFbx(file));
    await fresh();
    let trapped = false;
    try {
      wasm.strict(0, [file]);
    } catch (e) {
      trapped = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
    }
    check(trapped && differ(routed, outcome(() => parseFbxTs(file))) === "", `${what}: the module traps and parseFbx gives read.ts's`);
  }
  await fresh();
}

// ---- the warm-up's files (warm.ts): the module reads them as read.ts does, by both operations it warms ---------------

for (const [name, b] of [["7.5 binary", WARM_FBX_75], ["7.4 binary", WARM_FBX_74]] as const) {
  check(differ(wasm.strict(0, [b]), parseFbxTs(b)) === "", `the ${name} warm-up file reads as read.ts reads it`);
  check(typeof wasm.strict(2, [b]) === "object", `the ${name} warm-up file's records are read (operation 2)`);
  compared++;
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [FIXED[0]!]) === NO_WASM && differ(parseFbx(FIXED[0]!), parseFbxTs(FIXED[0]!)) === "", "with no module, parseFbx is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
