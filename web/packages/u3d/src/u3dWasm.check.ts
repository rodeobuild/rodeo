// Checks u3d.wasm (the Rust in ../rust) against read.ts and prc.ts: the same MeshFile, or the same error, to the bit, and the
// same routing. Run from web/:
//   npx tsx packages/u3d/src/u3dWasm.check.ts </dev/null
// On the files u3d.check.ts builds (its builders copied here), made-up U3D files (random CLOD declarations, bases and
// progressive blocks, compressed and not), the same files cut short and with bytes flipped, PDFs with U3D and PRC streams
// (compressed and not, and one with no 3D model), PRC streams, the samples under ~/Desktop/openvwx-scratch/version-samples/u3d,
// and a 500 by 500 grid timed (TypeScript, then WebAssembly). Set U3D_WASM_ROUNDS for more made-up files (default 3,000).
// `npx tsx scripts/rust.ts check` makes sure u3d.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parsePrc } from "./prc.ts";
import { parsePdf3d as parsePdf3dTs, parseU3d as parseU3dTs } from "./read.ts";
import { parsePdf3d, parseU3d, u3d } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../u3d.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `u3d.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** the reading, or the error's message, as read.ts gives it; a trap in the module is not caught here, so it fails */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function compareU3d(file: Uint8Array): string {
  compared++;
  return differ(outcome(() => wasm.strict(0, [file])), outcome(() => parseU3dTs(file)));
}

function comparePdf(file: Uint8Array, name: string): string {
  compared++;
  return differ(outcome(() => wasm.strict(1, [file, name])), outcome(() => parsePdf3dTs(file, name)));
}

function comparePrc(file: Uint8Array): string {
  compared++;
  return differ(outcome(() => wasm.strict(2, [file])), outcome(() => parsePrc(file)));
}

/** A little-endian byte builder for the test files. */
class Out {
  bytes: number[] = [];
  get length(): number {
    return this.bytes.length;
  }
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number): this {
    for (let i = 0; i < 4; i++) this.u8(v >>> (8 * i));
    return this;
  }
  f32(v: number): this {
    const dv = new DataView(new ArrayBuffer(4));
    dv.setFloat32(0, v, true);
    for (let i = 0; i < 4; i++) this.u8(dv.getUint8(i));
    return this;
  }
  str(s: string): this {
    const b = new TextEncoder().encode(s);
    this.u16(b.length);
    for (const x of b) this.u8(x);
    return this;
  }
  /** pad with zeros to a multiple of 4 bytes counted from `from` (the start of the data) */
  pad(from: number): this {
    while ((this.length - from) % 4 !== 0) this.u8(0);
    return this;
  }
  f64(v: number): this {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.u8(dv.getUint8(i));
    return this;
  }
  raw(b: Uint8Array | number[]): this {
    for (const x of b) this.u8(x);
    return this;
  }
}

/** A block: type, data size, metadata size (0), data padded to 4, no metadata. */
function block(type: number, data: Out): number[] {
  const o = new Out().u32(type).u32(data.length).u32(0);
  o.raw(data.bytes);
  o.pad(0);
  return o.bytes;
}

/** A modifier chain: its name, kind, attributes 0, padded, its modifier count, and its blocks. */
function chain(name: string, kind: number, mods: number[][]): number[] {
  const d = new Out().str(name).u32(kind).u32(0);
  d.pad(0);
  d.u32(mods.length);
  for (const m of mods) d.raw(m);
  return block(0xffffff14, d);
}

/**
 * The U3D file header block: version 0.0, profile 4 (no compression), declaration size, file size, UTF-8; with units,
 * the profile also says the units are defined (8) and the units scaling factor (metres per unit) follows.
 */
function header(units?: number): number[] {
  const d = new Out().u16(0).u16(0).u32(units === undefined ? 4 : 12).u32(0).u32(0).u32(0).u32(106);
  if (units !== undefined) d.f64(units);
  return block(0x00443355, d);
}

/**
 * A progressive mesh built from nothing, uncompressed (profile 4, so every update's value is raw): a model node, a
 * declaration of three positions and one face with the normals left out, and a progressive continuation of three
 * updates. The updates place positions (1,0,0), (1,1,0) and (1,0,1); the third adds the face (0, 2, 1).
 */
function progressiveU3d(): Uint8Array {
  const parts: number[][] = [];
  parts.push(header());
  const model = new Out().str("M1").u32(1).str("");
  for (const v of [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) model.f32(v);
  model.str("P").u32(3);
  parts.push(chain("M1", 0, [block(0xffffff22, model)]));
  const decl = new Out().str("P").u32(0).u32(1).u32(1).u32(3).u32(0).u32(0).u32(0).u32(0).u32(1);
  decl.u32(0).u32(0).u32(0); // one shading: attributes 0, texture layers 0, original shading ID 0
  decl.u32(0).u32(3).u32(0).u32(0).u32(0); // minimum resolution 0, final 3, quality factors
  for (let i = 0; i < 5; i++) decl.f32(1);
  for (let i = 0; i < 3; i++) decl.f32(0);
  decl.u32(0); // bones
  parts.push(chain("P", 1, [block(0xffffff31, decl)]));
  const prog = new Out().str("P").u32(0).u32(0).u32(3);
  // update 1: split 0 (no positions), three zero colour counts, no faces, sign 0, difference (1, 0, 0)
  prog.u32(0).u16(0).u16(0).u16(0).u32(0).u8(0).u32(1).u32(0).u32(0);
  // update 2: split 0, the position (1, 0, 0) plus (0, 1, 0)
  prog.u32(0).u16(0).u16(0).u16(0).u32(0).u8(0).u32(0).u32(1).u32(0);
  // update 3: split 0, one new face (left: split, new, third) with shading 0 and the global third position 1, then the
  // new position (1, 0, 0) plus (0, 0, 1)
  prog.u32(0).u16(0).u16(0).u16(0).u32(1).u32(0).u8(1).u8(2).u32(1).u8(0).u32(0).u32(0).u32(1);
  parts.push(block(0xffffff3c, prog));
  const bytes: number[] = [];
  for (const p of parts) bytes.push(...p);
  return new Uint8Array(bytes);
}

/** An uncompressed U3D file with one part: a 2-face square-ish mesh with a material of the given diffuse colour. */
function smallU3d(options: { translateX: number; diffuse: [number, number, number]; units?: number }): Uint8Array {
  const { translateX, diffuse } = options;
  const parts: number[][] = [];
  parts.push(header(options.units));
  // the node: a model node named M1, whose parent is the root, placed by a translation (columns order: 12..14)
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, translateX, 0, 0, 1];
  const model = new Out().str("M1").u32(1).str("");
  for (const v of m) model.f32(v);
  model.str("R").u32(3);
  parts.push(chain("M1", 0, [block(0xffffff22, model)]));
  // the shading modifier, in the chain named R: one shading whose one shader is S1
  const shading = new Out().str("R").u32(0).u32(0).u32(1).u32(1).str("S1");
  parts.push(chain("R", 0, [block(0xffffff45, shading)]));
  // the mesh declaration, in the model resource chain R: no normals, no colours, one shading, four positions
  const decl = new Out().str("R").u32(0).u32(1).u32(2).u32(4).u32(0).u32(0).u32(0).u32(0).u32(1);
  decl.u32(0).u32(0).u32(0); // shading: attributes (no diffuse, no specular), texture layers 0, original shading ID
  decl.u32(4).u32(4).u32(0).u32(0).u32(0); // minimum, final, quality factors
  for (let i = 0; i < 5; i++) decl.f32(1);
  for (let i = 0; i < 3; i++) decl.f32(0);
  decl.u32(0); // bones
  parts.push(chain("R", 1, [block(0xffffff31, decl)]));
  // the lit shader S1 names the material Mat; the material has the diffuse colour
  const lit = new Out().str("S1").u32(1).f32(0).u32(0).u32(0).u32(0).u32(0).u32(0).str("Mat").u32(0);
  parts.push(block(0xffffff53, lit));
  const mat = new Out().str("Mat").u32(2).f32(diffuse[0]).f32(diffuse[1]).f32(diffuse[2]);
  parts.push(block(0xffffff54, mat));
  // the base mesh: four positions (a unit square in x and y), two faces, each face a shading then three position indices
  const base = new Out().str("R").u32(0).u32(2).u32(4).u32(0).u32(0).u32(0).u32(0);
  for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) base.f32(x).f32(y).f32(0);
  base.u32(0).u32(0).u32(1).u32(2);
  base.u32(0).u32(0).u32(2).u32(3);
  parts.push(block(0xffffff3b, base));
  const out: number[] = [];
  for (const p of parts) out.push(...p);
  return new Uint8Array(out);
}

/** A square grid of side by side cells, two triangles each, placed by a model node: the big file timed below. */
function gridU3d(side: number): Uint8Array {
  const n = side + 1;
  const parts: number[][] = [header()];
  const model = new Out().str("M1").u32(1).str("");
  for (const v of [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) model.f32(v);
  model.str("R").u32(3);
  parts.push(chain("M1", 0, [block(0xffffff22, model)]));
  const faces = 2 * side * side;
  const positions = n * n;
  const decl = new Out().str("R").u32(0).u32(1).u32(faces).u32(positions).u32(0).u32(0).u32(0).u32(0).u32(1);
  decl.u32(0).u32(0).u32(0);
  decl.u32(4).u32(4).u32(0).u32(0).u32(0);
  for (let i = 0; i < 5; i++) decl.f32(1);
  for (let i = 0; i < 3; i++) decl.f32(0);
  decl.u32(0);
  parts.push(chain("R", 1, [block(0xffffff31, decl)]));
  const base = new Out().str("R").u32(0).u32(faces).u32(positions).u32(0).u32(0).u32(0).u32(0);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) base.f32(i).f32(j).f32(0);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      base.u32(0).u32(a).u32(b).u32(d);
      base.u32(0).u32(a).u32(d).u32(c);
    }
  }
  parts.push(block(0xffffff3b, base));
  const out: number[] = [];
  for (const p of parts) for (const x of p) out.push(x);
  return new Uint8Array(out);
}

/** a minimal PDF with one 3D stream: FlateDecode-compressed when `compress` */
function pdfWith3d(stream: Uint8Array, subtype: string, compress: boolean): Uint8Array {
  const data = compress ? new Uint8Array(deflateSync(stream)) : stream;
  const head = `%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n3 0 obj\n<< /Type /3D /Subtype /${subtype} ${compress ? "/Filter /FlateDecode " : ""}/Length ${data.length} >>\nstream\n`;
  const tail = `\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`;
  const a = new TextEncoder().encode(head);
  const b = new TextEncoder().encode(tail);
  const out = new Uint8Array(a.length + data.length + b.length);
  out.set(a, 0);
  out.set(data, a.length);
  out.set(b, a.length + data.length);
  return out;
}

// made-up files: a header, a model, a random CLOD declaration, a random base and a random progressive block, so that most
// reads go a long way before they fail
let seed = 1;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);

function madeUp(): Uint8Array {
  const faces = 1 + int(6);
  const positions = 1 + int(12);
  const attrs = int(2);
  const profile = int(2) === 0 ? 0 : 4;
  const hdr = block(0x00443355, new Out().u16(0).u16(0).u32(profile).u32(0).u32(0).u32(0).u32(106));
  const decl = new Out().str("P").u32(0).u32(attrs).u32(faces).u32(positions).u32(0).u32(0).u32(0).u32(0).u32(1);
  decl.u32(0).u32(0).u32(0);
  decl.u32(0).u32(positions + int(10)).u32(0).u32(0).u32(0);
  for (let i = 0; i < 5; i++) decl.f32(1);
  for (let i = 0; i < 3; i++) decl.f32(0);
  decl.u32(0);
  const data = new Uint8Array(4 + int(200));
  for (let i = 0; i < data.length; i++) data[i] = int(256);
  const prog = new Out().str("P").u32(0).u32(0).u32(1 + int(2000));
  prog.raw(data);
  const base = new Out().str("P").u32(0).u32(faces).u32(positions).u32(0).u32(0).u32(0).u32(0);
  base.raw(data.subarray(0, 4 + int(data.length)));
  const parts = [hdr, chain("P", 1, [block(0xffffff31, decl)]), block(0xffffff3c, prog), block(0xffffff3b, base)];
  const out: number[] = [];
  for (const p of parts) out.push(...p);
  return new Uint8Array(out);
}

/** the file cut short, or with a few bytes flipped */
function mutate(file: Uint8Array): Uint8Array {
  const out = file.slice();
  if (int(3) === 0) return out.slice(0, int(out.length + 1));
  const flips = 1 + int(4);
  for (let i = 0; i < flips && out.length > 0; i++) out[int(out.length)] ^= 1 << int(8);
  return out;
}

// the files u3d.check.ts builds, and the same files as PDFs and PRC streams
const seeds: Uint8Array[] = [
  smallU3d({ translateX: 2, diffuse: [0.5, 0.25, 1] }),
  smallU3d({ translateX: -1, diffuse: [0, 0, 0], units: 0.001 }),
  progressiveU3d(),
];
let diffs = 0;
for (const s of seeds) {
  const d = compareU3d(s);
  if (d !== "") diffs++;
  check(d === "", `a built file reads the same as read.ts (${s.length} bytes): ${d || "same"}`);
}
const pdfNoModel = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
check(comparePdf(pdfWith3d(seeds[0], "U3D", true), "a.pdf") === "", "a PDF with a compressed U3D stream reads the same");
check(comparePdf(pdfWith3d(seeds[2], "U3D", false), "b.pdf") === "", "a PDF with an uncompressed U3D stream reads the same");
check(comparePdf(pdfWith3d(seeds[0], "PRC", false), "c.pdf") === "", "a PDF with only a PRC stream reads the same");
check(comparePdf(pdfNoModel, "d.pdf") === "", "a PDF with no 3D model is refused the same");

const prcBytes = new Uint8Array([0x50, 0x52, 0x43, 0, 1, 2, 3]);
check(comparePrc(prcBytes) === "" && comparePrc(new Uint8Array([1, 2])) === "", "a PRC stream and a file that is not one read the same");

// made-up files, and the built ones cut and flipped
const rounds = Number(process.env.U3D_WASM_ROUNDS ?? 3000);
let mismatches = 0;
let firstMismatch = "";
for (let k = 0; k < rounds; k++) {
  const file = k % 3 === 0 ? madeUp() : mutate(k % 3 === 1 ? madeUp() : seeds[k % seeds.length]!);
  const d = compareU3d(file);
  if (d !== "") {
    mismatches++;
    if (!firstMismatch) firstMismatch = `file ${k}: ${d.slice(0, 200)}`;
  }
  if (k % 10 === 0) {
    const pdf = pdfWith3d(file, "U3D", k % 20 === 0);
    if (comparePdf(mutate(pdf), `m${k}.pdf`) !== "") mismatches++;
  }
  if (k % 25 === 0 && comparePrc(mutate(prcBytes)) !== "") mismatches++;
}
check(mismatches === 0, `${rounds} made-up U3D files (cut and flipped too) and their PDFs read the same${firstMismatch ? `; first difference ${firstMismatch}` : ""}`);

// the samples in the scratch folder, recursively (their names are not printed)
const sampleRoot = join(homedir(), "Desktop/openvwx-scratch/version-samples/u3d");
let samples = 0;
let sampleDiffs = 0;
try {
  for (const rel of readdirSync(sampleRoot, { recursive: true }) as string[]) {
    if (!/\.(u3d|pdf)$/i.test(rel)) continue;
    const full = join(sampleRoot, rel);
    if (!statSync(full).isFile()) continue;
    const data = new Uint8Array(readFileSync(full));
    const d = /\.pdf$/i.test(rel) ? comparePdf(data, rel) : compareU3d(data);
    samples++;
    if (d !== "") sampleDiffs++;
  }
  check(sampleDiffs === 0, `${samples} sample files read the same${sampleDiffs ? `, ${sampleDiffs} differ` : ""}`);
} catch (e) {
  console.log(`(no sample folder: ${e instanceof Error ? e.message.split(":")[0] : e})`);
}

// the big file, timed: TypeScript, then WebAssembly
const big = gridU3d(500);
let t = performance.now();
const tsFile = parseU3dTs(big);
const tsMs = performance.now() - t;
t = performance.now();
const rustFile = wasm.strict(0, [big]);
const rustMs = performance.now() - t;
const bigParts = tsFile.parts.length;
check(differ(rustFile, tsFile) === "", `a ${(big.length / 1e6).toFixed(1)} MB grid of 500 by 500 cells (${bigParts} part) reads the same: TypeScript ${tsMs.toFixed(0)} ms, u3d.wasm ${rustMs.toFixed(0)} ms`);
check(rustMs < tsMs, `u3d.wasm is faster than read.ts on the big grid (${rustMs.toFixed(0)} ms against ${tsMs.toFixed(0)} ms)`);

// routing: with the module, the entry points answer from it; without it, they are read.ts's
const dm = seeds[0]!;
check(differ(parseU3d(dm), parseU3dTs(dm)) === "" && differ(parsePdf3d(pdfWith3d(dm, "U3D", true), "a.pdf"), parsePdf3dTs(pdfWith3d(dm, "U3D", true), "a.pdf")) === "", "with the module, parseU3d and parsePdf3d give read.ts's");
check(differ(u3d.read!(pdfWith3d(dm, "U3D", false), { name: "a.pdf" } as never), parsePdf3dTs(pdfWith3d(dm, "U3D", false), "a.pdf")) === "", "u3d.read routes a PDF's 3D model to parsePdf3d");
await wasm.use(null);
check(parseU3d(dm).parts.length === parseU3dTs(dm).parts.length && differ(parseU3d(dm), parseU3dTs(dm)) === "" && wasm.call(0, [dm]) === NO_WASM, "with no module, parseU3d is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
