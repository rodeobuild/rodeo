// Checks the binary reader (gh.ts) with .gh byte arrays built by a small writer that lives in this
// file (it mirrors the layout gh.ts reads, which was worked out from the corpus files). The writer
// uses the repo's DEFLATE (export/flate.ts) and the reader inflates with the same module.
// Run from web/:
//   npx tsx packages/grasshopper/src/gh.check.ts

import { deflate } from "@rodeo.build/codecs";
import { COMPOSITE_FIELDS, GhFormatError, decimalText, guidText, sameChunk, type GhChunk, type GhItem, type GhItemValue } from "./archive.ts";
import { parseGh } from "./gh.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}

// --- the check-only writer --------------------------------------------------------------------

class W {
  readonly parts: number[] = [];
  private push(...bytes: number[]): void {
    for (const b of bytes) this.parts.push(b & 0xff);
  }
  u8(v: number): void {
    this.push(v);
  }
  i32(v: number): void {
    const b = new DataView(new ArrayBuffer(4));
    b.setInt32(0, v, true);
    this.push(...new Uint8Array(b.buffer));
  }
  i64(v: bigint): void {
    const b = new DataView(new ArrayBuffer(8));
    b.setBigInt64(0, v, true);
    this.push(...new Uint8Array(b.buffer));
  }
  f32(v: number): void {
    const b = new DataView(new ArrayBuffer(4));
    b.setFloat32(0, v, true);
    this.push(...new Uint8Array(b.buffer));
  }
  f64(v: number): void {
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, v, true);
    this.push(...new Uint8Array(b.buffer));
  }
  raw(bytes: Uint8Array): void {
    this.push(...bytes);
  }
  /** a .NET string: 7-bit encoded UTF-8 byte length, then the UTF-8 bytes */
  str(s: string): void {
    const bytes = new TextEncoder().encode(s);
    let n = bytes.length;
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      this.push(b);
    } while (n);
    this.raw(bytes);
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

/** The 16 bytes of a .NET Guid for hyphenated text (the first three fields little-endian). */
function guidBytes(text: string): Uint8Array {
  const hex = text.replace(/-/g, "");
  const b = Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16));
  return Uint8Array.from([b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], ...b.slice(8)]);
}

/** A value in its binary form, by type code. The value is the one archive.ts holds. */
function writeValue(w: W, code: number, v: unknown): void {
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
      w.i64(BigInt(v as string));
      return;
    case 5:
      w.f32(v as number);
      return;
    case 6:
      w.f64(v as number);
      return;
    case 7: {
      // decimal "50.00": scale 2, magnitude 5000
      const text = v as string;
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
      w.raw(guidBytes(v as string));
      return;
    case 10:
      w.str(v as string);
      return;
    case 20:
    case 37: {
      const b = v as Uint8Array;
      w.i32(b.length);
      w.raw(b);
      return;
    }
    case 36:
      // a little-endian ARGB int32: B, G, R, A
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
      const fields = COMPOSITE_FIELDS[code];
      if (!fields) throw new Error(`writer: no layout for code ${code}`);
      for (const f of fields) {
        if (code === 31 || code === 33 || code === 35) w.f32(r[f]);
        else if (code === 30 || code === 32 || code === 34) w.i32(r[f]);
        else w.f64(r[f]);
      }
    }
  }
}

function writeChunk(w: W, c: GhChunk): void {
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

/** A whole .gh file: the chunk tree, written and DEFLATE-compressed as a raw stream. */
function gh(root: GhChunk): Uint8Array {
  const w = new W();
  writeChunk(w, root);
  return rawDeflate(w.bytes());
}

/** Raw DEFLATE from the repo's zlib writer (its two-byte header and four-byte checksum are cut). */
function rawDeflate(data: Uint8Array): Uint8Array {
  const z = deflate(data);
  return z.slice(2, z.length - 4);
}

// --- helpers for building trees ---------------------------------------------------------------

const it = (name: string, code: number, value: GhItem["value"], index: number | null = null): GhItem => ({ name, code, value, index });
const ch = (name: string, items: GhItem[], chunks: GhChunk[] = [], index: number | null = null): GhChunk => ({ name, index, items, chunks });

/** The error message of a call that should throw a GhFormatError, or a marker. */
function errorOf(fn: () => unknown): string | null {
  try {
    fn();
  } catch (e) {
    return e instanceof GhFormatError ? e.message : `NOT A GhFormatError: ${(e as Error).message}`;
  }
  return null;
}

const bytesOf = (...xs: number[]) => Uint8Array.from(xs);

// --- one of every item type -------------------------------------------------------------------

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
  it("bytearray", 20, bytesOf(1, 2, 3, 250)),
  it("drawing point", 30, { X: 10, Y: -4 }),
  it("drawing pointf", 31, { X: Math.fround(1.25), Y: Math.fround(-2.5) }),
  it("drawing size", 32, { W: 741, H: 719 }),
  it("drawing sizef", 33, { W: Math.fround(3), H: Math.fround(4.5) }),
  it("drawing rectangle", 34, { X: 4, Y: 4, W: 190, H: 50 }),
  it("drawing rectanglef", 35, { X: Math.fround(98), Y: Math.fround(191), W: Math.fround(202), H: Math.fround(20) }),
  it("colour", 36, { A: 100, R: 150, G: 0, B: 7 }),
  it("bitmap", 37, bytesOf(0x89, 0x50, 0x4e, 0x47)),
  it("point2d", 50, { X: 1.5, Y: -2 }),
  it("point3d", 51, { X: 0, Y: 0, Z: 3.25 }),
  it("point4d", 52, { X: 1, Y: 2, Z: 3, W: 4 }),
  it("interval1d", 60, { A: 0, B: 1 }),
  it("interval2d", 61, { Au: 0, Bu: 20, Av: 0, Bv: 10 }),
  it("line", 70, { Ax: 0, Ay: 0, Az: 0, Bx: 10, By: 0, Bz: -1 }),
  it("plane", 72, { Ox: 1, Oy: 2, Oz: 3, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 }),
  it("version", 80, { Major: 0, Minor: 9, Revision: 76 }),
];

const tree = ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [
  ch("Definition", [it("plugin_version", 80, { Major: 1, Minor: 0, Revision: 7 })], [
    ch("DocumentHeader", every),
    ch("Object", [it("Name", 10, "Number Slider")], [ch("Container", [it("NickName", 10, "")], [ch("Slider", [it("Min", 6, 0), it("Max", 6, 100)])], 0)], 0),
  ]),
]);

// --- round trips ------------------------------------------------------------------------------

const parsed = parseGh(gh(tree));
ok(parsed.name === "Root" && parsed.index === null, "the root comes back named Root with no index");
ok(sameChunk(parsed, tree), "a tree with every item type round-trips through .gh bytes");
ok(parsed.chunks[0].items.length === 1 && parsed.chunks[0].chunks.length === 2, "the Definition chunk keeps its items and child chunks");
ok(parsed.chunks[0].chunks[0].items.length === every.length, "every item type is in the DocumentHeader chunk");
const slider = parsed.chunks[0].chunks[1].chunks[0].chunks[0];
ok(slider.name === "Slider" && slider.items[1].value === 100 && parsed.chunks[0].chunks[1].index === 0, "nested chunks come back in place with their indexes");
const colour = parsed.chunks[0].chunks[0].items.find((i) => i.name === "colour")!;
ok(JSON.stringify(colour.value) === '{"A":100,"R":150,"G":0,"B":7}', "colour bytes come back as A, R, G, B");
ok(parsed.chunks[0].chunks[0].items.find((i) => i.name === "drawing pointf")!.value && (parsed.chunks[0].chunks[0].items.find((i) => i.name === "drawing pointf")!.value as Record<string, number>).Y === Math.fround(-2.5), "float32 values come back exactly");
ok((parsed.chunks[0].chunks[0].items.find((i) => i.name === "int64")!.value as string) === "-9007199254740993", "an int64 past 2^53 keeps its digits");
ok((parsed.chunks[0].chunks[0].items.find((i) => i.name === "guid")!.value as string) === "7086a86b-ea83-451a-b2d6-6f5c1cfea91f", "a guid comes back in text form");
ok((parsed.chunks[0].chunks[0].items.find((i) => i.name === "decimal")!.value as string) === "50.00", "a decimal keeps its scale");
ok((parsed.chunks[0].chunks[0].items.find((i) => i.name === "string")!.value as string) === "Rodeo é \u{1F600}", "a string with multi-byte UTF-8 comes back");
ok(((parsed.chunks[0].chunks[0].items.find((i) => i.name === "bitmap")!.value) as Uint8Array).length === 4, "a bitmap comes back as bytes");

// an index on items and chunks, and -1 meaning none
const indexed = ch("Root", [it("a", 3, 1, 0), it("b", 3, 2, 1), it("c", 3, 3)], [ch("param_input", [], [], 0), ch("param_input", [], [], 2)]);
const back = parseGh(gh(indexed));
ok(back.items.map((i) => String(i.index)).join() === "0,1,null", "item indexes round-trip, -1 is null");
ok(back.chunks.map((c) => c.index).join() === "0,2", "chunk indexes round-trip");

// strings past 127 and 16383 bytes need more length bytes
const long = "x".repeat(300) + "é".repeat(9000);
const longBack = parseGh(gh(ch("Root", [it("long", 10, long)])));
ok(longBack.items[0].value === long, "a string longer than the 7-bit length can say comes back whole");
ok(parseGh(gh(ch("Root", [it("empty", 10, "")]))).items[0].value === "", "an empty string round-trips");
ok(parseGh(gh(ch("Root", [it("bytes", 20, new Uint8Array(0))]))).items[0].value instanceof Uint8Array, "an empty byte array round-trips");
const many = ch("Root", Array.from({ length: 300 }, (_, i) => it(`n${i}`, 3, i)));
ok(parseGh(gh(many)).items.length === 300, "300 items round-trip");
const deep = (d: number): GhChunk => (d === 0 ? ch("leaf", [it("v", 3, 7)]) : ch("level", [], [deep(d - 1)]));
ok(parseGh(gh(ch("Root", [], [deep(40)]))).chunks.length === 1, "a chunk nested 40 deep round-trips");

// --- the uncompressed layout, byte for byte ---------------------------------------------------

{
  const w = new W();
  writeChunk(w, ch("Root", [it("v", 3, 5)]));
  const body = w.bytes();
  // name "Root" (4 with its length byte), index -1, items 1, chunks 0; item name "v" (1 + 1), index -1, code 3, value 5
  const want = [4, 0x52, 0x6f, 0x6f, 0x74, 255, 255, 255, 255, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0x76, 255, 255, 255, 255, 3, 0, 0, 0, 5, 0, 0, 0];
  ok(body.length === want.length && want.every((b, i) => body[i] === b), "the body is the layout in the file: name, index, counts, items");
  const raw = rawDeflate(body);
  ok(sameChunk(parseGh(raw), ch("Root", [it("v", 3, 5)])), "a hand-laid body inflates and reads back");
}

// the 7-bit length of a string: 128 takes two bytes, 0x80 then 0x01
{
  const w = new W();
  w.str("a".repeat(128));
  ok(w.bytes()[0] === 0x80 && w.bytes()[1] === 0x01 && w.bytes().length === 130, "a 128-byte string has the length 0x80 0x01");
}

// --- damaged files ----------------------------------------------------------------------------

const good = gh(tree);
ok(errorOf(() => parseGh(good)) === null, "a good file does not throw");
const truncated = good.slice(0, Math.floor(good.length / 2));
ok(/damaged/.test(errorOf(() => parseGh(truncated)) ?? ""), "a file cut in half is a plain 'damaged' error");
const cutBody = (() => {
  const w = new W();
  writeChunk(w, tree);
  const b = w.bytes();
  return rawDeflate(b.slice(0, b.length - 20));
})();
ok(/ends early/.test(errorOf(() => parseGh(cutBody)) ?? ""), "a body cut short is an 'ends early' error with a byte position");
ok(/ends early: \d+ more bytes are needed at byte \d+/.test(errorOf(() => parseGh(cutBody)) ?? ""), "the 'ends early' error names how many bytes and where");
ok(errorOf(() => parseGh(bytesOf(1, 2, 3, 4, 5))) !== null, "bytes that are not DEFLATE are an error");
ok(/damaged/.test(errorOf(() => parseGh(bytesOf(1, 2, 3, 4, 5))) ?? ""), "not-DEFLATE bytes say the body is damaged");
ok(GhFormatError.prototype instanceof Error, "the error is a real Error");
ok(errorOf(() => parseGh(new Uint8Array(0))) !== null, "an empty file is an error");
{
  const w = new W();
  writeChunk(w, ch("Root", []));
  const extra = new Uint8Array([...w.bytes(), 9, 9, 9]);
  ok(/3 unread bytes/.test(errorOf(() => parseGh(rawDeflate(extra))) ?? ""), "bytes after the last chunk are reported with their count");
}
{
  const w = new W();
  w.str("Root");
  w.i32(-1);
  w.i32(1);
  w.i32(0);
  w.str("v");
  w.i32(-1);
  w.i32(999);
  w.i32(0);
  ok(/unknown type code 999/.test(errorOf(() => parseGh(rawDeflate(w.bytes()))) ?? ""), "an unknown type code is refused");
}
{
  const w = new W();
  w.str("Root");
  w.i32(-1);
  w.i32(10_000_000);
  w.i32(0);
  ok(/bad item count/.test(errorOf(() => parseGh(rawDeflate(w.bytes()))) ?? ""), "an item count larger than the file is refused before reading");
}
{
  const w = new W();
  w.str("Root");
  w.i32(-1);
  w.i32(0);
  w.i32(-4);
  ok(/bad chunk count/.test(errorOf(() => parseGh(rawDeflate(w.bytes()))) ?? ""), "a negative chunk count is refused");
}
{
  const w = new W();
  w.str("Root");
  w.i32(-1);
  w.i32(0);
  w.i32(1);
  ok(/bad chunk count 1 at byte \d+|ends early/.test(errorOf(() => parseGh(rawDeflate(w.bytes()))) ?? ""), "a chunk count with no bytes left is refused");
}
{
  // a 0x80 continuation with no end runs past 4 bytes of length
  const w = new W();
  w.raw(bytesOf(0x80, 0x80, 0x80, 0x80, 0x80));
  ok(/bad string length/.test(errorOf(() => parseGh(rawDeflate(w.bytes()))) ?? ""), "a string length that never ends is refused");
}
{
  // a bad UTF-8 name is replaced, not thrown
  const w = new W();
  w.raw(bytesOf(2, 0xff, 0xfe));
  w.i32(-1);
  w.i32(0);
  w.i32(0);
  const root = parseGh(rawDeflate(w.bytes()));
  ok(root.name.length === 2 && root.name.includes("�"), "a name with bad UTF-8 is read with replacement characters");
}
ok(errorOf(() => parseGh(bytesOf(0xec, 0x5d, 0x09))) !== null, "three bytes of a real file's start are an error");

// --- decimal and guid text, the value helpers ------------------------------------------------

ok(decimalText(5000, 0, 0, 2 << 16) === "50.00", "decimal 5000 at scale 2 is 50.00");
ok(decimalText(5000, 0, 0, (2 << 16) | 0x80000000) === "-50.00", "a negative decimal has a minus sign");
ok(decimalText(123, 0, 0, 0) === "123", "a whole decimal has no point");
ok(decimalText(5, 0, 0, 3 << 16) === "0.005", "a decimal below one gets its leading zeros");
ok(decimalText(0xffffffff, 0xffffffff, 0, 0) === "18446744073709551615", "a 96-bit magnitude across two words");
ok(decimalText(0, 1, 0, 0) === "4294967296", "the mid word is worth 2^32");
ok(decimalText(0, 0, 1, 0) === "18446744073709551616", "the high word is worth 2^64");
ok(decimalText(0, 0, 0, 0) === "0", "zero");
ok(guidText(guidBytes("7086a86b-ea83-451a-b2d6-6f5c1cfea91f")) === "7086a86b-ea83-451a-b2d6-6f5c1cfea91f", "guid bytes round-trip to text");
ok(guidText(bytesOf(0x6b, 0xa8, 0x86, 0x70, 0x83, 0xea, 0x1a, 0x45, 0xb2, 0xd6, 0x6f, 0x5c, 0x1c, 0xfe, 0xa9, 0x1f)) === "7086a86b-ea83-451a-b2d6-6f5c1cfea91f", "a known guid's bytes decode to its text");
ok(guidText(new Uint8Array(16)) === "00000000-0000-0000-0000-000000000000", "a zero guid");

// the composite field lists are the ones the writer and reader share
ok(COMPOSITE_FIELDS[72].length === 9 && COMPOSITE_FIELDS[34].length === 4, "plane has 9 fields, rectangle 4");

// --- every type code's value and the data a real file's header holds -------------------------

{
  // a real header: Definition with plugin_version as a version, DocumentID as a guid, Preview as a string
  const root = ch("Root", [it("ArchiveVersion", 80, { Major: 0, Minor: 2, Revision: 2 })], [
    ch("Definition", [it("plugin_version", 80, { Major: 1, Minor: 0, Revision: 7 })], [
      ch("DocumentHeader", [it("DocumentID", 9, "23bb9a51-2887-4d16-b3a3-0c0fe8d6dd81"), it("Preview", 10, "Shaded"), it("PreviewMeshType", 3, 2)]),
    ]),
  ]);
  const r = parseGh(gh(root));
  ok(sameChunk(r, root), "a file shaped like a real header reads back equal");
}

// a set of single-item round trips, one per code, each with a value of the right shape
const singles: [number, GhItemValue][] = [
  [1, true],
  [2, 255],
  [3, 2147483647],
  [4, "0"],
  [5, 0.5],
  [6, -1e-300],
  [7, "-1234.5"],
  [8, "0"],
  [9, "00000000-0000-0000-0000-000000000001"],
  [10, ""],
  [20, new Uint8Array(0)],
  [30, { X: -1, Y: 1 }],
  [31, { X: 0.5, Y: 0.25 }],
  [32, { W: 0, H: 0 }],
  [33, { W: 1, H: 2 }],
  [34, { X: 1, Y: 2, W: 3, H: 4 }],
  [35, { X: 1, Y: 2, W: 3, H: 4 }],
  [36, { A: 255, R: 0, G: 0, B: 0 }],
  [37, new Uint8Array([1])],
  [50, { X: 3, Y: 4 }],
  [51, { X: 3, Y: 4, Z: 5 }],
  [52, { X: 3, Y: 4, Z: 5, W: 6 }],
  [60, { A: -1, B: 1 }],
  [61, { Au: 1, Bu: 2, Av: 3, Bv: 4 }],
  [70, { Ax: 1, Ay: 2, Az: 3, Bx: 4, By: 5, Bz: 6 }],
  [72, { Ox: 0, Oy: 0, Oz: 0, Xx: 1, Xy: 0, Xz: 0, Yx: 0, Yy: 1, Yz: 0 }],
  [80, { Major: 1, Minor: 2, Revision: 3 }],
];
for (const [code, v] of singles) {
  const r = parseGh(gh(ch("Root", [it("x", code, v)])));
  ok(sameChunk(r, ch("Root", [it("x", code, v)])), `type code ${code} round-trips on its own`);
}

console.log(`gh.check.ts: ${passed} assertions passed`);
