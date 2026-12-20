// Checks shapefile.wasm (the Rust in ../rust) against read.ts: the same sets, records, tables, projections and index
// notes, or the same error, to the bit. Run from web/:
//   npx tsx packages/shapefile/src/shapefileWasm.check.ts </dev/null
// On .shp, .shx, .dbf (with memo files and code pages), .prj and zip sets made up here (every shape type, Z and M,
// MultiPatch parts, damaged and short records, dBase and Visual FoxPro fields, every code page), each also cut short
// and scrambled; on SHAPE_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/shp, folder by folder); on a
// 100,000-polygon set, timed TS against wasm, each alone; and on the routing. Set SHP_WASM_ROUNDS for more made-up
// files (default 1). `npx tsx scripts/rust.ts check` makes sure shapefile.wasm was built from the Rust as it is.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { checkIndex as checkIndexTs, parseDbf as parseDbfTs, parsePrj as parsePrjTs, parseShp as parseShpTs, readShapefiles as readShapefilesTs, type MemoFile, type Shapefile } from "./read.ts";
import { checkIndex, parseDbf, parsePrj, parseShp, readShapefiles } from "./index.ts";
import { expandSets, expandShpRead } from "./compact.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../shapefile.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `shapefile.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ----------------------------------------------------------------------------------------------------

type Outcome = { ok: true; value: unknown } | { ok: false; message: string; trap: boolean };

function outcome(f: () => unknown): Outcome {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    const trap = e instanceof WebAssembly.RuntimeError;
    return { ok: false, message: trap ? e.message : e instanceof Error ? e.message : String(e), trap };
  }
}

/** "" when the Rust gives read.ts's value (or the same error message), else what differs. A trap is a failure. */
function same(rust: () => unknown, ts: () => unknown): string {
  const t = outcome(ts);
  const r = outcome(rust);
  if (!r.ok && r.trap) return `trap: ${r.message}`;
  if (t.ok !== r.ok) return `ts ${t.ok ? "gave a value" : `threw "${t.message}"`}, rust ${r.ok ? "gave a value" : `threw "${r.message}"`}`;
  if (!t.ok && !r.ok) return t.message === r.message ? "" : `messages: ts "${t.message}", rust "${r.message}"`;
  if (!t.ok || !r.ok) return "";
  return differ(r.value, t.value) || "";
}

/** The sets in the order readShapefiles gives them (the TypeScript sorts by name; so does the routed function). */
const sortSets = (sets: unknown): unknown => (sets as Shapefile[]).sort((a, b) => a.name.localeCompare(b.name));

let compared = 0;
let firstDiff = "";
function compare(label: string, rust: () => unknown, ts: () => unknown): void {
  compared++;
  const d = same(rust, ts);
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

// ---- the byte builders (as shapefile.check.ts builds its files) -----------------------------------------------------

type P = [number, number, number?, number?];
const NO_M = -1e39;

function shpFile(type: number, records: Uint8Array[]): Uint8Array {
  const len = 100 + records.reduce((n, r) => n + 8 + r.length, 0);
  const out = new Uint8Array(len);
  const v = new DataView(out.buffer);
  v.setInt32(0, 9994, false);
  v.setInt32(24, len / 2, false);
  v.setInt32(28, 1000, true);
  v.setInt32(32, type, true);
  let at = 100;
  records.forEach((r, i) => {
    v.setInt32(at, i + 1, false);
    v.setInt32(at + 4, r.length / 2, false);
    out.set(r, at + 8);
    at += 8 + r.length;
  });
  return out;
}

function shxFile(shp: Uint8Array): Uint8Array {
  const v = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  const records: { offset: number; length: number }[] = [];
  for (let at = 100; at + 8 <= shp.length; ) {
    const length = v.getInt32(at + 4, false) * 2;
    records.push({ offset: at, length });
    at += 8 + Math.max(0, length);
  }
  const out = new Uint8Array(100 + 8 * records.length);
  const w = new DataView(out.buffer);
  w.setInt32(0, 9994, false);
  w.setInt32(24, out.length / 2, false);
  w.setInt32(28, 1000, true);
  w.setInt32(32, v.getInt32(32, true), true);
  records.forEach((r, i) => {
    w.setInt32(100 + 8 * i, r.offset / 2, false);
    w.setInt32(104 + 8 * i, r.length / 2, false);
  });
  return out;
}

function polyRec(type: number, parts: P[][], opts: { partTypes?: number[]; withM?: boolean } = {}): Uint8Array {
  const pts = parts.flat();
  const n = pts.length;
  const np = parts.length;
  const isZ = type === 13 || type === 15 || type === 31;
  const isM = type === 23 || type === 25;
  const withM = isM || (isZ && !!opts.withM);
  const kinds = type === 31 ? 4 * np : 0;
  const size = 44 + 4 * np + kinds + 16 * n + (isZ ? 16 + 8 * n : 0) + (withM ? 16 + 8 * n : 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  [xs.reduce((a, b) => Math.min(a, b), Infinity), ys.reduce((a, b) => Math.min(a, b), Infinity), xs.reduce((a, b) => Math.max(a, b), -Infinity), ys.reduce((a, b) => Math.max(a, b), -Infinity)].forEach((b, i) =>
    v.setFloat64(4 + 8 * i, b, true),
  );
  v.setInt32(36, np, true);
  v.setInt32(40, n, true);
  let start = 0;
  parts.forEach((p, i) => {
    v.setInt32(44 + 4 * i, start, true);
    start += p.length;
  });
  if (type === 31) opts.partTypes?.forEach((t, i) => v.setInt32(44 + 4 * np + 4 * i, t, true));
  const first = 44 + 4 * np + kinds;
  pts.forEach((p, i) => {
    v.setFloat64(first + 16 * i, p[0], true);
    v.setFloat64(first + 16 * i + 8, p[1], true);
  });
  let at = first + 16 * n;
  if (isZ) {
    const zs = pts.map((p) => p[2] ?? 0);
    v.setFloat64(at, Math.min(...zs), true);
    v.setFloat64(at + 8, Math.max(...zs), true);
    zs.forEach((z, i) => v.setFloat64(at + 16 + 8 * i, z, true));
    at += 16 + 8 * n;
  }
  if (withM) {
    const ms = pts.map((p) => p[3] ?? NO_M);
    v.setFloat64(at, Math.min(...ms), true);
    v.setFloat64(at + 8, Math.max(...ms), true);
    ms.forEach((m, i) => v.setFloat64(at + 16 + 8 * i, m, true));
  }
  return out;
}

function pointRec(type: number, x: number, y: number, z = 0, m = NO_M): Uint8Array {
  const size = type === 1 ? 20 : type === 21 ? 28 : 36;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  v.setFloat64(4, x, true);
  v.setFloat64(12, y, true);
  if (type === 11) v.setFloat64(20, z, true);
  if (type === 11) v.setFloat64(28, m, true);
  if (type === 21) v.setFloat64(20, m, true);
  return out;
}

function multiRec(type: number, pts: P[]): Uint8Array {
  const n = pts.length;
  const z = type === 18;
  const m = type === 28;
  const size = 40 + 16 * n + (z ? 16 + 8 * n : 0) + (m ? 16 + 8 * n : 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setInt32(0, type, true);
  v.setInt32(36, n, true);
  pts.forEach((p, i) => {
    v.setFloat64(40 + 16 * i, p[0], true);
    v.setFloat64(48 + 16 * i, p[1], true);
  });
  let at = 40 + 16 * n;
  if (z) {
    pts.forEach((p, i) => v.setFloat64(at + 16 + 8 * i, p[2] ?? 0, true));
    at += 16 + 8 * n;
  }
  if (m) pts.forEach((p, i) => v.setFloat64(at + 16 + 8 * i, p[3] ?? NO_M, true));
  return out;
}

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** A dBase table: fields (name, letter, width, decimals), the rows' bytes (each row's values, its delete flag first). */
function table(fields: { name: string; letter: string; length: number; decimals?: number }[], rowBytes: Uint8Array[], ldid = 0, version = 0x30): Uint8Array {
  const headerSize = 32 + 32 * fields.length + 1;
  const recordSize = 1 + fields.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(headerSize + recordSize * rowBytes.length + 1);
  const v = new DataView(out.buffer);
  out[0] = version;
  v.setUint32(4, rowBytes.length, true);
  v.setUint16(8, headerSize, true);
  v.setUint16(10, recordSize, true);
  out[29] = ldid;
  fields.forEach((f, i) => {
    const at = 32 + 32 * i;
    for (let k = 0; k < f.name.length; k++) out[at + k] = f.name.charCodeAt(k);
    out[at + 11] = f.letter.charCodeAt(0);
    out[at + 16] = f.length;
    out[at + 17] = f.decimals ?? 0;
  });
  out[32 + 32 * fields.length] = 0x0d;
  rowBytes.forEach((r, i) => {
    const at = headerSize + recordSize * i;
    out.set(r.subarray(0, recordSize), at);
  });
  return out;
}

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const TYPES = [0, 1, 3, 5, 8, 11, 13, 15, 18, 21, 23, 25, 28, 31, 99];
function coord(): number {
  const k = int(7);
  if (k === 0) return rand() * 360 - 180;
  if (k === 1) return int(20) - 10;
  if (k === 2) return NaN;
  if (k === 3) return -1e39;
  if (k === 4) return 1e-9;
  if (k === 5) return 0;
  return -0;
}

function randomParts(): P[][] {
  const np = int(4);
  const parts: P[][] = [];
  for (let p = 0; p < np; p++) {
    const n = pick([0, 1, 2, 3, 3, 4, 5, 6, 8]);
    const sq = rand() < 0.5;
    const pts: P[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / Math.max(1, n)) * Math.PI * 2;
      const x = sq ? (i % 2) * 3 : Math.cos(a) * (1 + p);
      const y = sq ? Math.floor(i / 2) % 2 : Math.sin(a) * (1 + p);
      pts.push([rand() < 0.05 ? coord() : x, rand() < 0.05 ? coord() : y, rand() * 5, rand() * 9]);
    }
    if (n > 2 && rand() < 0.4) pts.push([pts[0]![0], pts[0]![1], pts[0]![2], pts[0]![3]]);
    parts.push(pts);
  }
  return parts;
}

function randomRecord(type: number): Uint8Array {
  const r = rand();
  if (r < 0.04) return new Uint8Array([0, 0, 0, 0]);
  if (r < 0.06) return Uint8Array.from({ length: int(40) }, () => int(256));
  if (type === 1 || type === 11 || type === 21) return pointRec(type, coord(), coord(), coord(), rand() < 0.5 ? coord() : rand() * 9);
  if (type === 8 || type === 18 || type === 28) return multiRec(type, Array.from({ length: pick([0, 1, 2, 3, 4]) }, () => [coord(), coord(), rand() * 5, rand() * 9] as P));
  if (type === 99) return Uint8Array.from({ length: 4 + int(20) }, () => int(256));
  const parts = randomParts();
  const opts = { partTypes: parts.map(() => pick([0, 1, 2, 3, 4, 5, 6])), withM: rand() < 0.5 };
  const rec = polyRec(type, parts, opts);
  // a record whose counts run past it, or whose parts run back, now and then
  if (rand() < 0.05) new DataView(rec.buffer).setInt32(40, 1000 + int(9000), true);
  if (rec.length >= 48 && rand() < 0.03) new DataView(rec.buffer).setInt32(44, -5 + int(3), true);
  return rec;
}

function randomShp(): Uint8Array {
  const type = pick(TYPES.concat([1, 11, 3, 13, 5, 15, 31]));
  const n = pick([0, 1, 2, 3, 5, 8, 13]);
  const recs = Array.from({ length: n }, () => randomRecord(rand() < 0.85 ? type : pick(TYPES)));
  const shp = shpFile(rand() < 0.9 ? type : pick(TYPES), recs);
  const v = new DataView(shp.buffer);
  if (rand() < 0.03) v.setInt32(24, int(9000) - 2000, false);
  return shp;
}

const LETTERS = ["C", "C", "N", "N", "L", "D", "F", "I", "O", "T", "B", "M", "G", "P", "+", "Q", "*"];
const CPGS = [null, "UTF-8", "utf8", "65001", "1252", "LATIN1", "8859-1", "", "x", "ISO-8859-1"];
const LDIDS = [0, 0x03, 0x57, 0x58, 0xc8, 0x04, 0x13, 0x1c];
const TEXTS = ["abc", "  a b ", "été", "日本", "Ünïcode", "x\u0000y", "", "1234.5", "-0", "NaN", "2020-01-02", "Y", "n"];

function randomCell(letter: string, width: number): Uint8Array {
  const out = new Uint8Array(width);
  const dv = new DataView(out.buffer);
  switch (letter) {
    case "I":
    case "+":
      if (width >= 4) dv.setInt32(0, int(2000) - 1000, true);
      break;
    case "O":
    case "B":
      if (width >= 8) dv.setFloat64(0, rand() < 0.8 ? rand() * 100 : pick([NaN, Infinity, 1e300]), true);
      else out.set(new TextEncoder().encode(String(int(100000))).subarray(0, width), 0);
      break;
    case "T":
      if (width >= 4) dv.setInt32(0, pick([2440588, 2458000, 0, 2440588 + int(40000), 1000000000]), true);
      if (width >= 8) dv.setInt32(4, pick([0, 3600000, 86399999, int(86400000), 0]), true);
      break;
    case "D":
      out.set(new TextEncoder().encode(pick(["20200102", "00000000", "2020-1  ", "        ", "19991231"]).padEnd(width, " ").slice(0, width)), 0);
      break;
    case "L":
      out[0] = pick(["Y", "N", "T", "F", "?", " ", "y", "n"]).charCodeAt(0);
      break;
    case "M":
    case "G":
    case "P":
      out.set(new TextEncoder().encode(pick(["1", "2", "0", "7", "    ", "abc", "1000000000"]).padStart(width, " ").slice(0, width)), 0);
      break;
    default:
      for (let k = 0; k < width; k++) out[k] = rand() < 0.1 ? pick([0, 0x20, 0xe9, 0x80, 0x9f, 0xff, 0x8d]) : 0x30 + int(10);
      if (rand() < 0.5) out.set(new TextEncoder().encode(pick(TEXTS)).subarray(0, width), 0);
  }
  return out;
}

function randomDbf(): { bytes: Uint8Array; cpg: string | null } {
  const nf = int(5);
  const fields = Array.from({ length: nf }, (_, i) => {
    const letter = pick(LETTERS);
    const width = pick([1, 4, 8, 10, 12, 16, 20]);
    return { name: pick(["NAME", "A", "M", "MEMO", "x y", "LONGERNAME99", "ÅÄ", "" ]) + (i ? String(i) : ""), letter, length: width, decimals: int(4) };
  });
  const nr = int(6);
  const rows = Array.from({ length: nr }, () => {
    const row = new Uint8Array(1 + fields.reduce((n, f) => n + f.length, 0));
    row[0] = rand() < 0.1 ? 0x2a : 0x20;
    let at = 1;
    for (const f of fields) {
      row.set(randomCell(f.letter, f.length), at);
      at += f.length;
    }
    return row;
  });
  let bytes = table(fields, rows, pick(LDIDS), pick([0x03, 0x83, 0x8b, 0x30, 0x30, 0x02]));
  const r = rand();
  if (r < 0.05) bytes = bytes.slice(0, int(bytes.length));
  else if (r < 0.08) new DataView(bytes.buffer).setUint16(8, 0xffff - int(5), true);
  else if (r < 0.1) new DataView(bytes.buffer).setUint16(10, 0, true);
  else if (r < 0.12) bytes = bytes.slice(0, 33 + int(20));
  return { bytes, cpg: pick(CPGS) };
}

function randomMemo(): MemoFile | null {
  const r = rand();
  if (r < 0.3) return null;
  if (r < 0.65) {
    // a .dbt: 512-byte blocks, text to a 0x1A
    const b = new Uint8Array(512 * 3);
    b.set(new TextEncoder().encode(pick(["memo text", "日本", "", "a\u0000\u0000", "x"])), 512);
    b[512 + int(20)] = 0x1a;
    return { bytes: b, kind: "dbt" } as unknown as MemoFile;
  }
  if (r < 0.85) {
    // a .fpt: 64-byte blocks, a type and length, big-endian
    const size = pick([64, 512, 0]);
    const b = new Uint8Array(Math.max(8, (size || 64) * 3));
    const v = new DataView(b.buffer);
    v.setUint16(6, size, false);
    v.setUint32(size || 64, pick([1, 1, 2]), false);
    v.setUint32((size || 64) + 4, pick([9, 10, 0, 1000]), false);
    b.set(new TextEncoder().encode("fpt memo"), (size || 64) + 8);
    return { bytes: b.slice(0, int(3) === 0 ? 5 : b.length), kind: "fpt" } as unknown as MemoFile;
  }
  return { bytes: new Uint8Array(int(40)), kind: pick(["dbt", "fpt"]) } as unknown as MemoFile;
}

const WKT_TOKENS = ["PROJCS", "GEOGCS", "GEOGCRS", "PROJCRS", "GEODCRS", "UNIT", "LENGTHUNIT", "DATUM", "DATUMENSEMBLE", "SPHEROID", "ELLIPSOID", "AUTHORITY", "ID", '"EPSG"', '"epsg"', "[", "]", ",", '"', "WGS_1984", "NAD83", '"metre"', '"US_survey_foot"', "1", "0.3048", "1e-3", "-", "+", "4326", "27700", "900913", "32633", "99999999999", " ", "\n", "(", ")", "é", "UNIT[", "ID[", "_", '"x"', '"', "AXIS", "PARAMETER"];
function randomWkt(): string {
  if (rand() < 0.3) return pick(["", "  ", 'PROJCS["British National Grid",GEOGCS["GCS_OSGB_1936",DATUM["D_OSGB_1936",SPHEROID["Airy_1830",6377563.396,299.3249646]]],UNIT["Meter",1.0]],AUTHORITY["EPSG","27700"]]', 'GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],ID["EPSG",4326]]', 'PROJCRS["NAD83 / UTM",ID["EPSG",26919]]', 'PROJCS["x",UNIT["US_survey_foot",0.3048006096]]', 'GEOGCS["x"', 'DATUM["a"', 'PROJCS["",UNIT["",0]]']);
  const n = 2 + int(30);
  return Array.from({ length: n }, () => pick(WKT_TOKENS)).join(rand() < 0.5 ? "" : " ");
}

function randomShx(shp: Uint8Array): Uint8Array {
  const shx = shxFile(shp);
  const r = rand();
  if (r < 0.2) return shx.slice(0, int(shx.length + 1));
  if (r < 0.35) return shx.slice(0, 100 + 8 * int(4));
  if (r < 0.5) {
    const v = new DataView(shx.buffer);
    if (shx.length >= 108) v.setInt32(100 + 8 * int(Math.floor((shx.length - 100) / 8)), int(999) - 400, false);
  }
  return rand() < 0.1 ? Uint8Array.from({ length: int(120) }, () => int(256)) : shx;
}

function damage(b: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.1) return b.slice(0, int(b.length + 1));
  if (r < 0.2 && b.length) {
    const c = b.slice();
    c[int(c.length)] ^= 1 << int(8);
    return c;
  }
  return b;
}

/** A set's files, as a Map from the names readShapefiles picks them up by. */
function randomSet(stem: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const shp = randomShp();
  const names = pick([stem, stem.toUpperCase(), stem.replace(/^./, (c) => c.toUpperCase())]);
  files.set(`${names}.shp`, damage(shp));
  if (rand() < 0.6) files.set(`${names}.shx`, randomShx(shp));
  if (rand() < 0.7) files.set(`${names}.dbf`, damage(randomDbf().bytes));
  if (rand() < 0.3) files.set(`${names}.cpg`, new TextEncoder().encode(pick(["UTF-8", "1252", "", "ISO-8859-1", "﻿UTF-8"])));
  if (rand() < 0.5) files.set(`${names}.prj`, new TextEncoder().encode(randomWkt()));
  const memo = randomMemo();
  if (memo && rand() < 0.15) files.set(`${names}.${memo.kind}`, memo.bytes);
  return files;
}

const ROUNDS = Number(process.env.SHP_WASM_ROUNDS ?? 1);

// ---- parse_shp, parse_dbf, parse_prj, check_index -------------------------------------------------------------------

for (let k = 0; k < 1500 * ROUNDS; k++) {
  const shp = damage(randomShp());
  compare(`shp ${k}`, () => expandShpRead(wasm.strict(1, [shp])), () => parseShpTs(shp));
}
check(!firstDiff, `${(1500 * ROUNDS).toLocaleString("en")} made-up .shp files, whole and damaged, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 1500 * ROUNDS; k++) {
  const { bytes: dbf, cpg } = randomDbf();
  const memo = randomMemo();
  const d = damage(dbf);
  compare(`dbf ${k}`, () => wasm.strict(2, [d, cpg, memo]), () => parseDbfTs(d, cpg, memo));
}
check(!firstDiff, `${(1500 * ROUNDS).toLocaleString("en")} made-up .dbf tables with memos and code pages read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 1500 * ROUNDS; k++) {
  const wkt = randomWkt();
  compare(`prj ${k}`, () => wasm.strict(3, [wkt]), () => parsePrjTs(wkt));
}
check(!firstDiff, `${(1500 * ROUNDS).toLocaleString("en")} made-up .prj texts read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 800 * ROUNDS; k++) {
  const shp = randomShp();
  const shx = randomShx(shp);
  const recs = parseShpTs(shp).records;
  compare(`shx ${k}`, () => wasm.strict(4, [shx, recs]), () => checkIndexTs(shx, recs));
}
check(!firstDiff, `${(800 * ROUNDS).toLocaleString("en")} made-up .shx indexes checked against their .shp read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the sets of files ----------------------------------------------------------------------------------------------

for (let k = 0; k < 1000 * ROUNDS; k++) {
  const files = randomSet(pick(["roads", "Rivers", "b", "a b", "Zones", "lots"]) + (rand() < 0.3 ? "" : String(int(3))));
  if (rand() < 0.3) files.set(`${pick(["second", "Alpha", "ZZ"])}.shp`, damage(randomShp()));
  compare(`set ${k}`, () => sortSets(expandSets(wasm.strict(0, [files]))), () => readShapefilesTs(files));
}
check(!firstDiff, `${(1000 * ROUNDS).toLocaleString("en")} made-up sets of files (with their .shx, .dbf, .cpg, .prj and memo files) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// a zip of a set, with a folder and a macOS resource fork beside it
{
  const inner = randomSet("zipped");
  const entries: [string, Uint8Array][] = [...inner].map(([n, b]) => [`dir/${n}`, b] as [string, Uint8Array]);
  entries.push(["__MACOSX/dir/._zipped.shp", new Uint8Array([0, 5, 16, 7])], ["dir/", new Uint8Array(0)]);
  const zip = zipFiles(entries);
  const files = new Map<string, Uint8Array>([["pack.zip", zip]]);
  compare("zip", () => sortSets(expandSets(wasm.strict(0, [files]))), () => readShapefilesTs(files));
  check(!firstDiff, `a zip of a set, with a folder and a resource fork, reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- the code pages a language byte names -------------------------------------------------------------------------------

// windows-1250 and Mac Roman are decoded by tables in the crate (jsx.rs): every byte from 0x01 to 0xff, in a text field
{
  for (const ldid of [0xc8, 0x04, 0x03, 0x57]) {
    const high = new Uint8Array(129);
    const low = new Uint8Array(129);
    high[0] = low[0] = 0x20;
    for (let i = 0; i < 128; i++) {
      high[1 + i] = 0x80 + i;
      low[1 + i] = i || 0x20;
    }
    const d = table([{ name: "T", letter: "C", length: 128 }], [high, low], ldid);
    compare(`code page 0x${ldid.toString(16)}`, () => wasm.strict(2, [d, null, null]), () => parseDbfTs(d, null, null));
  }
  check(!firstDiff, `the code pages a language byte names (windows-1250, Mac Roman, windows-1252) read every byte the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- public samples ---------------------------------------------------------------------------------------------------

const SAMPLES = process.env.SHAPE_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/shp`;
function folders(dir: string): string[] {
  const out = [dir];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...folders(p));
  }
  return out;
}
{
  let sets = 0;
  for (const dir of folders(SAMPLES)) {
    const files = new Map<string, Uint8Array>();
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isFile() && !/\.(json|tsv)$/i.test(n)) files.set(n, new Uint8Array(readFileSync(p)));
    }
    if (!files.size) continue;
    sets++;
    compare(`sample ${dir}`, () => sortSets(expandSets(wasm.strict(0, [files]))), () => readShapefilesTs(files));
    for (const [n, b] of files) if (/\.shp$/i.test(n)) compare(`sample ${n}`, () => expandShpRead(wasm.strict(1, [b])), () => parseShpTs(b));
  }
  check(!firstDiff, `${sets} sample folders (${SAMPLES}) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
}

// ---- big, timed ---------------------------------------------------------------------------------------------------------

{
  const n = 100_000;
  const recs: Uint8Array[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 400) * 2;
    const y = Math.floor(i / 400) * 2;
    recs.push(polyRec(5, [[[x, y, 0, 1], [x + 1, y, 0, 2], [x + 1, y + 1, 0, 3], [x, y + 1, 0, 4], [x, y, 0, 5]]]));
  }
  const shp = shpFile(5, recs);
  const dbf = table([{ name: "ID", letter: "N", length: 8 }, { name: "NAME", letter: "C", length: 12 }], recs.map((_, i) => cat(new Uint8Array([0x20]), new TextEncoder().encode(String(i).padStart(8)), new TextEncoder().encode(`n${i}`.padEnd(12)))));
  const files = new Map<string, Uint8Array>([["big.shp", shp], ["big.dbf", dbf]]);
  let t = performance.now();
  const ts = readShapefilesTs(files);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = expandSets(wasm.strict(0, [files]));
  const rustMs = performance.now() - t;
  const d = differ(sortSets(rust), ts) || "";
  check(!d, `a ${(shp.length / 1e6).toFixed(1)} MB set of ${n.toLocaleString("en")} polygons reads the same: TypeScript ${tsMs.toFixed(0)} ms, shapefile.wasm ${rustMs.toFixed(0)} ms${d ? `: ${d}` : ""}`);
}

// ---- routing --------------------------------------------------------------------------------------------------------------

await wasm.use(null);
{
  const files = new Map<string, Uint8Array>([["r.shp", shpFile(1, [pointRec(1, 1, 2)])]]);
  check(wasm.call(1, [new Uint8Array(0)]) === NO_WASM && !differ(readShapefiles(files), readShapefilesTs(files)), "with no module, the routed readShapefiles is read.ts's");
  check(!differ(parseShp(files.get("r.shp")!), parseShpTs(files.get("r.shp")!)) && !differ(parsePrj("PROJCS[\"x\"]"), parsePrjTs("PROJCS[\"x\"]")), "with no module, the routed parseShp and parsePrj are read.ts's");
  check(!differ(checkIndex(new Uint8Array(4), []), checkIndexTs(new Uint8Array(4), [])) && !differ(parseDbf(table([], []), null), parseDbfTs(table([], []), null)), "with no module, the routed checkIndex and parseDbf are read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
