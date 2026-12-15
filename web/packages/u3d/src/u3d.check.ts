// Checks the U3D reader under Node. Run from web/:
//   npx tsx packages/u3d/src/u3d.check.ts </dev/null
// Everything below is built in code: an uncompressed U3D file (profile 4, so every value is raw) with a group-free
// model node placed by a translation, its CLOD mesh declaration, a base mesh of two faces, a lit shader and a material
// whose diffuse colour the part takes; a PDF whose 3D stream is FlateDecode-compressed; and a PDF without a 3D model.
// U3D_SAMPLES=<folder> also walks a folder of .u3d files, one row per file (parts, triangles, what was skipped).

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { parsePdf3d, parseU3d, pdf3dStreams } from "./read.ts";
import { faceCount, facesOf, facesOfMaybe } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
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

function sumTriangles(faces: number[][]): number {
  return faces.length;
}

function main(): void {
  // 1. a hand-built uncompressed file: one part, two triangles, placed by its translation, coloured by its material
  const bytes = smallU3d({ translateX: 10, diffuse: [1, 0, 0] });
  const f = parseU3d(bytes);
  check(f.parts.length === 1, `one part from the hand-built file (got ${f.parts.length})`);
  const p = f.parts[0];
  check(p !== undefined && sumTriangles(facesOf(p)) === 2, `two triangles (got ${p ? sumTriangles(facesOf(p)) : "none"})`);
  if (p) {
    const xs = facesOf(p).flatMap((t) => [t[0], t[3], t[6]]);
    check(Math.min(...xs) === 10 && Math.max(...xs) === 11, `placed by the translation: x from 10 to 11 (got ${Math.min(...xs)} to ${Math.max(...xs)})`);
    check(p.color?.r === 1 && p.color?.g === 0 && p.color?.b === 0, "takes the material's diffuse colour (red)");
  }

  // 2. a 3D stream in a PDF: FlateDecode undone, read as U3D
  const pdf = pdfWith3d(bytes, "U3D", true);
  const streams = pdf3dStreams(pdf);
  check(streams.length === 1 && streams[0].subtype === "U3D", "one U3D stream found in a PDF, FlateDecode undone");
  if (streams.length === 1) check(streams[0].data.length === bytes.length, "the stream's bytes match the U3D file");
  const fromPdf = parsePdf3d(pdf, "hand.pdf");
  check(fromPdf.parts.length === 1, `parsePdf3d reads the part (got ${fromPdf.parts.length})`);

  // 3. an uncompressed stream in a PDF too
  const plain = pdfWith3d(bytes, "U3D", false);
  check(parsePdf3d(plain, "plain.pdf").parts.length === 1, "an uncompressed 3D stream reads the same");

  // 4. a PDF with no 3D model is refused, naming the file
  const noModel = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
  let msg = "";
  try {
    parsePdf3d(noModel, "flat.pdf");
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  check(msg === "flat.pdf has no 3D model in it", `a PDF with no 3D model is refused: "${msg}"`);

  // 5. a file that is not U3D is refused
  let refused = false;
  try {
    parseU3d(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  } catch {
    refused = true;
  }
  check(refused, "bytes without the U3D header are refused");

  // 6. the units: a profile that defines them gives the frame in millimetres (0.001 metre a unit is 1 mm); a file
  // that does not says nothing about its frame
  const millimetres = parseU3d(smallU3d({ translateX: 0, diffuse: [1, 0, 0], units: 0.001 }));
  check(millimetres.frame !== undefined && Math.abs(millimetres.frame.mm - 1) < 1e-9, `units 0.001 m give 1 mm (got ${millimetres.frame?.mm})`);
  check(parseU3d(smallU3d({ translateX: 0, diffuse: [1, 0, 0] })).frame === undefined, "no units in the profile leaves the frame unset");

  // 7. a progressive mesh, uncompressed, grows from nothing to one triangle of the declared counts
  const grown = parseU3d(progressiveU3d());
  check(grown.parts.length === 1, `the progressive mesh gives one part (got ${grown.parts.length})`);
  const tri = facesOfMaybe(grown.parts[0])[0] ?? [];
  const corners = [0, 1, 2].map((i) => [tri[3 * i], tri[3 * i + 1], tri[3 * i + 2]].map((v) => Math.round(v * 1000) / 1000).join(","));
  check(
    facesOfMaybe(grown.parts[0]).length === 1 && ["1,0,0", "1,0,1", "1,1,0"].every((c) => corners.includes(c)),
    `the progressive triangle has corners (1,0,0), (1,0,1), (1,1,0) (got ${corners.join(" | ")})`,
  );
  check(!(grown.warnings ?? []).length, `no warnings on the progressive file (got ${JSON.stringify(grown.warnings)})`);

  // 8. the samples folder, one row per file
  const dir = process.env.U3D_SAMPLES;
  if (dir) {
    for (const name of readdirSync(dir).sort()) {
      if (!name.toLowerCase().endsWith(".u3d")) continue;
      const file = parseU3d(new Uint8Array(readFileSync(join(dir, name))));
      const tris = file.parts.reduce((n, q) => n + faceCount(q), 0);
      console.log(`row ${name}: parts ${file.parts.length}, triangles ${tris}, skipped ${JSON.stringify(file.skipped)}`);
      for (const w of file.warnings ?? []) console.log(`     warning: ${w}`);
    }
  }

  console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
  if (failures > 0) process.exitCode = 1;
}

main();
