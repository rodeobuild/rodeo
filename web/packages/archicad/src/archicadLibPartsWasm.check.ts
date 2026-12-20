// Checks archicad.wasm's library part readers (the Rust in ../rust: libparts.rs and libparts_read.rs, operations 60 to 65 and
// probes 220 to 223) against the TypeScript (libparts.ts), to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadLibPartsWasm.check.ts </dev/null
// Made-up payloads laid out as Archicad 25, 27 and 29 lay them out (the libparts.check.ts builders), each cut short and
// with bytes changed; the public projects under ARCHICAD_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/pln and
// plan, recursively; never committed) read whole (readLibParts, readLibraryFiles, readLibraryFolders, readLibraryHeaders),
// every library part file in them through readGsm and gsmScript, and their payloads through guidText, readGdlParams,
// readLibPartReference and libraryOf; on the projects under 20 MB, with payloads cut short and bytes changed. Times
// readLibParts and operation 60 on the largest project.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { gsmScript, guidText, readGdlParams, readGsm, readLibPartReference, readLibParts, readLibraryFiles, readLibraryFolders, readLibraryHeaders, libraryOf, SUBTYPE } from "./libparts.ts";
import { type ArchicadObject, hex, objectsInFile } from "./objects.ts";
import { objectsFor, wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- writing payloads ---------------------------------------------------------------------------

const CLS = {
  door: "8976f0d8fa9cbe4faeb40a60b8e667ee",
  window: "a061f1934e4cf74da1004fd0e8c4f1e1",
  skylight: "6ef0a954293e304888803cf85eb0ad27",
  symb: "c3ceefdbbf1b6748b8b3c4f7c859df61",
  light: "558b2a3448736a48850b1eb1bed031fc",
  reference: "3da3fc2b38bde349bf6d52ac8b850b9f",
  persistent: "be1d4f9e62936f459b2f6abb72028bbc",
  userParams: "7d22db11e4dbaf4588b66fddea993f71",
  currentParams: "cde72b806ce1004bbcc54bdc0d287cc6",
  programParams: "14321661fac7a841bbe6817da0323144",
  header: "3f36a8a2aa0de249a404070b263ff699",
  symbolHeader: "5db0c05c1ca1624db29da3897814a203",
  embedded: "93a4ef5691439649a0561f18c2e4efdf",
  wall: "8245654faf33524eabfcc35d46765ec4",
  roof: "21764c9de9512345a3baf2121777bcbe",
  floor: "256b04bcd6271a46a6e56fa0e8594a95",
};
const LINK = {
  doorWall: "02fe6b1f0cd6ae409ac8c3953ce12814",
  skylightRoof: "57ad135b9577b5429762c3037113fa83",
  openingStory: "fa4c2e430499ca45a76b1b944ffc4041",
  skylightStory: "9328e0696afc5043afee158ef7726ebe",
  objectStory: "0312b67984ae884da9c620ead705e0bc",
  openingPart: "461c2f67f364f5418a4affdfd86bcbfd",
  objectPart: "3e459f182eea384eafe9660d1d25afc6",
  marker: "f9c22af4fbbebe4789c9595aacc3089d",
  userParams: "a4f0eb76efc23f48a1a828d3adde99a0",
  currentParams: "588778494a52594789accec113bc37f1",
  programParams: "1c08998a590f7a45854e7200720c14e1",
  headerContent: "efc2d99a176b014e884fdd0e18593724",
  curtainWallPanel: "d4f1c2304cec4c439e65ef83c3648eac",
};

class Out {
  private b: number[] = [];
  get at(): number {
    return this.b.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.b.push(x & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  f64(v: number): this {
    const t = new DataView(new ArrayBuffer(8));
    t.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.b.push(t.getUint8(i));
    return this;
  }
  hex(h: string): this {
    for (let i = 0; i < h.length; i += 2) this.b.push(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  zeros(n: number): this {
    for (let i = 0; i < n; i++) this.b.push(0);
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
    return this;
  }
  ascii(s: string): this {
    for (let i = 0; i < s.length; i++) this.b.push(s.charCodeAt(i));
    return this;
  }
  bytes(d: Uint8Array): this {
    for (const x of d) this.b.push(x);
    return this;
  }
  setU32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.b[at + i] = (v >>> (8 * i)) & 0xff;
  }
  setF64(at: number, v: number): void {
    const t = new DataView(new ArrayBuffer(8));
    t.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.b[at + i] = t.getUint8(i);
  }
  setU8(at: number, v: number): void {
    this.b[at] = v & 0xff;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.b);
  }
}

/** A made-up object GUID. */
let serial = 0;
const id = (): string => (++serial).toString(16).padStart(8, "0") + "5eed0000c0ffee00decafbad";
/** Made-up library part GUID bytes and their text form (Windows order). */
const GUID_BYTES = "78563412cdab01ef0123456789abcdef";
const REV_BYTES = "efbeadde0d0cfeca0011223344556677";
/** A subtype's text form back to stored bytes. */
function guidBytes(text: string): string {
  const h = text.replace(/-/g, "").toLowerCase();
  const rev = (s: string): string => s.match(/../g)!.reverse().join("");
  return rev(h.slice(0, 8)) + rev(h.slice(8, 12)) + rev(h.slice(12, 16)) + h.slice(16);
}

/** Class GUID, the object header, then `body(w)`; then the references. */
function payload(cls: string, body: (w: Out) => void, links: readonly [string, string][]): Uint8Array {
  const w = new Out().hex(cls).u8(2, 0, 0).u32(7).zeros(4).u32(99).zeros(4).u32(0);
  body(w);
  const table = new Out().u16(1);
  for (const [key, ref] of links) table.u8(0x12).hex(key).hex(ref);
  table.u8(0);
  const t = table.done();
  return w.u32(t.length).bytes(t).done();
}

type Version = 25 | 27 | 29;

/** An element: version chain, sized block with the element header, F fields set by `fields(F + s)`, the ID, 9 bytes; then `after`. */
function element(
  cls: string,
  version: Version,
  chain: readonly number[],
  bases: number,
  fieldBytes: number,
  fields: (w: Out, at: number) => void,
  ident: string,
  after: (w: Out) => void,
  links: readonly [string, string][],
): Uint8Array {
  return payload(
    cls,
    (w) => {
      for (const v of chain) w.u16(v);
      const size = w.at;
      w.u32(0);
      const start = w.at;
      w.u16(1).u16(1);
      if (version === 25) w.u16(7).u16(4).u16(0x82);
      else w.u16(9).u16(version === 29 ? 0x83 : 0x82);
      w.u8(3, 0, 0, 1).hex(cls).u16(bases);
      for (let i = 0; i < bases; i++) w.u16(2);
      if (version === 29) {
        const z = w.at;
        w.zeros(0x62 + 4 * bases);
        w.setU32(z + 0x10, 0x62);
      }
      const f = w.at;
      w.u8(9).u16(1).u32(3).zeros(4);
      const s = version === 25 ? 10 : 0;
      w.zeros(fieldBytes + s - (w.at - f));
      fields(w, f + s);
      w.str(ident).zeros(9);
      w.setU32(size, w.at - start);
      after(w);
    },
    links,
  );
}

const FLOOR = id();
const WALL = id();
const ROOF = id();
const REF = id();
const USER = id();
const CURRENT = id();
const PROGRAM = id();
const MARKER = id();

/** `vertical`: what the stored height is (2 the sill above the story, 3 the head above the wall's base) */
function door(version: Version, vertical = 2): Uint8Array {
  return element(
    CLS.door,
    version,
    [3, version === 25 ? 7 : 8, 0x105],
    version === 25 ? 9 : 8,
    0x6e,
    (w, q) => {
      w.setU8(q + 0x17, 1);
      w.setU8(q + 0x18, 0);
      w.setU8(q + 0x19, 1);
      w.setF64(q + 0x1c, 0.95);
      w.setF64(q + 0x24, 2.15);
    },
    "D-1",
    (w) => {
      const B = w.at;
      w.zeros(version === 29 ? 120 : 116);
      w.setU8(B + 0x0c, 0xff);
      w.setF64(B + 0x0f, 1.75);
      w.setF64(B + 0x27, 1);
      w.setF64(B + 0x37, 0.05);
      w.setF64(B + 0x3f, 0.02);
      w.setF64(B + 0x47, 0.07);
      w.setF64(B + 0x57, 0.08);
      w.setF64(B + 0x5f, 0.09);
      w.setU8(B + 0x67, 1);
      w.setU8(B + 0x68, vertical);
      w.setF64(B + 0x6a, 0.11);
    },
    [
      [LINK.doorWall, WALL],
      [LINK.openingStory, FLOOR],
      [LINK.openingPart, REF],
      [LINK.marker, MARKER],
    ],
  );
}

function skylight(version: Version): Uint8Array {
  return element(
    CLS.skylight,
    version,
    [3, 0x105],
    7,
    0x6e,
    (w, q) => {
      w.setF64(q + 0x1c, 0.78);
      w.setF64(q + 0x24, 1.18);
    },
    "S-1",
    (w) => {
      w.u8(0, 0, 1).zeros(7);
      for (const v of [0.4, 0.6, 12.5, -3.25, 0, 0, 4.1, 0.5, 0.7, 0.1, 0]) w.f64(v);
    },
    [
      [LINK.skylightRoof, ROOF],
      [LINK.skylightStory, FLOOR],
      [LINK.openingPart, REF],
    ],
  );
}

function placedObject(cls: string, version: Version, owner: string | null): Uint8Array {
  const links: [string, string][] = [
    [LINK.objectStory, FLOOR],
    [LINK.objectPart, REF],
  ];
  if (owner) links.push([LINK.curtainWallPanel, owner]);
  return element(
    cls,
    version,
    cls === CLS.light ? [4, 0x107] : [7, 0x107],
    7,
    0x77,
    (w, q) => {
      w.setU8(q + 0x21, 1);
      w.setU8(q + 0x22, cls === CLS.light ? 1 : 0);
      [3.5, -2.25, Math.PI / 6, 0.4, 1.2, 0.6].forEach((v, i) => w.setF64(q + 0x26 + 8 * i, v));
    },
    "O-1",
    () => {},
    links,
  );
}

function reference(): Uint8Array {
  return payload(
    CLS.reference,
    (w) => {
      w.u16(1).u16(0x83).u32(3).u16(1).u16(2).hex(GUID_BYTES).hex(REV_BYTES);
      w.str("Made Up Door.gsm").str("Made Up Door").hex(guidBytes(SUBTYPE.door)).zeros(16).str("Made Up Library");
    },
    [
      [LINK.userParams, USER],
      [LINK.currentParams, CURRENT],
      [LINK.programParams, PROGRAM],
    ],
  );
}

interface P {
  name: string;
  code: number;
  value?: number;
  array?: { dims: [number, number]; data: Uint8Array; extra: number };
  data?: Uint8Array;
}
const utf16z = (s: string): Out => {
  const w = new Out();
  for (let i = 0; i < s.length; i++) w.u16(s.charCodeAt(i));
  return w.u16(0);
};
const pad8 = (w: Out): Out => w.zeros((8 - (w.at % 8)) % 8);

function paramList(cls: string, params: readonly P[]): Uint8Array {
  return payload(
    cls,
    (w) => {
      w.u16(1).u16(8).u16(0x83).u32(3).u16(1).u16(1);
      const records = new Out();
      const data = new Out();
      const dataStart = 16 + 72 * params.length;
      for (const p of params) {
        const rec = records.at;
        records.u16(p.code).u8(p.array ? 1 : 0, 0x10).u32(p.array?.dims[0] ?? 0).u32(p.array?.dims[1] ?? 0).zeros(4);
        if (p.value !== undefined && [2, 3, 4, 6].includes(p.code)) records.f64(p.value);
        else records.u32(p.value ?? 0).zeros(4);
        records.ascii(p.name).zeros(32 - p.name.length);
        const bytes = p.array?.data ?? p.data;
        records.u32(bytes ? dataStart + data.at : 0).u32(bytes ? bytes.length : 0).u32(p.array?.extra ?? 0).u32(0);
        if (records.at - rec !== 72) throw new Error("record size");
        if (bytes) data.bytes(bytes);
      }
      const block = new Out().u32(params.length).u32(0).zeros(8).bytes(records.done()).bytes(data.done()).done();
      w.u32(block.length).bytes(block);
    },
    [],
  );
}

/**
 * The same list in Archicad 21's layout: it opens 01 00 05 00 03 00 00 (the block 11 bytes in), each 72-byte record
 * opens with a u32 of zero and keeps the 25 record's fields 4 bytes on, and each data block opens with 4 zero bytes,
 * which its length counts.
 */
function paramList21(cls: string, params: readonly P[]): Uint8Array {
  return payload(
    cls,
    (w) => {
      w.u16(1).u16(5).u16(3).u8(0);
      const records = new Out();
      const data = new Out();
      const dataStart = 16 + 72 * params.length;
      for (const p of params) {
        const rec = records.at;
        records.u32(0).u16(p.code).u8(p.array ? 1 : 0, 0x10).u32(p.array?.dims[0] ?? 0).u32(p.array?.dims[1] ?? 0).zeros(4);
        if (p.value !== undefined && [2, 3, 4, 6].includes(p.code)) records.f64(p.value);
        else records.u32(p.value ?? 0).zeros(4);
        records.ascii(p.name).zeros(32 - p.name.length);
        const bytes = p.array?.data ?? p.data;
        records.u32(bytes ? dataStart + data.at : 0).u32(bytes ? bytes.length + 4 : 0).u32(p.array?.extra ?? 0);
        if (records.at - rec !== 72) throw new Error("record size");
        if (bytes) data.zeros(4).bytes(bytes);
      }
      const block = new Out().u32(params.length).u32(0).zeros(8).bytes(records.done()).bytes(data.done()).done();
      w.u32(block.length).bytes(block);
    },
    [],
  );
}

const reals = (...v: number[]): Uint8Array => {
  const w = new Out();
  for (const x of v) w.f64(x);
  return w.done();
};
const ints = (extra: number, ...v: number[]): Uint8Array => {
  const w = new Out();
  for (const x of v) w.u32(x);
  pad8(w);
  return w.zeros(extra).done();
};

const PARAMS: P[] = [
  { name: "A", code: 2, value: 1.2 },
  { name: "B", code: 2, value: 0.6 },
  { name: "ZZYZX", code: 2, value: 0.9 },
  { name: "openingAngle", code: 3, value: Math.PI / 4 },
  { name: "panelCount", code: 0, value: 3, data: pad8(utf16z("three")).done() },
  { name: "hasHandle", code: 13, value: 1 },
  { name: "finish", code: 12, data: pad8(utf16z("made up finish")).done() },
  { name: "gs_light_switch", code: 5, value: 1 },
  { name: "gs_color_red", code: 6, value: 1 },
  { name: "gs_color_green", code: 6, value: 0.5 },
  { name: "gs_color_blue", code: 6, value: 0 },
  { name: "gs_light_intensity", code: 7, value: 80 },
  { name: "frameMat", code: 9, value: 12 },
  { name: "sizes", code: 2, array: { dims: [3, 0], data: reals(0.1, 0.2, 0.3), extra: 0 } },
  { name: "grid", code: 0, array: { dims: [2, 3], data: ints(16, 1, 2, 3, 4, 5, 6), extra: 16 } },
  { name: "flags", code: 13, array: { dims: [3, 0], data: ints(8, 1, 0, 1), extra: 8 } },
  { name: "labels", code: 12, array: { dims: [2, 0], data: pad8(new Out().bytes(utf16z("left").done()).bytes(utf16z("right").done())).done(), extra: 0 } },
  { name: "layout", code: 15 },
];

/** A made-up library part file: header, directory, a 2D script and the ancestry. */
function gsm(version = 0x28): Uint8Array {
  const script = new Out().u8(0xef, 0xbb, 0xbf).ascii("LINE2 0, 0, A, 0\n").done();
  const scriptSection = new Out().ascii("CSD2WW").u16(0x14).u32(16 + script.length).u32(0).bytes(script).done();
  const anc = new Out().ascii("SCNAWW").u16(1).u32(0).u32(0).zeros(4).u32(2).zeros(0x30 - 0x18);
  anc.hex(guidBytes(SUBTYPE.generalObject)).zeros(16).hex(guidBytes(SUBTYPE.door)).zeros(16);
  const ancs = anc.done();
  new DataView(ancs.buffer).setUint32(8, ancs.length, true);
  const w = new Out().ascii("WW").u16(version).zeros(0x24 - 4).u32(2).ascii("MYSM").zeros(4).ascii("DAEH").u32(0x80).u32(32).u32(0);
  w.zeros(8).hex(GUID_BYTES).hex(REV_BYTES).zeros(0x80 - 0x68);
  const first = 0x80 + 32;
  w.ascii("CSD2").u32(first).u32(scriptSection.length).u32(0);
  w.ascii("SCNA").u32(first + scriptSection.length).u32(ancs.length).u32(0);
  return w.bytes(scriptSection).bytes(ancs).done();
}

function byClass(list: readonly [string, Uint8Array][]): Map<string, ArchicadObject[]> {
  const m = new Map<string, ArchicadObject[]>();
  for (const [g, data] of list) {
    const cls = hex(data, 0, 16);
    let l = m.get(cls);
    if (!l) m.set(cls, (l = []));
    l.push({ guid: g, data });
  }
  return m;
}

function madeUp(version: Version): Map<string, ArchicadObject[]> {
  const contentGuid = id();
  const content = payload(
    "2cf8aa6f31c18b4fb1d99706144935dd",
    (w) => {
      const f = gsm(version === 25 ? 0x28 : 0x2b);
      w.u16(1).u8(3, 0, 0).str("Made Up Door.gsm").str("model/vnd.gs-gdl").u32(0).ascii("CASG").zeros(16).u32(0).u32(f.length).bytes(f);
    },
    [],
  );
  const header = payload(CLS.symbolHeader, (w) => w.u16(1).u16(1).u16(1).u8(3, 0, 0).str("Made Up Door.gsm"), [[LINK.headerContent, contentGuid]]);
  const otherHeader = payload(CLS.header, (w) => w.u16(1).u16(1).u8(3, 0, 0).str("made up texture.jpg"), [[LINK.headerContent, id()]]);
  const embedded = payload(
    CLS.embedded,
    (w) => {
      const f = gsm();
      w.u16(3).u16(1).u16(0x83).u32(3).u32(0x420).u32(0x421).u8(1, 1).u32(0).u8(1, 2).u32(0).u32(2);
      w.u8(2, 1).u32(0).str("Made Up Folder").u8(2, 1).u32(0).str("Embedded Door.gsm");
      w.u32(0).u32(1).u8(1).u32(1600000000).u32(f.length).bytes(f);
    },
    [],
  );
  // a texture's image in the embedded library, as image fills and surfaces name them
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const embeddedImage = payload(
    CLS.embedded,
    (w) => {
      w.u16(3).u16(1).u16(0x83).u32(3).u32(0x420).u32(0x421).u8(1, 1).u32(0).u8(1, 2).u32(0).u32(2);
      w.u8(2, 1).u32(0).str("Textures").u8(2, 1).u32(0).str("Grass 01.jpg");
      w.u32(0).u32(1).u8(1).u32(1600000000).u32(jpeg.length).bytes(jpeg);
    },
    [],
  );
  const doorData = door(version);
  const objects = byClass([
    [id(), doorData],
    [id(), skylight(version)],
    [id(), placedObject(CLS.symb, version, null)],
    [id(), placedObject(CLS.symb, version, WALL)],
    [id(), placedObject(CLS.light, version, null)],
    [REF, reference()],
    [CURRENT, paramList(CLS.currentParams, PARAMS)],
    [USER, paramList(CLS.userParams, PARAMS.slice(0, 3))],
    [PROGRAM, paramList(CLS.programParams, PARAMS.slice(0, 1))],
    [contentGuid, content],
    [id(), header],
    [id(), otherHeader],
    [id(), embedded],
    [id(), embeddedImage],
    [id(), door(version).subarray(0, 300)],
  ]);
  return objects;
}

// ---- Archicad 21 (layouts read from a public Archicad 21 archive, 2026-12-07) -------------------------

/**
 * One Archicad 21 element: its class GUID and 23-byte object header, the class data (two u16 class versions, the
 * 04 01 version word at `verAt`, a u32 length), its first section ending at `first` (the u32 at 35 says so), then
 * `put` writes the fields, then the links section (u32 length, 01 00, the entries, 00) at `first`.
 */
function element21(guid: string, cls: string, first: number, verAt: number, put: (d: Uint8Array, dv: DataView) => void, links: readonly (readonly [string, string])[]): [string, Uint8Array] {
  const entries = new Out().u8(1, 0);
  for (const [type, target] of links) entries.u8(0x12).hex(type).hex(target);
  const section = entries.u8(0).done();
  const d = new Uint8Array(first + 4 + section.length);
  const dv = new DataView(d.buffer);
  d.set(Uint8Array.from(Buffer.from(cls, "hex")), 0);
  d.set([2, 0, 0], 16);
  dv.setUint32(35, first - 39, true);
  dv.setUint16(39, 6, true);
  dv.setUint16(41, 6, true);
  d[verAt] = 4;
  d[verAt + 1] = 1;
  dv.setUint32(verAt + 2, 0, true);
  put(d, dv);
  dv.setUint32(first, section.length, true);
  d.set(section, first + 4);
  return [guid, d];
}

/** A UTF-16 string (01 00, u32 count, units) written into `d` at `at`. */
function putStr21(d: Uint8Array, at: number, s: string): void {
  const dv = new DataView(d.buffer);
  d[at] = 1;
  d[at + 1] = 0;
  dv.setUint32(at + 2, s.length, true);
  for (let i = 0; i < s.length; i++) dv.setUint16(at + 6 + 2 * i, s.charCodeAt(i), true);
}

const REF21 = "517528e9625eb742a364e6cbbd577440";
const SYMB_CLS = "c3ceefdbbf1b6748b8b3c4f7c859df61";
const DOOR_CLS = "8976f0d8fa9cbe4faeb40a60b8e667ee";
const FLOOR21 = "f1".repeat(16);
const WALL21 = "f2".repeat(16);
const REF_CHAIR = "f3".repeat(16);
const REF_MARKER = "f4".repeat(16);
const REF_DOOR = "f5".repeat(16);
const CHAIR21 = "a1".repeat(16);
const OWNED = "a2".repeat(16);
const MARKER21 = "a3".repeat(16);
const DOOR_A = "a4".repeat(16);
const DOOR_B = "a5".repeat(16);
const STAIR21 = "f6".repeat(16);
const LINK21_PART = "fdb0fbe56fd5484c8ca5bba5559f096f";
const LINK21_STORY = "0312b67984ae884da9c620ead705e0bc";
const LINK21_OWNER_STAIR = "d687a74b54d83c4ea1fed9d126721bb7";
const LINK21_DOOR_WALL = "02fe6b1f0cd6ae409ac8c3953ce12814";
const LINK21_DOOR_STORY = "fa4c2e430499ca45a76b1b944ffc4041";

/** A Symb at Archicad 21's fields (q = 89): x 1.5 m, y 2.25 m, angle pi/2, z 0.1 m, A 0.6, B 0.4, mirrored, layer 3. */
function symb21(guid: string, ref: string, extra: readonly (readonly [string, string])[] = []): [string, Uint8Array] {
  return element21(guid, SYMB_CLS, 193, 43, (d, dv) => {
    dv.setUint16(61, 3, true);
    d[122] = 1;
    dv.setFloat64(127, 1.5, true);
    dv.setFloat64(135, 2.25, true);
    dv.setFloat64(143, Math.PI / 2, true);
    dv.setFloat64(151, 0.1, true);
    dv.setFloat64(159, 0.6, true);
    dv.setFloat64(167, 0.4, true);
  }, [[LINK21_STORY, FLOOR21], [LINK21_PART, ref], ...extra]);
}

/** A door at Archicad 21's fields (q = 93, opening block 183): width 0.9 m, height 2.1 m, along the wall at `along`, anchor `anchor`. */
function door21(guid: string, ref: string, along: number, anchor: number, mirrored: number): [string, Uint8Array] {
  return element21(guid, DOOR_CLS, 299, 45, (d, dv) => {
    dv.setUint16(62, 7, true);
    d[116] = mirrored;
    d[117] = 1;
    d[118] = 0;
    dv.setFloat64(121, 0.9, true);
    dv.setFloat64(129, 2.1, true);
    dv.setFloat64(198, along, true);
    d[195] = anchor & 0xff;
    dv.setUint16(287, 2, true);
    dv.setFloat64(220, 0, true);
  }, [[LINK21_DOOR_WALL, WALL21], [LINK21_DOOR_STORY, FLOOR21], [LINK21_PART, ref]]);
}

/** A VBElem::LibPartReference as Archicad 21 stores it: its file name and library, two strings at 78 and 164. */
function ref21(guid: string, fileName: string): [string, Uint8Array] {
  return element21(guid, REF21, 200, 43, (d) => {
    putStr21(d, 78, fileName);
    putStr21(d, 164, "ARCHICAD Library 21");
  }, [[LINK21_PART, CHAIR21]]);
}

// ---- the module against the TypeScript ----------------------------------------------------------------

const wasmBytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `archicad.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handedOver = 0;
let firstDiff = "";
/** The TypeScript's outcome and the module's for `input`, to the bit. A hand-off to the TypeScript is counted, not compared. */
function same(label: string, ts: () => unknown, op: number, input: unknown): void {
  compared++;
  const want = outcome(ts);
  let got: { value: unknown } | { error: string };
  try {
    got = { value: wasm.strict(op, input) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    got = { error: (e as Error).message };
  }
  const d = differ(got, want);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

/** A copy of the objects with one object of a class replaced by `obj`. */
function withObject(objects: ReadonlyMap<string, readonly ArchicadObject[]>, cls: string, index: number, obj: ArchicadObject): Map<string, ArchicadObject[]> {
  const out = new Map<string, ArchicadObject[]>();
  for (const [c, list] of objects) out.set(c, c === cls ? list.map((o, i) => (i === index ? obj : o)) : [...list]);
  return out;
}

let seed = 2727;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);

/** The payloads cut short (a quarter, a half, three quarters) and with bytes changed (in the middle and at random). */
function variants(d: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [0.25, 0.5, 0.75].map((f) => d.subarray(0, Math.floor(d.length * f)));
  if (d.length) {
    const mid = d.slice();
    mid[Math.floor(d.length / 2)] ^= 0x5a;
    out.push(mid);
    const flipped = d.slice();
    for (let k = 0; k < 3; k++) flipped[int(flipped.length)] ^= 1 << int(8);
    out.push(flipped);
  }
  return out;
}

/** The folders as the Map's entries, as the module gives them. */
const folderEntries = (objects: ReadonlyMap<string, readonly ArchicadObject[]>): unknown => [...readLibraryFolders(objects)];

/** The Archicad 21 objects the libparts.check.ts reads: a chair and its marker, owned parts, and two doors by file name. */
function madeUp21(): Map<string, ArchicadObject[]> {
  return byClass([
    ref21(REF_CHAIR, "Made Up Chair 21.gsm"),
    ref21(REF_MARKER, "Built-in Story Marker.gsm"),
    ref21(REF_DOOR, "Made Up Door 21.gsm"),
    symb21(CHAIR21, REF_CHAIR),
    symb21(OWNED, REF_CHAIR, [[LINK21_OWNER_STAIR, STAIR21]]),
    symb21(MARKER21, REF_MARKER),
    door21(DOOR_A, REF_DOOR, 0.75, -1, 1),
    door21(DOOR_B, REF_DOOR, 1.7, 1, 0),
  ]);
}

// the made-up objects, each version and Archicad 21, with the layouts the libparts.check.ts reads
for (const [version, objects] of [
  [25, madeUp(25)],
  [27, madeUp(27)],
  [29, madeUp(29)],
  ["21", madeUp21()],
] as const) {
  const inputs = objectsFor(objects, new Set(objects.keys()));
  same(`made up ${version}: readLibParts`, () => readLibParts(objects), 60, inputs);
  same(`made up ${version}: readLibraryFiles`, () => readLibraryFiles(objects), 61, inputs);
  same(`made up ${version}: folders`, () => folderEntries(objects), 62, inputs);
  same(`made up ${version}: readLibraryHeaders`, () => readLibraryHeaders(objects), 63, inputs);
  for (const [cls, list] of objects) {
    for (const [index, o] of list.entries()) {
      for (const data of variants(o.data)) {
        const m = withObject(objects, cls, index, { guid: o.guid, data });
        const mi = objectsFor(m, new Set(m.keys()));
        same(`made up ${version}: ${cls} ${index} changed`, () => readLibParts(m), 60, mi);
        same(`made up ${version}: ${cls} ${index} changed, files`, () => readLibraryFiles(m), 61, mi);
        same(`made up ${version}: ${cls} ${index} changed, headers`, () => readLibraryHeaders(m), 63, mi);
        same(`made up ${version}: ${cls} ${index} changed, guidText`, () => guidText(data, 0x10), 220, [data, 0x10]);
      }
    }
  }
  // the made-up reference, parameter lists and gsm as their own payloads (probes); the Archicad 21 parameter layout too
  same(`made up ${version}: readGdlParams 21 layout`, () => readGdlParams(paramList21(CLS.currentParams, PARAMS)), 221, paramList21(CLS.currentParams, PARAMS));
  for (const [, list] of objects) {
    for (const o of list) {
      same(`made up ${version}: readGdlParams`, () => readGdlParams(o.data), 221, o.data);
      same(`made up ${version}: readLibPartReference`, () => readLibPartReference(o.data), 222, o.data);
    }
  }
  const folders = readLibraryFolders(objects);
  const headers = readLibraryHeaders(objects).headers;
  for (const h of headers) same(`made up ${version}: libraryOf`, () => libraryOf(h.folder, folders), 223, [[...folders], h.folder]);
}

// the made-up library part file, whole, cut and changed
{
  const file = gsm(0x28);
  const variantsOfFile = [file, ...variants(file)];
  for (const f of variantsOfFile) {
    same("made up gsm: readGsm", () => readGsm(f), 64, f);
    const g = readGsm(f);
    if (g) for (const s of g.sections) same(`made up gsm: gsmScript ${s.name}`, () => gsmScript(f, g, s.name), 65, [f, s.name]);
  }
}

// ---- the public projects ----------------------------------------------------------------------------

const roots = process.env.ARCHICAD_SAMPLES
  ? [process.env.ARCHICAD_SAMPLES]
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else if (/\.(pla|pln|tpl)$/i.test(name)) out.push(p);
  }
  return out.sort();
}

/** The classes of the readers' elements, references and parameter lists: their payloads are varied in the checks. */
const LIST_CLASSES = new Set(["8976f0d8fa9cbe4faeb40a60b8e667ee", "a061f1934e4cf74da1004fd0e8c4f1e1", "6ef0a954293e304888803cf85eb0ad27", "c3ceefdbbf1b6748b8b3c4f7c859df61", "558b2a3448736a48850b1eb1bed031fc", "3da3fc2b38bde349bf6d52ac8b850b9f", "cde72b806ce1004bbcc54bdc0d287cc6", "7d22db11e4dbaf4588b66fddea993f71", "14321661fac7a841bbe6817da0323144"]);

const projects = roots.flatMap(filesUnder);
let largest = { path: "", size: 0 };
for (const p of projects) {
  const size = statSync(p).size;
  if (size > largest.size) largest = { path: p, size };
}
let gsmFiles = 0;
let guidProbes = 0;
let listProbes = 0;
let libraryOfProbes = 0;
for (const [i, path] of projects.entries()) {
  const small = statSync(path).size < 20 * 1024 * 1024;
  const objects = objectsInFile(readFileSync(path), null);
  const inputs = objectsFor(objects, new Set(objects.keys()));
  const tag = `file ${i + 1}`;
  same(`${tag} as read: readLibParts`, () => readLibParts(objects), 60, inputs);
  same(`${tag} as read: readLibraryFiles`, () => readLibraryFiles(objects), 61, inputs);
  same(`${tag} as read: folders`, () => folderEntries(objects), 62, inputs);
  same(`${tag} as read: readLibraryHeaders`, () => readLibraryHeaders(objects), 63, inputs);

  // every library part file: readGsm and gsmScript, whole, cut and changed
  const files = readLibraryFiles(objects).files;
  for (const f of files) {
    if (!f.gsm) continue;
    gsmFiles++;
    same(`${tag} gsm ${f.fileName}: readGsm`, () => readGsm(f.bytes), 64, f.bytes);
    for (const s of f.gsm.sections) same(`${tag} gsm ${f.fileName}: gsmScript ${s.name}`, () => gsmScript(f.bytes, f.gsm!, s.name), 65, [f.bytes, s.name]);
    if (small) {
      for (const v of variants(f.bytes).slice(0, 3)) {
        same(`${tag} gsm changed: readGsm`, () => readGsm(v), 64, v);
        const g = readGsm(v);
        if (g) for (const s of g.sections) same(`${tag} gsm changed: gsmScript ${s.name}`, () => gsmScript(v, g, s.name), 65, [v, s.name]);
      }
    }
  }

  // guidText at random offsets (past the end too), and the lists, references and folders of the file
  const all = [...objects.values()].flat();
  for (let k = 0; k < Math.min(40, all.length); k++) {
    const o = all[int(all.length)]!;
    const at = int(o.data.length + 4);
    same(`${tag} guidText`, () => guidText(o.data, at), 220, [o.data, at]);
    guidProbes++;
  }
  const listClasses = ["cde72b806ce1004bbcc54bdc0d287cc6", "7d22db11e4dbaf4588b66fddea993f71", "14321661fac7a841bbe6817da0323144"];
  for (const cls of listClasses) {
    for (const o of (objects.get(cls) ?? []).slice(0, 40)) {
      same(`${tag} readGdlParams`, () => readGdlParams(o.data), 221, o.data);
      listProbes++;
    }
  }
  for (const o of (objects.get("3da3fc2b38bde349bf6d52ac8b850b9f") ?? []).slice(0, 40)) {
    same(`${tag} readLibPartReference`, () => readLibPartReference(o.data), 222, o.data);
    listProbes++;
  }
  const folders = readLibraryFolders(objects);
  for (const h of readLibraryHeaders(objects).headers.slice(0, 60)) {
    same(`${tag} libraryOf`, () => libraryOf(h.folder, folders), 223, [[...folders], h.folder]);
    libraryOfProbes++;
  }

  // the changed payloads of a small project, read whole by the module
  if (small) {
    for (const cls of [...objects.keys()].filter((c) => LIST_CLASSES.has(c))) {
      for (const [index, o] of (objects.get(cls) ?? []).slice(0, 2).entries()) {
        for (const data of variants(o.data).slice(0, 2)) {
          const m = withObject(objects, cls, index, { guid: o.guid, data });
          same(`${tag} ${cls} ${index} changed`, () => readLibParts(m), 60, objectsFor(m, new Set(m.keys())));
        }
      }
    }
  }
}
check(compared > 0, `compared ${compared} outcomes of ${projects.length} projects, ${gsmFiles} library part files, ${guidProbes} guidText, ${listProbes} parameter-list and reference, ${libraryOfProbes} libraryOf probes`);
check(firstDiff === "", firstDiff || "module and TypeScript give the same library parts, files, folders, headers and probes");
console.log(`  handed to the TypeScript: ${handedOver} (of ${compared} compared)`);

// ---- time: readLibParts against operation 60 on the largest project, warm -------------------------------

if (largest.size > 0) {
  const objects = objectsInFile(readFileSync(largest.path), null);
  const ms = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const runs = 3;
  const best = (f: () => unknown): number => Math.min(...Array.from({ length: 3 }, () => ms(() => { for (let k = 0; k < runs; k++) f(); }))) / runs;
  const tsMs = best(() => readLibParts(objects));
  const rustMs = best(() => wasm.strict(60, objectsFor(objects, new Set(objects.keys()))));
  console.log(`time on the largest project (${largest.path.split("/").pop()}, ${(largest.size / 1048576).toFixed(1)} MB): readLibParts ${tsMs.toFixed(1)} ms, operation 60 (class map and its copy included) ${rustMs.toFixed(1)} ms, each warm`);
}

console.log(failures === 0 ? "archicadLibPartsWasm: all checks pass" : `archicadLibPartsWasm: ${failures} failed`);
if (failures) process.exitCode = 1;
