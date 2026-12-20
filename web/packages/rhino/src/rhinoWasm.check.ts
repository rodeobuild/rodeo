// Checks rhino.wasm (the Rust in ../rust) against the TypeScript readers: readRhinoPagesTs, readPropertiesTs,
// readLinetypesTs and readMappingsTs, and the helpers the probes name (isIdentity, isEvaluatedMapping, mappingCoords,
// placeMapping, faceNormal, sphereUv, uuidAt, componentAttributes), to the bit or the same error message. Run from web/:
//   npx tsx packages/rhino/src/rhinoWasm.check.ts </dev/null
// Made-up .3dm bytes are built here chunk by chunk, as openNURBS lays them out: pages (views, cameras, layouts, planes,
// grids, fonts, details, named planes, linetype scales), properties (notes, and previews of each bit depth and a bad
// zlib stream), linetypes (both chunk versions, every item, taper, shapes) and mappings (every type, both projections,
// channels in both object layouts). Each file is also read cut short and with bytes changed. RHINO_SAMPLES (default
// ~/Desktop/openvwx-scratch/version-samples/3dm) gives the public files, read whole, cut and changed, and the largest
// is timed. `npx tsx scripts/rust.ts check` makes sure rhino.wasm was built from the Rust as it is.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflate } from "@rodeo.build/codecs";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readLinetypesTs, uuidAt, componentAttributes } from "./rhinoLinetype.ts";
import {
  faceNormal,
  isEvaluatedMapping,
  isIdentity,
  mappingCoords,
  MAPPING_TYPE,
  placeMapping,
  readMappingsTs,
  sphereUv,
  type MappingCoords,
  type TextureMappingRecord,
} from "./rhinoMapping.ts";
import { readPropertiesTs } from "./rhinoProperties.ts";
import { readRhinoPagesTs } from "./rhinoPages.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const module = readFileSync(new URL("../rhino.wasm", import.meta.url));
await wasm.use(module);
check(wasm.inUse(), `rhino.wasm starts (${module.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

type Outcome = { value: unknown } | { error: string } | { trap: string } | { handed: true };

function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { handed: true };
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let handed = 0;
let answered = 0;
let mismatches = 0;
let firstMismatch = "";
/** The module's answer (`op` through wasm.strict) and the TypeScript's, to the bit, or the same error message. */
function compare(label: string, op: number, input: unknown[], ts: () => unknown): void {
  const mod = run(() => wasm.strict(op, input));
  if ("handed" in mod) {
    handed++;
    return;
  }
  const expect = run(ts);
  compared++;
  if ("value" in mod && mod.value !== null && mod.value !== undefined) answered++;
  let d = "";
  if ("trap" in mod) d = `module trapped: ${mod.trap}`;
  else d = differ(mod, expect);
  if (d) {
    mismatches++;
    if (!firstMismatch) firstMismatch = `${label}: ${d}`;
  }
}

// ---- seeded made-up input ----------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rand = () => number;
const pick = <T,>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: Rand, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
const real = (r: Rand, span = 20): number => (r() - 0.5) * span;
const chance = (r: Rand, p: number): boolean => r() < p;

/** A byte writer with little-endian fields, as openNURBS writes them. */
class B {
  bytes: number[] = [];
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    this.bytes.push(v & 0xff, (v >> 8) & 0xff);
    return this;
  }
  i32(v: number): this {
    const d = new DataView(new ArrayBuffer(4));
    d.setInt32(0, v, true);
    this.bytes.push(...new Uint8Array(d.buffer));
    return this;
  }
  u32(v: number): this {
    const d = new DataView(new ArrayBuffer(4));
    d.setUint32(0, v >>> 0, true);
    this.bytes.push(...new Uint8Array(d.buffer));
    return this;
  }
  f64(v: number): this {
    const d = new DataView(new ArrayBuffer(8));
    d.setFloat64(0, v, true);
    this.bytes.push(...new Uint8Array(d.buffer));
    return this;
  }
  v3(a: number, b: number, c: number): this {
    return this.f64(a).f64(b).f64(c);
  }
  raw(a: ArrayLike<number>): this {
    this.bytes.push(...Array.from(a));
    return this;
  }
  /** an ON_wString: a count of UTF-16 units with the closing null, then the units (none when empty) */
  wstr(s: string): this {
    if (!s) return this.i32(0);
    this.i32(s.length + 1);
    for (let i = 0; i < s.length; i++) this.u16(s.charCodeAt(i));
    return this.u16(0);
  }
  /** a UUID in openNURBS' layout: the first three fields little-endian, then eight bytes as they are */
  uuid(hex: string): this {
    const h = hex.replace(/-/g, "");
    const le = (s: string): number[] => (s.match(/../g) ?? []).reverse().map((x) => parseInt(x, 16));
    return this.raw([...le(h.slice(0, 8)), ...le(h.slice(8, 12)), ...le(h.slice(12, 16)), ...(h.slice(16).match(/../g) ?? []).map((x) => parseInt(x, 16))]);
  }
}

const CRC = 0x8000;
const SHORT = 0x80000000;
const END = 0xffffffff;
const ANON = 0x40008000;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_UUID = 0x0002fffb;
const CLASS_DATA = 0x0002fffc;

const lengthBytes = (len: number, wide: boolean): number[] => {
  const d = new DataView(new ArrayBuffer(8));
  if (wide) d.setBigInt64(0, BigInt(len), true);
  else d.setInt32(0, len, true);
  return [...new Uint8Array(d.buffer).slice(0, wide ? 8 : 4)];
};

/** A chunk: its code, its length (4 bytes before archive 50, 8 from it), its body, and 4 checksum bytes with the CRC bit. */
function chunk(code: number, body: number[], wide: boolean): number[] {
  const crc = (code & CRC) !== 0;
  const head = [...new B().u32(code).bytes, ...lengthBytes(body.length + (crc ? 4 : 0), wide)];
  return [...head, ...body, ...(crc ? [0, 0, 0, 0] : [])];
}

/** A short chunk: no body, its value where the length is. */
const shortChunk = (code: number, value: number, wide: boolean): number[] => [...new B().u32((code | SHORT) >>> 0).bytes, ...lengthBytes(value, wide)];

/** The end-of-table mark: its code, and a length of zero. */
const endOfTable = (wide: boolean): number[] => [...new B().u32(END).bytes, ...lengthBytes(0, wide)];

/** A table: its code, then its records and the end-of-table mark. */
const table = (code: number, records: number[][], wide: boolean): number[] => chunk(code, [...records.flat(), ...endOfTable(wide)], wide);

const header = (archive: number): number[] => [...new TextEncoder().encode("3D Geometry File Format " + String(archive).padStart(8, " "))];

const file = (archive: number, parts: number[][]): Uint8Array => Uint8Array.from([...header(archive), ...parts.flat()]);

const UUIDS = ["0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9", "11111111-2222-3333-4444-555555555555", "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "7d1dbd9d-3b01-4aa7-9009-c944fb8bc654", "41dea47a-f9b2-458a-9b6b-0dab34925f39"];
const NAMES = ["Top", "Front", "Layout 1", "Détail", "", "a\u0000b", "\uD800x", "Ünïcode ✓"];

// ---- settings: pages, views, cameras, planes, grids, fonts, details ----------------------------------------------

function planeRecord(r: Rand): number[] {
  const major = chance(r, 0.9) ? 1 : 2;
  const minor = int(r, 0, 1);
  const o = new B().u8((major << 4) | minor).v3(real(r), real(r), real(r)).v3(1, 0, 0).v3(0, 1, 0).v3(0, 0, 1);
  for (let i = 0; i < 4; i++) o.f64(real(r, 2));
  o.f64(pick(r, [1, 0.5, 10])).f64(0.5).i32(int(r, 1, 80)).i32(pick(r, [1, 5, 0]));
  o.wstr(pick(r, NAMES));
  if (minor >= 1) o.u8(chance(r, 0.5) ? 1 : 0);
  return chunk(0x2000813b, o.bytes, true);
}

function pageSettingsBody(r: Rand): number[] {
  const major = chance(r, 0.9) ? 1 : 2;
  const o = new B().i32(major).i32(0).i32(int(r, 0, 3)).f64(297).f64(210);
  for (let i = 0; i < 4; i++) o.f64(pick(r, [10, 12, 0, 25.4]));
  o.wstr(pick(r, ["None", "", "Office Printer"]));
  return o.bytes;
}

function viewportBody(r: Rand): number[] {
  const minor = int(r, 0, 3);
  const valid = chance(r, 0.85) ? 1 : 0;
  const o = new B().u8(0x10 | minor).i32(valid).i32(valid).i32(1).i32(pick(r, [0, 1, 2]));
  o.v3(real(r), real(r), real(r)).v3(0, 1, 0).v3(0, 0, 1).v3(1, 0, 0).v3(0, 1, 0).v3(0, 0, 1);
  for (let i = 0; i < 6; i++) o.f64(pick(r, [-5, 5, -4, 4, 1, 1000, 0]));
  for (let i = 0; i < 6; i++) o.i32(0);
  if (minor >= 1) o.uuid(pick(r, UUIDS));
  if (minor >= 2) for (let i = 0; i < 5; i++) o.u8(chance(r, 0.5) ? 1 : 0);
  if (minor >= 3) o.v3(real(r), real(r), real(r));
  return o.bytes;
}

/** a view record: its name, plane, show flags, viewport, target and attributes, in a random order, each sometimes left out */
function viewRecord(r: Rand, wide: boolean): number[] {
  const kids: number[][] = [];
  if (chance(r, 0.9)) kids.push(chunk(0x20008a3b, new B().wstr(pick(r, NAMES)).bytes, wide));
  if (chance(r, 0.8)) {
    kids.push(planeRecord(r));
  }
  if (chance(r, 0.9)) kids.push(shortChunk(0xa000033b, pick(r, [0, 1, 2]), wide));
  if (chance(r, 0.7)) kids.push(shortChunk(0xa000043b, pick(r, [0, 1]), wide));
  if (chance(r, 0.7)) kids.push(shortChunk(0xa000053b, pick(r, [0, 1]), wide));
  if (chance(r, 0.8)) kids.push(chunk(0x2000823b, viewportBody(r), wide));
  if (chance(r, 0.5)) kids.push(chunk(0x2000883b, new B().v3(real(r), real(r), real(r)).bytes, wide));
  if (chance(r, 0.85)) {
    const minor = int(r, 0, 2);
    const a = new B().u8((1 << 4) | minor).i32(pick(r, [0, 1, 2, 3])).f64(297).f64(210);
    if (minor >= 2) {
      a.uuid(pick(r, UUIDS)).v3(0, 0, 0).v3(297, 210, 0).uuid(pick(r, UUIDS));
      if (chance(r, 0.7)) a.raw(chunk(ANON, pageSettingsBody(r), wide));
    }
    kids.push(chunk(0x20008c3b, a.bytes, wide));
  }
  // the shuffle keeps a file's views from always having the same order
  for (let i = kids.length - 1; i > 0; i--) {
    const j = int(r, 0, i);
    [kids[i], kids[j]] = [kids[j], kids[i]];
  }
  return chunk(0x2000803b, kids.flat(), wide);
}

/** a detail object: the object record (its type is detail) with its class and the ON_DetailView data */
function detailRecord(r: Rand, wide: boolean): number[] {
  const minor = int(r, 0, 1);
  const views = [viewRecord(r, wide)];
  const inner = chunk(ANON, [...new B().i32(1).i32(0).bytes, ...views.flat()], wide);
  const boundary = chunk(ANON, new B().i32(1).i32(0).bytes, wide);
  const outer = chunk(ANON, [...new B().i32(1).i32(minor).bytes, ...inner, ...boundary, ...(minor >= 1 ? new B().f64(pick(r, [0.5, 2, -1, 0])).bytes : [])], wide);
  const cls = chunk(OPENNURBS_CLASS, chunk(CLASS_DATA, outer, wide), wide);
  return chunk(0x20008070, [...shortChunk(0x82000071, 0x8000, wide), ...cls], wide);
}

/** the font record: ON_Font::WriteV5 (version 1.1 or 1.2) in its class wrapper */
function fontRecord(r: Rand, wide: boolean): number[] {
  const minor = pick(r, [1, 2, 2]);
  const o = new B().u8(0x10 | minor).i32(int(r, 0, 3)).wstr(pick(r, NAMES));
  for (let i = 0; i < 64; i++) o.u16(i < 8 ? "Arial CE".charCodeAt(i) || 0 : 0);
  o.i32(pick(r, [300, 400, 700])).i32(int(r, 0, 1)).f64(0.5).uuid(pick(r, UUIDS));
  const cls = chunk(OPENNURBS_CLASS, [...chunk(CLASS_UUID, new B().uuid(UUIDS[0]).bytes, wide), ...chunk(CLASS_DATA, o.bytes, wide)], wide);
  return chunk(0x20008074, cls, wide);
}

function settingsFile(r: Rand, archive: number): Uint8Array {
  const wide = archive >= 50;
  const settings: number[][] = [];
  if (chance(r, 0.8)) {
    const major = chance(r, 0.9) ? 1 : 2;
    settings.push(chunk(0x2000803f, new B().u8((major << 4) | 0).f64(pick(r, [2.5, 1, 0])).f64(0.5).i32(int(r, 0, 80)).i32(int(r, 0, 10)).i32(1).i32(0).i32(1).bytes, wide));
  }
  if (chance(r, 0.6)) {
    const scale = pick(r, [0.25, 2.5, 1, 0, -1, NaN, 1e-3]);
    settings.push(chunk(0x20008134, new B().u8(pick(r, [0x16, 0x17, 0x27])).f64(scale).bytes, wide));
  }
  if (chance(r, 0.4)) {
    const planes = Array.from({ length: int(r, 0, 3) }, () => planeRecord(r));
    const count = int(r, 0, 4);
    settings.push(chunk(0x20008035, [...new B().i32(count).bytes, ...planes.flat()], wide));
  }
  const views = Array.from({ length: int(r, 0, 3) }, () => viewRecord(r, wide));
  settings.push(chunk(0x20008037, [...new B().i32(views.length).bytes, ...views.flat()], wide));
  if (chance(r, 0.5)) {
    const named = Array.from({ length: int(r, 0, 2) }, () => viewRecord(r, wide));
    settings.push(chunk(0x20008036, [...new B().i32(named.length).bytes, ...named.flat()], wide));
  }
  settings.push(endOfTable(wide));
  const parts: number[][] = [chunk(0x10000015, settings.flat(), wide)];
  if (chance(r, 0.5)) {
    const fonts = Array.from({ length: int(r, 0, 3) }, () => fontRecord(r, wide));
    parts.push(table(0x10000019, fonts, wide));
  }
  if (chance(r, 0.6)) {
    const details = Array.from({ length: int(r, 0, 2) }, () => detailRecord(r, wide));
    const other = chunk(0x20008070, shortChunk(0x82000071, 0x0001, wide), wide);
    parts.push(table(0x10000013, [...details, other], wide));
  }
  return file(archive, parts);
}

// ---- properties: notes and previews ------------------------------------------------------------------------------

function notesRecord(r: Rand, wide: boolean): number[] {
  const minor = int(r, 0, 1);
  const o = new B().i32(1).i32(minor).i32(int(r, 0, 1)).wstr(pick(r, ["Notes for the model\nsecond line", "", "<b>html</b>", "Détails"]));
  o.i32(int(r, 0, 1));
  o.raw(new Array(16).fill(0));
  if (minor >= 1) o.u8(int(r, 0, 1));
  return chunk(0x20008022 | (chance(r, 0.5) ? CRC : 0), o.bytes, wide);
}

/** a preview: its BITMAPINFOHEADER, the size of the bits, and the bits as a zlib stream (or a damaged one) */
function previewRecord(r: Rand, wide: boolean): number[] {
  const bpp = pick(r, [24, 32, 24, 8]);
  const width = int(r, 1, 12);
  const height = pick(r, [int(r, 1, 9), -int(r, 1, 9)]);
  const rows = Math.abs(height);
  const stride = Math.ceil((width * bpp) / 8 / 4) * 4;
  const bits = Array.from({ length: stride * rows }, () => int(r, 0, 255));
  const z = chance(r, 0.9) ? [...deflate(Uint8Array.from(bits))] : bits.slice(0, bits.length >> 1);
  const o = new B().i32(40).i32(width).i32(height).u16(1).u16(bpp).i32(0).i32(pick(r, [0, stride * rows])).i32(0).i32(0).i32(0).i32(0);
  o.i32(stride * rows).raw(z);
  return chunk(0x20008025 | CRC, o.bytes, wide);
}

function propertiesFile(r: Rand, archive: number): Uint8Array {
  const wide = archive >= 50;
  const recs: number[][] = [];
  if (chance(r, 0.8)) recs.push(notesRecord(r, wide));
  if (chance(r, 0.8)) recs.push(previewRecord(r, wide));
  if (chance(r, 0.2)) recs.push(chunk(0x20008025, [1, 2, 3], wide));
  return file(archive, [table(0x10000014, recs, wide)]);
}

// ---- linetypes ---------------------------------------------------------------------------------------------------

function linetypeData(r: Rand, wide: boolean): number[] {
  const major = pick(r, [1, 2, 2, 2, 3]);
  const minor = int(r, 0, 1);
  const name = pick(r, NAMES);
  const segs = Array.from({ length: int(r, 0, 5) }, () => ({ len: real(r, 4), line: chance(r, 0.6), unset: chance(r, 0.05) }));
  const writeSegs = (o: B): void => {
    o.i32(segs.length);
    for (const s of segs) o.f64(s.len).u32(s.unset ? 0xffffffff : s.line ? 0 : 1);
  };
  if (major === 1) {
    const o = new B().i32(1).i32(minor).i32(int(r, 0, 9)).wstr(name);
    writeSegs(o);
    if (minor >= 1) o.uuid(pick(r, UUIDS));
    return chunk(ANON, o.bytes, wide);
  }
  // the model attributes: a version (two ints), then the status-byte fields
  const attrs = new B().i32(1).i32(0).u8(0).u8(1).uuid(pick(r, UUIDS)).u8(0).u8(1).i32(int(r, -1, 9)).u8(1).wstr(name);
  const o = new B().i32(major).i32(minor).raw(chunk(0x40008002, attrs.bytes, wide));
  writeSegs(o);
  if (minor >= 1) {
    const items = new B();
    if (chance(r, 0.6)) items.u8(1).u8(pick(r, [0, 1]));
    if (chance(r, 0.6)) items.u8(2).u8(pick(r, [0, 1, 2]));
    if (chance(r, 0.6)) items.u8(3).f64(pick(r, [2.5, 1, 0, NaN]));
    if (chance(r, 0.5)) items.u8(4).u8(pick(r, [0, 1, 2, 3]));
    if (chance(r, 0.4)) {
      items.u8(5);
      const n = int(r, 0, 2);
      items.i32(n);
      for (let i = 0; i < n; i++) items.raw(new Array(16).fill(0x3f));
    }
    if (chance(r, 0.6)) items.u8(6).u8(pick(r, [0, 1]));
    if (chance(r, 0.3)) items.u8(7).raw(chunk(0x40008003, [1, 2, 3, 4], wide));
    if (chance(r, 0.3)) items.u8(8).raw(new Array(16).fill(0));
    if (chance(r, 0.05)) items.u8(9);
    o.raw(items.bytes);
    o.u8(0);
  }
  return chunk(ANON, o.bytes, wide);
}

function linetypesFile(r: Rand, archive: number): Uint8Array {
  const wide = archive >= 50;
  const records = Array.from({ length: int(r, 0, 4) }, () => chunk(0x20008000, chunk(OPENNURBS_CLASS, [...chunk(CLASS_UUID, new B().uuid(UUIDS[0]).bytes, wide), ...chunk(CLASS_DATA, linetypeData(r, wide), wide)], wide), wide));
  return file(archive, [table(0x10000023, records, wide)]);
}

// ---- mappings ----------------------------------------------------------------------------------------------------

const TEXTURE_MAPPING_CLASS = "32ec997a-c3bf-4ae5-ab19-fd572b8ad554";
const NIL = "00000000-0000-0000-0000-000000000000";

/** an ON_Object's class chunk: its class id, then its data (or no data), then the short end chunk */
function classChunk(id: string, data: number[] | null, wide: boolean): number[] {
  const body = [...chunk(CLASS_UUID, new B().uuid(id).bytes, wide), ...(data ? chunk(CLASS_DATA, data, wide) : []), ...shortChunk(0x00027fff, 0, wide)];
  return chunk(OPENNURBS_CLASS, body, wide);
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const matrixDoubles = (r: Rand, id: boolean): number[] => (id ? identity : Array.from({ length: 16 }, () => real(r, 4))).flatMap((x) => new B().f64(x).bytes);

function textureRecord(r: Rand, wide: boolean): number[] {
  const minor = int(r, 0, 1);
  const type = pick(r, [1, 2, 3, 4, 5, 9, 11, 12]);
  const projection = pick(r, [1, 1, 1, 2]);
  const prim = chance(r, 0.3) ? classChunk(pick(r, UUIDS), null, wide) : classChunk(NIL, null, wide);
  const body = [
    ...new B().i32(1).i32(minor).uuid(pick(r, UUIDS)).i32(type).i32(projection).bytes,
    ...matrixDoubles(r, chance(r, 0.4)),
    ...matrixDoubles(r, chance(r, 0.5)),
    ...new B().wstr(pick(r, NAMES)).bytes,
    ...prim,
    ...(minor >= 1 ? [...new B().i32(pick(r, [0, 1, 0])).u8(chance(r, 0.5) ? 1 : 0).bytes] : []),
  ];
  return chunk(0x2000807a, classChunk(TEXTURE_MAPPING_CLASS, chunk(ANON, body, wide), wide), wide);
}

/** an object's rendering attributes: channels by the mapping they name (version 2 attributes, Rhino 5 and later) */
function objectV2(r: Rand, mapping: string, wide: boolean): number[] {
  const refs: number[][] = [];
  for (let k = 0; k < int(r, 0, 2); k++) {
    const channels: number[][] = [];
    for (let c = 0; c < int(r, 0, 2); c++) {
      const cmin = int(r, 0, 1);
      const cmaj = chance(r, 0.95) ? 1 : 2;
      channels.push(chunk(ANON, [...new B().i32(cmaj).i32(cmin).i32(pick(r, [1, 2])).uuid(mapping).bytes, ...(cmin >= 1 ? matrixDoubles(r, chance(r, 0.5)) : [])], wide));
    }
    refs.push(chunk(ANON, [...new B().i32(1).i32(0).uuid(UUIDS[4]).i32(channels.length).bytes, ...channels.flat()], wide));
  }
  const minor = int(r, 1, 2);
  const rendering = chunk(ANON, [...new B().i32(1).i32(minor).i32(0).i32(refs.length).bytes, ...refs.flat()], wide);
  const items = chance(r, 0.8) ? [...new B().u8(1).wstr("layer").bytes] : [];
  return [(2 << 4) | minor, ...new B().uuid(UUIDS[3]).i32(0).bytes.slice(0), ...items.slice(0, 0), 5, ...rendering, 0];
}

/** an object at version 1 (archives 2 to 4), whose rendering attributes come at minor 7 */
function objectV1(mapping: string, wide: boolean): number[] {
  const refs = [chunk(ANON, [...new B().i32(1).i32(0).uuid(UUIDS[4]).i32(1).bytes, ...chunk(ANON, [...new B().i32(1).i32(1).i32(1).uuid(mapping).bytes, ...identity.flatMap((x) => new B().f64(x).bytes)], wide)], wide)];
  const rendering = chunk(ANON, [...new B().i32(1).i32(1).i32(0).i32(1).bytes, ...refs.flat()], wide);
  const head = new B().raw([0x17]).uuid(UUIDS[3]).i32(0).i32(-1).i32(0).raw(new Array(20).fill(0)).i32(1).raw([0, 0, 0, 0]).wstr("").wstr("").i32(0).u8(1).i32(0).raw(new Array(18).fill(0)).i32(-1).u8(0).i32(0);
  return [...head.bytes, ...rendering];
}

function mappingsFile(r: Rand, archive: number): Uint8Array {
  const wide = archive >= 50;
  const records = Array.from({ length: int(r, 0, 3) }, () => textureRecord(r, wide));
  const mapping = pick(r, [UUIDS[3], UUIDS[0]]);
  const objects = Array.from({ length: int(r, 0, 2) }, () => chunk(0x20008070, chunk(0x02008072, chance(r, 0.6) ? objectV2(r, mapping, wide) : objectV1(mapping, wide), wide), wide));
  return file(archive, [table(0x10000025, records, wide), table(0x10000013, objects, wide)]);
}

// ---- mutations: a cut file and a file with bytes changed ----------------------------------------------------------

function mutate(r: Rand, bytes: Uint8Array): Uint8Array {
  let out = Uint8Array.from(bytes);
  if (chance(r, 0.25) && out.length > 1) out = out.slice(0, int(r, 0, out.length - 1));
  if (chance(r, 0.35) && out.length > 0) {
    const n = int(r, 1, 4);
    for (let i = 0; i < n; i++) out[int(r, 0, out.length - 1)] = int(r, 0, 255);
  }
  return out;
}

// ---- the readers, to the bit -------------------------------------------------------------------------------------

let generated = 0;
function readers(bytes: Uint8Array, withDetails: boolean, label: string): void {
  generated++;
  compare(`pages ${label}`, 0, [bytes, withDetails], () => readRhinoPagesTs(bytes, withDetails));
  compare(`properties ${label}`, 1, [bytes], () => readPropertiesTs(bytes));
  compare(`linetypes ${label}`, 2, [bytes], () => readLinetypesTs(bytes));
  compare(`mappings ${label}`, 3, [bytes], () => readMappingsTs(bytes));
}

const rn = rng(20261209);
const ARCHIVES = [3, 4, 5, 50, 60, 70, 80, 90];
for (let i = 0; i < 260; i++) {
  const archive = pick(rn, ARCHIVES);
  const withDetails = chance(rn, 0.7);
  const built = settingsFile(rn, archive);
  readers(built, withDetails, `settings ${i} archive ${archive}`);
  readers(mutate(rn, built), withDetails, `settings cut or changed ${i}`);
}
for (let i = 0; i < 220; i++) {
  const archive = pick(rn, ARCHIVES);
  const built = propertiesFile(rn, archive);
  readers(built, false, `properties ${i} archive ${archive}`);
  readers(mutate(rn, built), false, `properties cut or changed ${i}`);
}
for (let i = 0; i < 260; i++) {
  const archive = pick(rn, ARCHIVES);
  const built = linetypesFile(rn, archive);
  readers(built, false, `linetypes ${i} archive ${archive}`);
  readers(mutate(rn, built), false, `linetypes cut or changed ${i}`);
}
for (let i = 0; i < 260; i++) {
  const archive = pick(rn, [2, 3, 4, 50, 60, 70, 80]);
  const built = mappingsFile(rn, archive);
  readers(built, false, `mappings ${i} archive ${archive}`);
  readers(mutate(rn, built), false, `mappings cut or changed ${i}`);
}
check(mismatches === 0 && answered > compared / 2, `made-up files: ${generated} files, ${compared} reader comparisons, ${answered} with a value, ${mismatches} differ${firstMismatch ? ` (first: ${firstMismatch.slice(0, 300)})` : ""}`);

// the not-a-file cases: a short file, the magic wrong, a version that isn't a number
for (const junk of [new Uint8Array(0), new Uint8Array(39), new TextEncoder().encode("not a rhino file at all, just text to read past it safely here")]) {
  readers(junk, true, "junk");
}
readers(file(80, []), true, "empty archive");
readers(Uint8Array.from([...new TextEncoder().encode("3D Geometry File Format "), ...new TextEncoder().encode("   abc  ")]), true, "bad version");

// ---- the helpers the probes name ---------------------------------------------------------------------------------

/** the probes' answer and the helper's, to the bit, or the same error */
function same(label: string, op: number, input: unknown[], ts: () => unknown): void {
  compare(`probe ${label}`, op, input, ts);
}

const near0 = (r: Rand, span: number) => (chance(r, 0.03) ? NaN : real(r, span));
function randomRecord(r: Rand): TextureMappingRecord {
  return {
    id: "",
    name: "",
    type: pick(r, [1, 2, 3, 4, 5, 9, 11, 12, 0]),
    projection: pick(r, [1, 1, 2, 0]),
    pxyz: chance(r, 0.4) ? identity.slice() : Array.from({ length: 16 }, () => near0(r, 4)),
    uvw: chance(r, 0.4) ? identity.slice() : Array.from({ length: 16 }, () => near0(r, 4)),
    primitive: null,
    textureSpace: pick(r, [0, 1, null]),
    capped: pick(r, [true, false, null]),
  } as TextureMappingRecord;
}

const rp = rng(7);
let probes = 0;
for (let i = 0; i < 1500; i++) {
  const rec = randomRecord(rp);
  const p = Array.from({ length: pick(rp, [3, 3, 3, 2]) }, () => near0(rp, 3));
  const n = chance(rp, 0.1) ? [0, 0, 0] : Array.from({ length: 3 }, () => near0(rp, 2));
  probes++;
  same(`isIdentity ${i}`, 10, [rec.pxyz], () => isIdentity(rec.pxyz));
  same(`isIdentity null ${i}`, 10, [null], () => isIdentity(null));
  same(`isEvaluatedMapping ${i}`, 11, [rec], () => isEvaluatedMapping(rec));
  same(`mappingCoords ${i}`, 12, [rec, p, n], () => mappingCoords(rec, p, n) ?? null);
  const c: MappingCoords = { u: real(rp, 2), v: real(rp, 2), w: real(rp, 2), wraps: chance(rp, 0.5) };
  same(`placeMapping ${i}`, 13, [rec, c], () => placeMapping(rec, c));
  same(`sphereUv ${i}`, 15, [rec, p], () => sphereUv(rec, [p[0], p[1], p[2]]) ?? null);
  const corners = Array.from({ length: int(rp, 0, 5) }, () => Array.from({ length: 3 }, () => near0(rp, 5)));
  same(`faceNormal ${i}`, 14, [corners], () => faceNormal(corners));
}
for (const t of [MAPPING_TYPE.sphere, MAPPING_TYPE.cylinder, MAPPING_TYPE.box, MAPPING_TYPE.plane, MAPPING_TYPE.ocs]) {
  for (const capped of [true, false]) {
    for (const divided of [0, 1]) {
      const rec: TextureMappingRecord = { id: "", name: "", type: t, projection: 1, pxyz: identity, uvw: identity, primitive: null, textureSpace: divided, capped };
      for (const p of [[0.5, 0.2, 0.9], [-0.5, 0.2, -0.9], [0, 0, 0], [1.2, 0.2, 0], [0.9, 0.1, 1.5], [0, 0, 1.00000001]]) {
        same(`mappingCoords type ${t} capped ${capped} divided ${divided} ${p}`, 12, [rec, p, p], () => mappingCoords(rec, p, p) ?? null);
      }
    }
  }
}
// the uuid and component readers, on made-up bytes with the status bytes set and not set
const rb = rng(99);
for (let i = 0; i < 400; i++) {
  const bytes = Uint8Array.from({ length: int(rb, 0, 60), }, () => (chance(rb, 0.4) ? pick(rb, [0, 1, 2]) : int(rb, 0, 255)));
  const at = pick(rb, [0, 1, 2, 8, int(rb, -2, 60)]);
  same(`uuidAt ${i}`, 16, [bytes, at], () => uuidAt(bytes, at));
  same(`componentAttributes ${i}`, 17, [bytes, at], () => componentAttributes(bytes, at));
}
check(mismatches === 0, `helpers: ${probes} records through the pure helpers and ${400} byte runs, ${mismatches} differ in all so far`);

// ---- the public samples ------------------------------------------------------------------------------------------

const samples = process.env.RHINO_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/3dm");
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.3dm$/i.test(name)) out.push(p);
  }
  return out.sort();
}
let sampleFiles: string[] = [];
try {
  sampleFiles = walk(samples);
} catch {
  sampleFiles = [];
}
const before = { compared, mismatches };
const sr = rng(4242);
let largest = { path: "", size: 0 };
for (const path of sampleFiles) {
  const whole = new Uint8Array(readFileSync(path));
  if (whole.length > largest.size) largest = { path, size: whole.length };
  readers(whole, true, `sample ${path}`);
  if (whole.length < 2_000_000) readers(mutate(sr, whole), true, `sample cut or changed ${path}`);
}
check(sampleFiles.length === 0 || mismatches === before.mismatches, `public samples: ${sampleFiles.length} files, whole and (under 2 MB) cut or changed, ${compared - before.compared} comparisons`);

// ---- timing on the largest sample -------------------------------------------------------------------------------

if (largest.size > 0) {
  const big = new Uint8Array(readFileSync(largest.path));
  const timeIt = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  for (const [name, op, ts] of [
    ["readRhinoPages", 0, () => readRhinoPagesTs(big, true)],
    ["readProperties", 1, () => readPropertiesTs(big)],
    ["readLinetypes", 2, () => readLinetypesTs(big)],
    ["readMappings", 3, () => readMappingsTs(big)],
  ] as [string, number, () => unknown][]) {
    const args = op === 0 ? [big, true] : [big];
    timeIt(() => wasm.strict(op, args));
    const mod = timeIt(() => wasm.strict(op, args));
    const tsMs = timeIt(ts);
    console.log(`time ${name} on ${largest.path.split("/").pop()} (${(big.length / 1e6).toFixed(1)} MB): module ${mod.toFixed(1)} ms, TypeScript ${tsMs.toFixed(1)} ms`);
  }
}

check(handed === 0, `handed to the TypeScript: ${handed}`);
console.log(failures === 0 ? "all rhino.wasm checks pass" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
