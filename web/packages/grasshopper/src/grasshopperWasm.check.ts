// Checks grasshopper.wasm (the Rust in ../rust) against read.ts: the same graph, or the same error, to the bit. Run from web/:
//   npx tsx packages/grasshopper/src/grasshopperWasm.check.ts </dev/null
// On the package's own check files' inputs (the .gh trees of gh.check.ts, the .ghx texts of ghx.check.ts and the
// definition of definition.check.ts), on made-up definitions in both forms (every object kind, ports, persistent data,
// wires, groups, scripts, clusters, libraries, the labels and type codes), on chaotic archives (every type code,
// names the reader does not expect, odd values), on each of those cut short and scrambled, on a 20,000-object
// definition in both forms (timed, TypeScript and wasm each alone), and on routing (index.ts's function with the module
// and without it). `npx tsx scripts/rust.ts check` makes sure grasshopper.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { deflate } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { COMPOSITE_FIELDS, GhFormatError, sameChunkTs, type GhChunk, type GhItem, type GhItemValue } from "./archive.ts";
import { parseGh } from "./gh.ts";
import { readGrasshopper as readGrasshopperTs } from "./read.ts";
import { readGrasshopper } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../grasshopper.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `grasshopper.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ----------------------------------------------------------------------------------------------------

type Outcome = { model: unknown } | { error: string; message: string } | { trap: string };

/** read.ts's graph, or its error's class and message */
function tsOutcome(file: Uint8Array, name: string): Outcome {
  try {
    return { model: readGrasshopperTs(file, name) };
  } catch (e) {
    return { error: (e as Error).name, message: (e as Error).message };
  }
}

/** grasshopper.wasm's graph, or its error as the TypeScript would throw it; a trap is kept as a failure */
function rustOutcome(file: Uint8Array, name: string): Outcome {
  let out: unknown;
  try {
    out = wasm.strict(0, [file, name]);
  } catch (e) {
    return { trap: String(e) };
  }
  if (Array.isArray(out)) return { error: out[0] === 1 ? "GhFormatError" : "Error", message: out[1] as string };
  return { model: out };
}

let compared = 0;
let firstDiff = "";
let mismatches = 0;

/** Compares one file: the graph to the bit, or the error's class and message. */
function compare(file: Uint8Array, name: string): void {
  const ts = tsOutcome(file, name);
  const rust = rustOutcome(file, name);
  compared++;
  let d = "";
  if ("trap" in rust) d = `trap: ${rust.trap}`;
  else if ("model" in rust && "model" in ts) d = differ(rust.model, ts.model);
  else if ("error" in rust && "error" in ts) d = rust.error === ts.error && rust.message === ts.message ? "" : `error ${rust.error}: ${rust.message} vs ${ts.error}: ${ts.message}`;
  else d = `one reads, the other throws: ${JSON.stringify(rust)} vs ${JSON.stringify(ts)}`;
  if (d) {
    mismatches++;
    if (!firstDiff) firstDiff = `${d}\n     in ${JSON.stringify(new TextDecoder().decode(file.subarray(0, 300)))}`;
  }
}

function finish(section: string): void {
  check(!firstDiff, `${section}${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- the builders: the .gh writer of gh.check.ts (a byte writer, so big files stay cheap) -------------------------

class BW {
  private buf: Uint8Array = new Uint8Array(1 << 16);
  private view: DataView = new DataView(this.buf.buffer);
  n = 0;

  private room(k: number): void {
    if (this.n + k <= this.buf.length) return;
    let m = this.buf.length * 2;
    while (m < this.n + k) m *= 2;
    const nb = new Uint8Array(m);
    nb.set(this.buf.subarray(0, this.n));
    this.buf = nb;
    this.view = new DataView(nb.buffer);
  }
  u8(v: number): void {
    this.room(1);
    this.buf[this.n++] = v & 0xff;
  }
  i32(v: number): void {
    this.room(4);
    this.view.setInt32(this.n, v, true);
    this.n += 4;
  }
  i64(v: bigint): void {
    this.room(8);
    this.view.setBigInt64(this.n, v, true);
    this.n += 8;
  }
  f32(v: number): void {
    this.room(4);
    this.view.setFloat32(this.n, v, true);
    this.n += 4;
  }
  f64(v: number): void {
    this.room(8);
    this.view.setFloat64(this.n, v, true);
    this.n += 8;
  }
  raw(b: ArrayLike<number>): void {
    this.room(b.length);
    this.buf.set(b as Uint8Array, this.n);
    this.n += b.length;
  }
  /** a .NET string: 7-bit encoded UTF-8 byte length, then the UTF-8 bytes */
  str(s: string): void {
    const b = new TextEncoder().encode(s);
    let n = b.length;
    do {
      let x = n & 0x7f;
      n >>>= 7;
      if (n) x |= 0x80;
      this.u8(x);
    } while (n);
    this.raw(b);
  }
  bytes(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

/** The 16 bytes of a .NET Guid for hyphenated text (the first three fields little-endian). */
function guidBytes(text: string): Uint8Array {
  const hex = text.replace(/-/g, "");
  const b = Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));
  return Uint8Array.from([b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.slice(8)]);
}

/** A value in its binary form, by type code (gh.check.ts's writeValue). */
function writeValue(w: BW, code: number, v: unknown): void {
  const r = v as Record<string, number>;
  switch (code) {
    case 1:
      w.u8(v ? 1 : 0);
      return;
    case 2:
      w.u8(v as number);
      return;
    case 3:
      w.i32(v as number);
      return;
    case 4:
    case 8:
      w.i64(/^-?\d+$/.test(String(v)) ? BigInt(String(v)) : 0n);
      return;
    case 5:
      w.f32(v as number);
      return;
    case 6:
      w.f64(v as number);
      return;
    case 7: {
      const text = typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : "0";
      const neg = text.startsWith("-");
      const [int, frac = ""] = (neg ? text.slice(1) : text).split(".");
      const mag = BigInt(int + frac);
      w.i32(Number(mag & 0xffffffffn));
      w.i32(Number((mag >> 32n) & 0xffffffffn));
      w.i32(Number((mag >> 64n) & 0xffffffffn));
      w.i32((frac.length << 16) | (neg ? 0x80000000 : 0));
      return;
    }
    case 9:
      w.raw(guidBytes(typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : "00000000-0000-0000-0000-000000000000"));
      return;
    case 10:
      w.str(String(v));
      return;
    case 20:
    case 37: {
      const b = v instanceof Uint8Array ? v : new Uint8Array(0);
      w.i32(b.length);
      w.raw(b);
      return;
    }
      return;
    case 36:
      w.u8(r.B);
      w.u8(r.G);
      w.u8(r.R);
      w.u8(r.A);
      return;
    case 80:
      w.i32(r.Major);
      w.i32(r.Minor);
      w.i32(r.Revision);
      return;
    default: {
      const fields = COMPOSITE_FIELDS[code] ?? [];
      for (const f of fields) {
        if (code === 31 || code === 33 || code === 35) w.f32(r[f]);
        else if (code === 30 || code === 32 || code === 34) w.i32(r[f]);
        else w.f64(r[f]);
      }
    }
  }
}

function writeChunk(w: BW, c: GhChunk): void {
  w.str(c.name);
  w.i32(c.index ?? -1);
  w.i32(c.items.length);
  w.i32(c.chunks.length);
  for (const it of c.items) {
    w.str(it.name);
    w.i32(it.index ?? -1);
    w.i32(it.code);
    writeValue(w, it.code, it.value);
  }
  for (const k of c.chunks) writeChunk(w, k);
}

/** The uncompressed body of a .gh file: the chunk tree. */
function ghBody(root: GhChunk): Uint8Array {
  const w = new BW();
  writeChunk(w, root);
  return w.bytes();
}

/** A stored (uncompressed) DEFLATE stream of `data`, for the big files: cheap to make. */
function rawStored(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let off = 0;
  do {
    const len = Math.min(65535, data.length - off);
    const h = new Uint8Array(5);
    h[0] = off + len >= data.length ? 1 : 0;
    h[1] = len & 0xff;
    h[2] = len >> 8;
    h[3] = ~len & 0xff;
    h[4] = (~len >> 8) & 0xff;
    parts.push(h, data.subarray(off, off + len));
    off += len;
  } while (off < data.length);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Raw DEFLATE: the repo's zlib writer with its two-byte header and four-byte checksum cut, or stored blocks. */
function rawDeflate(data: Uint8Array, compress: boolean): Uint8Array {
  if (!compress) return rawStored(data);
  const z = deflate(data);
  return z.slice(2, z.length - 4);
}

/** A whole .gh file, as gh.check.ts makes it. */
function gh(root: GhChunk, compress = true): Uint8Array {
  return rawDeflate(ghBody(root), compress);
}

// ---- the builders: the .ghx writer (the layout ghx.check.ts and definition.check.ts read) ---------------------------

function xmlEsc(s: string, attr = false): string {
  let out = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (attr) out = out.replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  // the private-use marks stand for a lone surrogate and a valid pair, written as character references
  return out.replace(//g, "&#xD83D;").replace(//g, "&#x1F600;");
}

/** The inside of an item by its type code, as the .ghx layout holds it. */
function innerXml(code: number, v: unknown): string {
  switch (code) {
    case 1:
      return v ? "true" : "false";
    case 20:
    case 37: {
      const tag = code === 20 ? "stream" : "bitmap";
      const b = v instanceof Uint8Array ? v : new Uint8Array(0);
      return `<${tag} length="${b.length}">${Buffer.from(b).toString("base64")}</${tag}>`;
    }
    case 36: {
      const c = v as Record<string, number>;
      return `<ARGB>${c.A};${c.R};${c.G};${c.B}</ARGB>`;
    }
    case 10:
      return xmlEsc(String(v));
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
      return String(v);
    default: {
      const fields = COMPOSITE_FIELDS[code];
      if (!fields) return xmlEsc(String(v));
      return fields.map((f) => `<${f}>${String((v as Record<string, number>)[f])}</${f}>`).join("");
    }
  }
}

function itemXml(it: GhItem): string {
  const idx = it.index === null ? "" : ` index="${it.index}"`;
  return `<item name="${xmlEsc(it.name, true)}"${idx} type_name="gh_${it.code}" type_code="${it.code}">${innerXml(it.code, it.value)}</item>`;
}

function chunkXml(c: GhChunk): string {
  const idx = c.index === null ? "" : ` index="${c.index}"`;
  return `<chunk name="${xmlEsc(c.name, true)}"${idx}><items count="${c.items.length}">${c.items.map(itemXml).join("")}</items><chunks count="${c.chunks.length}">${c.chunks.map(chunkXml).join("")}</chunks></chunk>`;
}

/** The .ghx text of a tree, with the root written as Archive. */
function ghxOf(root: GhChunk): string {
  const idx = root.index === null ? "" : ` index="${root.index}"`;
  return `<?xml version="1.0" encoding="utf-8" standalone="yes"?>\r\n<!--Grasshopper archive-->\r\n<Archive name="${xmlEsc(root.name, true)}"${idx}><items count="${root.items.length}">${root.items.map(itemXml).join("")}</items><chunks count="${root.chunks.length}">${root.chunks.map(chunkXml).join("")}</chunks></Archive>\r\n`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- the package's own check inputs ---------------------------------------------------------------------------------

const it = (name: string, code: number, value: GhItem["value"], index: number | null = null): GhItem => ({ name, code, value, index });
const ch = (name: string, items: GhItem[], chunks: GhChunk[] = [], index: number | null = null): GhChunk => ({ name, index, items, chunks });

// gh.check.ts: one of every item type, and the tree of its headers
const every: GhItem[] = [
  it("bool true", 1, true),
  it("bool false", 1, false),
  it("byte", 2, 200),
  it("int32 neg", 3, -123456),
  it("int64", 4, "-9007199254740993"),
  it("single", 5, Math.fround(98.71039)),
  it("double", 6, 0.1),
  it("decimal", 7, "50.00"),
  it("date", 8, "637374490990396611"),
  it("guid", 9, "7086a86b-ea83-451a-b2d6-6f5c1cfea91f"),
  it("string", 10, "Rodeo é \u{1F600}"),
  it("bytearray", 20, Uint8Array.from([1, 2, 3, 250])),
  it("drawing point", 30, { X: 10, Y: -4 }),
  it("drawing pointf", 31, { X: Math.fround(1.25), Y: Math.fround(-2.5) }),
  it("drawing size", 32, { W: 741, H: 719 }),
  it("drawing sizef", 33, { W: Math.fround(3), H: Math.fround(4.5) }),
  it("drawing rectangle", 34, { X: 4, Y: 4, W: 190, H: 50 }),
  it("drawing rectanglef", 35, { X: Math.fround(98), Y: Math.fround(191), W: Math.fround(202), H: Math.fround(20) }),
  it("colour", 36, { A: 100, R: 150, G: 0, B: 7 }),
  it("bitmap", 37, Uint8Array.from([0x89, 0x50, 0x4e, 0x47])),
  it("point2d", 50, { X: 1.5, Y: -2 }),
  it("point3d", 51, { X: 0, Y: 0, Z: 3.25 }),
  it("point4d", 52, { X: 1, Y: 2, Z: 3, W: 4 }),
  it("interval1d", 60, { A: 0, B: 1 }),
  it("interval2d", 61, { Au: 0, Bu: 20, Av: 0, Bv: 10 }),
  it("line", 70, { Ax: 0, Ay: 0, Az: 0, Bx: 10, By: 0, Bz: -1 }),
  it("plane", 72, { Ox: 1, Oy: 2, Oz: 3, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 }),
  it("version", 80, { Major: 0, Minor: 9, Revision: 76 }),
];
const headerTree = ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [
  ch("Definition", [it("plugin_version", 80, { Major: 1, Minor: 0, Revision: 7 })], [ch("DocumentHeader", every), ch("Object", [it("Name", 10, "Number Slider")], [ch("Container", [it("NickName", 10, "")], [ch("Slider", [it("Min", 6, 0), it("Max", 6, 100)])])], 0)]),
]);
// the same tree with a few of the header's values (a version, a guid, a preview as a string)
const realHeader = ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [
  ch("Definition", [it("plugin_version", 80, { Major: 1, Minor: 0, Revision: 7 })], [ch("DocumentHeader", [it("DocumentID", 9, "23bb9a51-2887-4d16-b3a3-0c0fe8d6dd81"), it("Preview", 10, "Shaded"), it("PreviewMeshType", 3, 2)])]),
]);
// gh.check.ts's singles: one item per code
const singles: GhChunk[] = [
  [1, true], [2, 255], [3, 2147483647], [4, "0"], [5, 0.5], [6, -1e-300], [7, "-1234.5"], [8, "0"], [9, "00000000-0000-0000-0000-000000000001"], [10, ""],
  [20, new Uint8Array(0)], [30, { X: -1, Y: 1 }], [31, { X: 0.5, Y: 0.25 }], [32, { W: 0, H: 0 }], [33, { W: 1, H: 2 }], [34, { X: 1, Y: 2, W: 3, H: 4 }],
  [35, { X: 1, Y: 2, W: 3, H: 4 }], [36, { A: 255, R: 0, G: 0, B: 0 }], [37, new Uint8Array([1])], [50, { X: 3, Y: 4 }], [51, { X: 3, Y: 4, Z: 5 }], [52, { X: 3, Y: 4, Z: 5, W: 6 }],
  [60, { A: -1, B: 1 }], [61, { Au: 1, Bu: 2, Av: 3, Bv: 4 }], [70, { Ax: 1, Ay: 2, Az: 3, Bx: 4, By: 5, Bz: 6 }], [72, { Ox: 0, Oy: 0, Oz: 0, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 }], [80, { Major: 1, Minor: 2, Revision: 3 }],
].map(([code, v]) => ch("Root", [it("x", code as number, v as GhItem["value"])]));

for (const t of [headerTree, realHeader, ...singles, ch("Root", Array.from({ length: 300 }, (_, i) => it(`n${i}`, 3, i))), ch("Root", [], [deepChunk(40)])]) {
  compare(gh(t, true), "gh");
  compare(gh(t, false), "gh");
  compare(enc(ghxOf(t)), "ghx");
}
function deepChunk(d: number): GhChunk {
  return d === 0 ? ch("leaf", [it("v", 3, 7)]) : ch("level", [], [deepChunk(d - 1)]);
}
finish(`the .gh trees the gh.check.ts builds, and their .ghx forms, read the same (${compared})`);

// ghx.check.ts: the archive texts with each value type, and the errors its checks look for
const GHX_CASES: string[] = [
  "true", "False", "-17", " 42 ", "9223372036854775807", "637374490990396611", "50.00", "1.5", "98.71039", "0.1", "1E+15", "-2.5e-3", "7086A86B-EA83-451A-B2D6-6F5C1CFEA91F", "", "  spaced  ",
  "a &amp; b &lt;c&gt; &quot;q&quot; &apos;x&apos;", "&#65;&#x42;&#x1F600;", "line one\nline two", "<![CDATA[if a < b && c]]>", "<!-- note -->x", "&nbsp;", "&#x110000;", "&#xD800;", "&constructor;", "&toString;", "&#-5;", "a&b",
  '<stream length="4">AQIDBA==</stream>', '<bitmap length="3">iVBORw==</bitmap>', "<stream>AB!C</stream>", "<X>10</X><Y>-4</Y>", "<X>98.71039</X><Y>191.433</Y>", "<X>1</X>", "<ARGB>100;150;0;0</ARGB>", "<ARGB>1;2;3</ARGB>", "<ARGB>1;2;3;4</ARGB>",
];
const GHX_CODES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 31, 32, 33, 34, 35, 36, 37, 50, 51, 52, 60, 61, 70, 72, 80, 999];
for (const inner of GHX_CASES) for (const code of GHX_CODES) {
  const text = `﻿<?xml version="1.0" encoding="utf-8" standalone="yes"?>\r\n<!--Grasshopper archive-->\r\n<Archive name="Root">\r\n<items count="1"><item name="V" type_name="x" type_code="${code}">${inner}</item></items>\r\n<chunks count="0"></chunks></Archive>\r\n`;
  compare(enc(text), "ghx");
}
for (const bad of ["junk", '<Archive name="Root">', '<Archive name="Root">\n<items>\n</chunks>', '<Foo/>', "<Archive/>", "<Archive name=\"Root\"/><Archive/>", "<Archive name=\"Root\"></Archive >", "<Archive name='Root'><items count='1'><item name='Q' type_name='gh_string' type_code='10'>single</item></items></Archive>", "<?xml version=\"1.0\"?><!DOCTYPE Archive><Archive name=\"Root\"/>", "<Archive name=\"Root\"/>\n\n  \n", "<Archive name=\"Root\"><!-- open", "<Archive name=\"Root\"><![CDATA[x"]) {
  compare(enc(bad), "ghx");
}
finish(`the .ghx texts the ghx.check.ts builds, value by value and wrong, read the same (${compared})`);

// definition.check.ts: the definition as .ghx text, which the package checks read to the bit
const DEFINITION_XML = `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<Archive name="Root">
  <items count="1"><item name="ArchiveVersion" type_name="gh_version" type_code="80"><Major>0</Major><Minor>2</Minor><Revision>2</Revision></item></items>
  <chunks count="1">
    <chunk name="Definition">
      <items count="1"><item name="plugin_version" type_name="gh_version" type_code="80"><Major>0</Major><Minor>9</Minor><Revision>76</Revision></item></items>
      <chunks count="4">
        <chunk name="DefinitionProperties"><items count="2"><item name="Name" type_name="gh_string" type_code="10">Demo.ghx</item><item name="Description" type_name="gh_string" type_code="10"></item></items><chunks count="0" /></chunk>
        <chunk name="GHALibraries"><items count="1"><item name="Count" type_name="gh_int32" type_code="3">1</item></items><chunks count="1"><chunk name="Library" index="0"><items count="4"><item name="Name" type_name="gh_string" type_code="10">Kangaroo2 Components</item><item name="Id" type_name="gh_guid" type_code="9">9c8808bc-ddee-45ca-8c66-05ca3cf4d394</item><item name="Version" type_name="gh_string" type_code="10">2.0.0</item><item name="Author" type_name="gh_string" type_code="10">Daniel</item></items><chunks count="0" /></chunk></chunks></chunk>
        <chunk name="DefinitionObjects">
          <items count="1"><item name="ObjectCount" type_name="gh_int32" type_code="3">4</item></items>
          <chunks count="4">
            <chunk name="Object" index="0"><items count="2"><item name="GUID" type_name="gh_guid" type_code="9">57da07bd-ecab-415d-9d86-af36d7073abc</item><item name="Name" type_name="gh_string" type_code="10">Number Slider</item></items><chunks count="1"><chunk name="Container"><items count="3"><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa1-0000-4000-8000-000000000001</item><item name="Name" type_name="gh_string" type_code="10">Number Slider</item><item name="NickName" type_name="gh_string" type_code="10">Speed</item></items><chunks count="2"><chunk name="Attributes"><items count="1"><item name="Pivot" type_name="gh_drawing_pointf" type_code="31"><X>10</X><Y>20</Y></item></items><chunks count="0" /></chunk><chunk name="Slider"><items count="5"><item name="Min" type_name="gh_double" type_code="6">0</item><item name="Max" type_name="gh_double" type_code="6">10</item><item name="Value" type_name="gh_double" type_code="6">4</item><item name="Digits" type_name="gh_int32" type_code="3">0</item><item name="Interval" type_name="gh_int32" type_code="3">1</item></items><chunks count="0" /></chunk></chunks></chunk></chunks></chunk>
            <chunk name="Object" index="1"><items count="2"><item name="GUID" type_name="gh_guid" type_code="9">59daf374-bc21-4a5e-8282-5504fb7ae9ae</item><item name="Name" type_name="gh_string" type_code="10">Addition</item></items><chunks count="1"><chunk name="Container"><items count="5"><item name="Hidden" type_name="gh_bool" type_code="1">true</item><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000002</item><item name="Name" type_name="gh_string" type_code="10">Addition</item><item name="NickName" type_name="gh_string" type_code="10">+</item><item name="Description" type_name="gh_string" type_code="10">Add two numbers</item></items><chunks count="3"><chunk name="Attributes"><items count="1"><item name="Pivot" type_name="gh_drawing_pointf" type_code="31"><X>100</X><Y>20</Y></item></items><chunks count="0" /></chunk><chunk name="param_input" index="0"><items count="5"><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000022</item><item name="Name" type_name="gh_string" type_code="10">A</item><item name="NickName" type_name="gh_string" type_code="10">A</item><item name="Source" index="0" type_name="gh_guid" type_code="9">aaaaaaa1-0000-4000-8000-000000000001</item><item name="SourceCount" type_name="gh_int32" type_code="3">1</item></items><chunks count="0" /></chunk><chunk name="param_output" index="0"><items count="7"><item name="Access" type_name="gh_int32" type_code="3">0</item><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000012</item><item name="Mapping" type_name="gh_int32" type_code="3">1</item><item name="Name" type_name="gh_string" type_code="10">Result</item><item name="NickName" type_name="gh_string" type_code="10">R</item><item name="SimplifyData" type_name="gh_bool" type_code="1">true</item><item name="SourceCount" type_name="gh_int32" type_code="3">0</item></items><chunks count="0" /></chunk></chunks></chunk></chunks></chunk>
            <chunk name="Object" index="2"><items count="2"><item name="GUID" type_name="gh_guid" type_code="9">2e78987b-9dfb-42a2-8b76-3941ea5f2ccd</item><item name="Name" type_name="gh_string" type_code="10">Panel</item></items><chunks count="1"><chunk name="Container"><items count="6"><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaa3-0000-4000-8000-000000000003</item><item name="Name" type_name="gh_string" type_code="10">Panel</item><item name="NickName" type_name="gh_string" type_code="10">Out</item><item name="Source" type_name="gh_guid" type_code="9">aaaaaaa2-0000-4000-8000-000000000012</item><item name="UserText" type_name="gh_string" type_code="10">hello
world &amp; more</item><item name="Hidden" type_name="gh_bool" type_code="1">false</item></items><chunks count="0" /></chunk></chunks></chunk>
            <chunk name="Object" index="3"><items count="2"><item name="GUID" type_name="gh_guid" type_code="9">cccccccc-0000-4000-8000-00000000000c</item><item name="Name" type_name="gh_string" type_code="10">Mystery Tool</item></items><chunks count="1"><chunk name="Container"><items count="2"><item name="InstanceGuid" type_name="gh_guid" type_code="9">aaaaaaab-0000-4000-8000-00000000000b</item><item name="Name" type_name="gh_string" type_code="10">Mystery Tool</item></items><chunks count="0" /></chunk></chunks></chunk>
          </chunks>
        </chunk>
      </chunks>
    </chunk>
  </chunks>
</Archive>
`;
compare(enc(DEFINITION_XML), "Demo.ghx");
compare(enc(DEFINITION_XML.replace("</Archive>", "</Archiv>")), "Demo.ghx");
compare(enc(`<Archive name="Root"><chunks count="1"><chunk name="Definition"></chunk></chunks></Archive>`), "bare");
compare(enc(`   \n<Archive name="Root"><chunks count="1"><chunk name="Definition"></chunk></chunks></Archive>`), "w");
compare(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), "x");
compare(new Uint8Array(0), "x");
finish(`the definition.check.ts's .ghx and its breaks read the same (${compared})`);

// ---- made-up definitions -----------------------------------------------------------------------------------------

let seed = 1208;
const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rnd() < p;

const TYPE_NAMES = [
  "Panel", "Number Slider", "Boolean Toggle", "Button", "Value List", "Colour Swatch", "Scribble", "Relay", "Cluster", "Group", "GhPython Script", "C# Script", "VB.NET Script",
  "Merge", "Addition", "Expression", "Point", "constructor", "__proto__", "toString", "Script", "Vector Script", "",
];
const LABELS = ["number", "Coordinate", "Interval", "string", "null_string", "ON_Data", "RefID", "diffuse", "ambient", "emission", "specular", "color", "Plane", "Line", "Size", "Integer", "constructor", "__proto__", "hasOwnProperty", "Other"];
const PATHS = ["{0}", "{0;1}", "{ 0 ; 1 }", "", "{x}", "{0;;1}", "{1.5}", "{-1}", "0", "{}", "{NaN}", "{0;1;2;3}"];
const STRINGS = ["", "Rodeo", "a & b", "<tag>", "line\nbreak", "\r\n", "  pad  ", "é 😀", "&amp;", "&#65;", "]]>", "", "xy", "{0;1}", "NaN", "true", "constructor", "__proto__", "1.5", "2.0.0", "Kangaroo2 Components, Version=2.0.0.0", "&nope;"];
const CODES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 30, 31, 32, 33, 34, 35, 36, 37, 50, 51, 52, 60, 61, 70, 72, 80];

function guid(): string {
  const h = (n: number): string => Array.from({ length: n }, () => int(16).toString(16)).join("");
  return `${h(8)}-${h(4)}-4${h(3)}-8${h(3)}-${h(12)}`;
}

/** A value that matches its type code (for trees that must read as written). */
function valueFor(code: number): GhItem["value"] {
  switch (code) {
    case 1:
      return chance(0.5);
    case 2:
      return int(256);
    case 3:
      return int(4000) - 2000;
    case 4:
      return pick(["-9007199254740993", "0", "123456789012345678", "-1"]);
    case 5:
      return Math.fround(rnd() * 200 - 100);
    case 6:
      return pick([0, -0.5, 0.1, 1e300, rnd() * 100, 3]);
    case 7:
      return pick(["50.00", "-1234.5", "0.005", "7", "-0.0"]);
    case 8:
      return pick(["637374490990396611", "0", "12"]);
    case 9:
      return guid();
    case 10:
      return pick(STRINGS);
    case 20:
    case 37:
      return Uint8Array.from({ length: int(12) }, () => int(256));
    case 36:
      return { A: int(256), R: int(256), G: int(256), B: int(256) };
    case 80:
      return { Major: int(3), Minor: int(10), Revision: int(100) };
    default: {
      const fields = COMPOSITE_FIELDS[code] ?? [];
      const out: Record<string, number> = {};
      for (const f of fields) out[f] = code === 31 || code === 33 || code === 35 ? Math.fround(rnd() * 10 - 5) : code === 30 || code === 32 || code === 34 ? int(500) - 100 : rnd() * 20 - 10;
      return out;
    }
  }
}

/** A typed item with a valid value. */
function randomItem(name: string, index: number | null = null): GhItem {
  const code = pick(CODES);
  return it(name, code, valueFor(code), index);
}

/** A parameter's chunk: its ports, sources and persistent values. */
function paramChunk(name: string, index: number, ids: string[]): GhChunk {
  const items: GhItem[] = [it("InstanceGuid", 9, guid()), it("Name", 10, pick(STRINGS.slice(0, 8))), it("NickName", 10, pick(STRINGS.slice(0, 8))), it("Access", 3, pick([0, 1, 2, 0]))];
  if (chance(0.4)) items.push(it("Mapping", 3, pick([0, 1, 2, 3, 4])));
  if (chance(0.3)) items.push(it("SimplifyData", 1, chance(0.5)));
  if (chance(0.3)) items.push(it("InternalExpression", 10, pick(["", "x*2", "&lt;"])));
  if (chance(0.2)) items.push(it("Access", 10, "list"));
  items.push(it("SourceCount", 3, 0));
  const nsrc = int(3);
  for (let s = 0; s < nsrc; s++) items.push(it("Source", 9, chance(0.9) ? pick(ids) : pick(["", "x", "1"]), chance(0.8) ? s : null));
  const chunks: GhChunk[] = [];
  if (chance(0.4)) {
    const branches: GhChunk[] = [];
    for (let b = 0; b < 1 + int(2); b++) {
      const values: GhChunk[] = [];
      for (let j = 0; j < int(4); j++) {
        const label = pick(LABELS);
        const code = label === "number" ? 3 : pick(CODES);
        values.push(ch("Item", [it(label, code, valueFor(code))], [], j));
      }
      branches.push(ch("Branch", [it("Count", 3, values.length), it("Path", 10, pick(PATHS))], values, b));
    }
    chunks.push(ch("PersistentData", [it("Count", 3, branches.length)], branches));
  }
  return ch(name, items, chunks, index);
}

/** A definition's objects, ports and the rest, under a Definition chunk. */
function definitionChunk(nObj: number, depth: number): GhChunk {
  const ids = Array.from({ length: nObj }, () => guid());
  const objects: GhChunk[] = [];
  const order = Array.from({ length: nObj }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  for (let i = 0; i < nObj; i++) {
    const typeName = pick(TYPE_NAMES);
    const cItems: GhItem[] = [it("InstanceGuid", 9, ids[i]!), it("Name", 10, typeName), it("NickName", 10, pick(STRINGS))];
    if (chance(0.3)) cItems.push(it("Hidden", 1, chance(0.5)));
    if (chance(0.2)) cItems.push(it("Enabled", 1, chance(0.5)));
    if (chance(0.2)) cItems.push(it("Expression", 10, pick(["", "x+1", "a&lt;b"])));
    if (chance(0.2)) cItems.push(it("CodeInput", 10, pick(["import Rhino\na = x * 2\nout = a", "", "print(1)"])));
    if (chance(0.15)) cItems.push(it("ScriptSource", 10, pick(["using System;", ""])));
    if (chance(0.2)) cItems.push(it("ToggleValue", 1, chance(0.5)));
    if (chance(0.2)) cItems.push(it("SwatchColor", 36, valueFor(36)));
    if (chance(0.2)) cItems.push(it("Colour", 36, valueFor(36)));
    if (chance(0.2)) cItems.push(it("UserText", 10, pick(STRINGS)));
    if (chance(0.15)) cItems.push(it("Text", 10, pick(STRINGS)));
    if (chance(0.3)) {
      const nid = 1 + int(3);
      for (let k = 0; k < nid; k++) cItems.push(it("ID", 9, pick(ids), k));
      cItems.push(it("ID_Count", 3, nid));
    }
    if (chance(0.15)) {
      const doc = depth < 2 && chance(0.5) ? gh(ch("Document", [], definitionChunk(1 + int(3), depth + 1).chunks), chance(0.5)) : enc(pick(["junk", "", "\x00\x01"]));
      cItems.push(it("ClusterDocument", 20, doc));
    }
    if (chance(0.3)) cItems.push(it("Source", 9, pick(ids)));
    if (chance(0.1)) cItems.push(it("Source", 10, pick(["", "junk"])));
    if (chance(0.1)) cItems.push(it("Source", 3, int(5)));
    if (chance(0.1)) cItems.push(randomItem(pick(["Name", "Other", "constructor", "__proto__"])));
    const cChunks: GhChunk[] = [];
    if (chance(0.6)) cChunks.push(ch("Attributes", chance(0.9) ? [it("Pivot", 31, { X: int(900), Y: int(900) })] : [], []));
    if (chance(0.4)) cChunks.push(ch("Slider", [it("Min", 6, 0), it("Max", 6, int(200)), it("Value", 6, rnd() * 10), it("Digits", 3, pick([0, 0, 2, 3])), it("Interval", 3, 1)]));
    if (chance(0.2)) cChunks.push(ch("PanelProperties", [it("Multiline", 1, chance(0.5))]));
    for (let k = int(3); k > 0; k--) cChunks.push(ch("ListItem", [it("Expression", 10, pick(['"low"', "1"])), it("Name", 10, pick(["Low", "High"])), it("Selected", 1, chance(0.5))], [], k - 1));
    for (let k = int(3); k > 0; k--) cChunks.push(paramChunk("param_input", k - 1, ids));
    for (let k = int(2); k > 0; k--) cChunks.push(paramChunk("param_output", k - 1, ids));
    if (chance(0.15)) cChunks.push(ch("ParameterData", [], [paramChunk("InputParam", 0, ids), paramChunk("OutputParam", 0, ids)]));
    if (chance(0.3)) cChunks.push(ch("PersistentData", [it("Count", 3, 1)], [ch("Branch", [it("Count", 3, 1), it("Path", 10, pick(PATHS))], [ch("Item", [it(pick(LABELS), 3, 5)], [], 0)], 0)]));
    if (chance(0.1)) cChunks.push(ch("ScriptSource", [], []));
    const container = ch("Container", cItems, cChunks);
    const objItems: GhItem[] = [it("GUID", 9, pick([guid(), "57da07bd-ecab-415d-9d86-af36d7073abc", "59daf374-bc21-4a5e-8282-5504fb7ae9ae", "9f5e4bb6-b0e3-4b26-a35c-cb4e1b1d2a10"])), it("Name", 10, typeName)];
    objects.push(ch("Object", objItems, [container], chance(0.9) ? order[i]! : null));
  }
  const libs: GhChunk[] = [];
  for (let k = int(3); k > 0; k--)
    libs.push(ch("Library", [it("Name", 10, pick(["Kangaroo2 Components", ""])), it("AssemblyFullName", 10, "Kangaroo2, Version=2.0.0.0, Culture=neutral"), it("Id", 9, guid()), it("Version", 10, pick(["2.0.0", ""])), it("AssemblyVersion", 10, "1.2"), it("Author", 10, pick(["Daniel", ""]))], [], k - 1));
  const kids: GhChunk[] = [ch("DefinitionObjects", [it("ObjectCount", 3, nObj)], objects)];
  if (chance(0.7)) kids.push(ch("GHALibraries", [it("Count", 3, libs.length)], libs));
  if (chance(0.5)) kids.push(ch("DefinitionProperties", [it("Name", 10, "Demo.gh")]));
  const dItems: GhItem[] = chance(0.8) ? [it("plugin_version", 80, valueFor(80))] : [];
  return ch("Definition", dItems, kids);
}

/** A whole file: the Root archive around a definition. */
function randomFile(): GhChunk {
  return ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [definitionChunk(1 + int(12), 0)]);
}

/** A chaotic archive: any code, a name the reader does not expect, values of any shape. */
function chaosChunk(depth: number): GhChunk {
  const items: GhItem[] = [];
  for (let k = int(5); k > 0; k--) {
    const code = chance(0.85) ? pick(CODES) : pick([0, -1, 999, 40, 81]);
    const value: GhItem["value"] = chance(0.8) ? valueFor(code) : pick([true, 7, "x", "", Uint8Array.from([1, 2])]);
    items.push(it(pick(["Source", "Name", "Expression", "constructor", "__proto__", "Pivot", "ID", "Min", "index"]), code, value, chance(0.2) ? int(3) - 1 : null));
  }
  const chunks: GhChunk[] = [];
  if (depth < 4) for (let k = int(3); k > 0; k--) chunks.push(chaosChunk(depth + 1));
  return ch(pick(["Definition", "Object", "Container", "param_input", "Item", "Slider", "Branch", "x", "constructor"]), items, chunks, chance(0.3) ? int(4) : null);
}

const DEFS = Number(process.env.GH_WASM_DEFS ?? 700);
for (let k = 0; k < DEFS; k++) {
  const root = randomFile();
  compare(gh(root, chance(0.5)), "model");
  compare(enc(ghxOf(root)), "model.ghx");
}
finish(`${DEFS} made-up definitions, in both forms, read the same (${compared})`);

for (let k = 0; k < DEFS; k++) {
  const root = ch("Root", [], [chaosChunk(0)]);
  compare(gh(root, chance(0.5)), "chaos");
  compare(enc(ghxOf(root)), "chaos.ghx");
  // random bytes as a .gh body and as a whole file
  compare(Uint8Array.from({ length: int(60) }, () => int(256)), "noise");
  compare(rawDeflate(Uint8Array.from({ length: int(90) }, () => int(256)), chance(0.5)), "noise.gh");
}
finish(`${DEFS} chaotic archives, and random bytes, read the same (${compared})`);

// ---- the same files cut short and scrambled -------------------------------------------------------------------------

const SCRAMBLE = ["<", ">", "&", '"', "'", "/", "=", ";", "#", "x", "0", "9", " ", "\n", "﻿", " ", "-", "&amp;", "&nope;", "&constructor;", "&#x110000;", "&#-5;", "&#xD800;", "<!--", "]]>", "<item", "</items>"];
function scrambleText(text: string): string {
  const r = int(5);
  if (r === 0) return text.slice(0, int(text.length + 1));
  if (r === 1) {
    const i = int(text.length + 1);
    return text.slice(0, i) + text.slice(i + 1);
  }
  if (r === 2) {
    const i = int(text.length + 1);
    return text.slice(0, i) + pick(SCRAMBLE) + text.slice(i);
  }
  if (r === 3) {
    const at = text.indexOf("</", int(text.length));
    return at < 0 ? text : text.slice(0, at) + text.slice(at + 2);
  }
  const i = int(text.length + 1);
  return text.slice(0, i) + text.slice(i, i + int(40));
}
function scrambleBytes(b: Uint8Array): Uint8Array {
  const r = int(3);
  if (r === 0) return b.slice(0, int(b.length + 1));
  const out = b.slice();
  for (let k = 1 + int(3); k > 0 && out.length; k--) out[int(out.length)] = int(256);
  return r === 1 ? out : out.slice(0, Math.max(0, out.length - int(5)));
}

const CUT = Number(process.env.GH_WASM_CUT ?? 900);
for (let k = 0; k < CUT; k++) {
  const root = randomFile();
  const body = ghBody(root);
  compare(scrambleBytes(gh(root, chance(0.5))), "cut.gh");
  compare(scrambleBytes(rawDeflate(body, chance(0.5))), "cut.gh2");
  compare(enc(scrambleText(ghxOf(root))), "cut.ghx");
  compare(scrambleBytes(enc(ghxOf(root))), "cut.ghx bytes");
  // a BOM or white space in front, and UTF-16 text
  compare(enc(`﻿${ghxOf(root)}`), "bom.ghx");
  compare(enc(`  \n\t${ghxOf(root)}`), "space.ghx");
  if (k % 4 === 0) {
    const t = ghxOf(root);
    const u16 = new Uint8Array(2 + t.length * 2);
    u16.set([0xff, 0xfe]);
    for (let i = 0; i < t.length; i++) {
      u16[2 + 2 * i] = t.charCodeAt(i) & 0xff;
      u16[3 + 2 * i] = t.charCodeAt(i) >> 8;
    }
    compare(u16, "utf16.ghx");
  }
}
finish(`${CUT} definitions cut short and scrambled, in both forms, read the same (${compared})`);

// ---- one big definition, both forms, timed alone -----------------------------------------------------------------------

/** A definition of `n` objects: an addition, a slider, a panel and a relay in turn, each wired to the one before. */
function bigDefinition(n: number): GhChunk {
  const ids = Array.from({ length: n }, (_, i) => `${(i + 1).toString(16).padStart(8, "0")}-0000-4000-8000-${(i + 1).toString(16).padStart(12, "0")}`);
  const objects: GhChunk[] = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 4;
    const typeName = kind === 0 ? "Addition" : kind === 1 ? "Number Slider" : kind === 2 ? "Panel" : "Relay";
    const cItems: GhItem[] = [it("InstanceGuid", 9, ids[i]!), it("Name", 10, typeName), it("NickName", 10, `N${i}`)];
    const cChunks: GhChunk[] = [ch("Attributes", [it("Pivot", 31, { X: (i % 100) * 40, Y: Math.floor(i / 100) * 40 })])];
    if (kind === 0) {
      for (let p = 0; p < 2; p++) cChunks.push(ch("param_input", [it("InstanceGuid", 9, guid()), it("Name", 10, `in${p}`), it("NickName", 10, `i${p}`), it("Source", 9, ids[Math.max(0, i - 1 - p)]!, 0), it("Access", 3, p)], [], p));
      cChunks.push(ch("param_output", [it("InstanceGuid", 9, guid()), it("Name", 10, "Result"), it("NickName", 10, "R"), it("Mapping", 3, 0)], [], 0));
    } else if (kind === 1) {
      cChunks.push(ch("Slider", [it("Min", 6, 0), it("Max", 6, 100), it("Value", 6, i % 7), it("Digits", 3, 0)]));
    } else if (kind === 2) {
      cItems.push(it("Source", 9, ids[i - 1]!), it("UserText", 10, `value ${i} & more`));
    } else {
      cItems.push(it("Source", 9, ids[i - 1]!));
    }
    objects.push(ch("Object", [it("GUID", 9, guid()), it("Name", 10, typeName)], [ch("Container", cItems, cChunks)], i));
  }
  return ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [ch("Definition", [it("plugin_version", 80, { Major: 1, Minor: 0, Revision: 7 })], [ch("DefinitionObjects", [it("ObjectCount", 3, n)], objects)])]);
}

/** A model as text, with the values JSON cannot tell apart (undefined, NaN, -0, bytes) written apart. */
function fingerprint(x: unknown): string {
  return JSON.stringify(x, (_k, v) => {
    if (v === undefined) return "\u0000undef";
    if (typeof v === "number") return Object.is(v, -0) ? "\u0000-0" : Number.isNaN(v) ? "\u0000NaN" : v;
    if (v instanceof Uint8Array) return `\u0000bytes:${Array.from(v).join(",")}`;
    return v;
  });
}

{
  const N = Number(process.env.GH_WASM_BIG ?? 20000);
  const root = bigDefinition(N);
  const xml = enc(ghxOf(root));
  const gz = gh(root, false);
  console.log(`  the big definition: ${N.toLocaleString("en")} objects, the .ghx ${(xml.length / 1e6).toFixed(1)} MB, the .gh ${(gz.length / 1e6).toFixed(1)} MB`);

  const timed = (_label: string, f: () => unknown): { ms: number; fp: string } => {
    const t = performance.now();
    const out = f();
    const ms = performance.now() - t;
    return { ms, fp: fingerprint(out) };
  };
  for (const [label, file] of [
    ["ghx", xml],
    ["gh", gz],
  ] as const) {
    // each side is timed alone: its graph is kept only as text while the other runs
    const ts = timed(`${label} ts`, () => readGrasshopperTs(file, "big"));
    const rs = timed(`${label} wasm`, () => wasm.strict(0, [file, "big"]));
    check(ts.fp === rs.fp, `the ${label} definition of ${N.toLocaleString("en")} objects reads the same: TypeScript ${ts.ms.toFixed(0)} ms, grasshopper.wasm ${rs.ms.toFixed(0)} ms`);
  }
}

// ---- deep nesting: past the module's limit it panics, and the routed read gives the TypeScript's result ---------------

const le32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255];
const name7 = (s: string): number[] => {
  const b = enc(s);
  return [b.length, ...b];
};
const concatBytes = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A .ghx file of `d` chunks nested in chunks, the leaf under them. */
function nestedGhx(d: number): Uint8Array {
  const open = '<chunk name="c"><items count="0"></items><chunks count="1">';
  return enc(`<?xml version="1.0"?><Archive name="Root"><items count="0"></items><chunks count="1">${open.repeat(d)}<chunk name="leaf"><items count="0"></items><chunks count="0"></chunks></chunk>${"</chunks></chunk>".repeat(d)}</chunks></Archive>`);
}

/** A .gh file of `d` chunks nested in chunks, the leaf under them. */
function nestedGh(d: number): Uint8Array {
  const body: number[] = [];
  for (let k = 0; k < d; k++) body.push(...name7("c"), ...le32(-1), ...le32(0), ...le32(1));
  body.push(...name7("leaf"), ...le32(-1), ...le32(0), ...le32(0));
  return rawStored(Uint8Array.from(body));
}

/** A .gh file whose Cluster object carries the next level as its ClusterDocument, `d` clusters deep. */
function nestedCluster(d: number): Uint8Array {
  let inner = rawStored(Uint8Array.from([...name7("Document"), ...le32(-1), ...le32(0), ...le32(1), ...name7("DefinitionObjects"), ...le32(-1), ...le32(1), ...le32(0), ...name7("ObjectCount"), ...le32(-1), ...le32(3), ...le32(0)]));
  const prefix = Uint8Array.from([
    ...name7("Document"), ...le32(-1), ...le32(0), ...le32(1),
    ...name7("DefinitionObjects"), ...le32(-1), ...le32(1), ...le32(1), ...name7("ObjectCount"), ...le32(-1), ...le32(3), ...le32(1),
    ...name7("Object"), ...le32(-1), ...le32(1), ...le32(1), ...name7("Name"), ...le32(-1), ...le32(10), ...name7("Cluster"),
    ...name7("Container"), ...le32(-1), ...le32(1), ...le32(0), ...name7("ClusterDocument"), ...le32(-1), ...le32(20),
  ]);
  for (let k = 1; k <= d; k++) inner = rawStored(concatBytes([prefix, Uint8Array.from(le32(inner.length)), inner]));
  return inner;
}

{
  const deep: [string, Uint8Array][] = [
    ["ghx 300", nestedGhx(300)],
    ["ghx 5000", nestedGhx(5000)],
    ["ghx 100000", nestedGhx(100000)],
    ["gh 300", nestedGh(300)],
    ["gh 5000", nestedGh(5000)],
    ["gh 100000", nestedGh(100000)],
    ["clusters 300", nestedCluster(300)],
    ["clusters 5000", nestedCluster(5000)],
  ];
  let bad = "";
  for (const [label, file] of deep) {
    // a module that panicked is started again in the background: give it a turn before the next case
    await new Promise((r) => setTimeout(r, 40));
    const d = routedAgrees(file, "x");
    compared++;
    if (d && !bad) bad = `${label}: ${d}`;
  }
  firstDiff = bad;
  finish("deep nesting (300, 5,000 and 100,000 chunks, clusters 300 and 5,000 deep) reads as the TypeScript does");
}

// ---- routing: index.ts's readGrasshopper gives read.ts's graph, with the module and without it -----------------------

const sampleA = enc(ghxOf(randomFile()));
const sampleB = gh(randomFile(), true);
const broken = enc(DEFINITION_XML.replace("</Archive>", "</Archiv>"));
const damaged = gh(randomFile(), true).slice(0, 20);
function routedAgrees(file: Uint8Array, name: string): string {
  let routed: unknown;
  let ts: unknown;
  try {
    routed = readGrasshopper(file, name);
  } catch (e) {
    routed = e;
  }
  try {
    ts = readGrasshopperTs(file, name);
  } catch (e) {
    ts = e;
  }
  if (routed instanceof Error || ts instanceof Error) {
    if (!(routed instanceof Error) || !(ts instanceof Error)) return "only one throws";
    if (routed.constructor !== ts.constructor || routed.name !== ts.name || routed.message !== ts.message) return `${routed.name} vs ${ts.name}: ${routed.message}`;
    return "";
  }
  return differ(routed, ts);
}
{
  const ok = [sampleA, sampleB, enc(DEFINITION_XML)].every((f) => routedAgrees(f, "x") === "");
  check(ok, "with the module, readGrasshopper gives read.ts's graph and read.ts's error, class and message");
  let damagedIsFormat = false;
  try {
    readGrasshopper(damaged, "x");
  } catch (e) {
    damagedIsFormat = e instanceof GhFormatError;
  }
  check(damagedIsFormat && routedAgrees(broken, "x") === "" && routedAgrees(damaged, "x") === "", "a damaged file throws a GhFormatError from the module too, with the same message");
}
await wasm.use(null);
check(wasm.call(0, [enc(DEFINITION_XML), "x"]) === NO_WASM, "with no module, the module gives NO_WASM");
check(routedAgrees(sampleA, "x") === "" && routedAgrees(sampleB, "x") === "" && routedAgrees(enc(DEFINITION_XML), "x") === "", "with no module, readGrasshopper is read.ts's");

// ---- sameChunk (operation 1) on made-up archive trees, and on a parsed .gh (archive.rs's same_chunk, archive.ts's sameChunkTs)
{
  await wasm.use(bytes);
  let s = 0x2c1f;
  const rnd = (): number => {
    // mulberry32
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const value = (): GhItemValue => {
    const k = rnd();
    if (k < 0.2) return rnd() < 0.5;
    if (k < 0.45) return pick([0, -0, 1, 2.5, NaN, Infinity, -1e300, 3]);
    if (k < 0.6) return pick(["", "a", "b", "ab", "é", "x"]);
    if (k < 0.75) return new Uint8Array(Array.from({ length: Math.floor(rnd() * 4) }, () => Math.floor(rnd() * 3)));
    const o: Record<string, number> = {};
    for (const key of rnd() < 0.5 ? ["X", "Y"] : ["X", "Y", "W", "H"]) o[key] = rnd() < 0.05 ? NaN : pick([0, 1, -0, 2]);
    return o;
  };
  const tree = (depth: number): GhChunk => ({
    name: pick(["Root", "A", "B"]),
    index: pick([null, -1, 0, 1, 2]),
    items: Array.from({ length: Math.floor(rnd() * 4) }, () => ({ name: pick(["p", "q", "r"]), index: pick([null, 0, 1]), code: pick([1, 3, 6, 10, 30, 50]), value: value() })),
    chunks: depth > 0 ? Array.from({ length: Math.floor(rnd() * 3) }, () => tree(depth - 1)) : [],
  });
  const copyValue = (v: GhItemValue): GhItemValue => (v instanceof Uint8Array ? new Uint8Array(v) : typeof v === "object" ? { ...v } : v);
  const clone = (c: GhChunk): GhChunk => ({ name: c.name, index: c.index, items: c.items.map((i) => ({ ...i, value: copyValue(i.value) })), chunks: c.chunks.map(clone) });
  /** one change somewhere in the tree: a name, an index, a code, a value, an item or a chunk gone or added */
  const mutate = (c: GhChunk): void => {
    const k = rnd();
    if (k < 0.1) c.name = c.name + "!";
    else if (k < 0.2) c.index = c.index === 1 ? 2 : 1;
    else if (k < 0.35 && c.items.length) c.items[Math.floor(rnd() * c.items.length)]!.code += 1;
    else if (k < 0.5 && c.items.length) c.items[Math.floor(rnd() * c.items.length)]!.value = value();
    else if (k < 0.6 && c.items.length) c.items.pop();
    else if (k < 0.7 && c.chunks.length) mutate(c.chunks[Math.floor(rnd() * c.chunks.length)]!);
    else if (k < 0.8) c.chunks.push(tree(0));
    else if (c.items.length) c.items[0]!.index = c.items[0]!.index === 0 ? null : 0;
    else c.chunks.pop();
  };
  let equal = 0;
  let mismatches = 0;
  const pairs = 4000;
  for (let i = 0; i < pairs; i++) {
    const a = tree(3);
    const b = rnd() < 0.5 ? clone(a) : tree(3);
    if (rnd() < 0.5) mutate(b);
    const t = sameChunkTs(a, b);
    if (wasm.strict(1, [a, b]) !== t) mismatches++;
    if (t) equal++;
  }
  // a parsed .gh against its copy, and against a different file's tree
  const parsed = parseGh(sampleB);
  const other = clone(parsed);
  mutate(other);
  const parsedOk = wasm.strict(1, [parsed, clone(parsed)]) === sameChunkTs(parsed, clone(parsed)) && wasm.strict(1, [parsed, other]) === sameChunkTs(parsed, other);
  check(mismatches === 0 && parsedOk && wasm.inUse(), `sameChunk: ${pairs} made-up pairs (${equal} equal, the rest with one change or a new tree), a parsed .gh and its copy: the module as sameChunkTs (${mismatches} mismatches)`);
  await wasm.use(null);
}

console.log(`\n${compared.toLocaleString("en")} files compared, ${mismatches} mismatched`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
