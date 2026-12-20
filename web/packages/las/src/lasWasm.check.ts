// Checks las.wasm (the Rust in ../rust) against read.ts's parseLas: the same point cloud, or the same error, to the bit.
// Run from web/:
//   npx tsx packages/las/src/lasWasm.check.ts </dev/null
// On LAS files built here (every point format 0 to 10, versions 1.0 to 1.4, scale and offset, colour, classes, extra
// bytes, waveform packets, 64-bit counts, extended records, the coordinate system records, the lookup, text area,
// extra bytes and math records, COPC index records), on thousands of made-up files (random records, random header
// fields, and the same files cut short and scrambled), on the LAS samples (LAS_SAMPLES, default
// ~/Desktop/openvwx-scratch/version-samples/las and las-laz-twins; each LAZ sample through readLasFile), and on a
// one-million-point file, timed. Set LAS_WASM_ROUNDS for more made-up files (default 1 round of 4,000). `npx tsx
// scripts/rust.ts check` makes sure las.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { parseLas as parseLasTs, readLasFile as readLasFileTs, type LasCloud } from "./read.ts";
import { parseLas } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../las.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `las.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

type Run = { model: unknown } | { error: string } | { trap: string } | { handed: string };

/** What a reader gives: its value, its error message, a trap, or a hand-off to the TypeScript (counted, not a failure). */
function run(f: () => unknown): Run {
  try {
    return { model: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    if (e instanceof HandedToTypeScript) return { handed: e.message };
    return { error: (e as Error).message };
  }
}

/** A point cloud compared typed array by typed array (Buffer.compare: the bits, -0 and NaN too), the rest with differ. */
function diffClouds(rust: unknown, ts: unknown): string {
  const a = rust as Record<string, unknown>;
  const b = ts as Record<string, unknown>;
  if (Object.keys(a).join() !== Object.keys(b).join()) return `keys ${Object.keys(a).join()} vs ${Object.keys(b).join()}`;
  for (const k of Object.keys(b)) {
    const x = a[k];
    const y = b[k];
    if (ArrayBuffer.isView(y)) {
      if (!ArrayBuffer.isView(x) || x.constructor !== y.constructor || x.byteLength !== y.byteLength) return `${k}: array type or length`;
      if (Buffer.compare(Buffer.from(x.buffer, x.byteOffset, x.byteLength), Buffer.from(y.buffer, y.byteOffset, y.byteLength)) !== 0) {
        return `${k} differs`;
      }
      continue;
    }
    const d = differ(x, y);
    if (d) return `${k}: ${d}`;
  }
  return "";
}

let compared = 0;
let handed = 0;
let firstDiff = "";
/** As run, for a promise. */
async function runAsync(f: () => Promise<unknown>): Promise<Run> {
  try {
    return { model: await f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

/** "" when read.ts and las.wasm agree on `file` (same cloud, or the same message), else what differs. */
function compare(file: Uint8Array, label: string): string {
  const ts = run(() => parseLasTs(file)) as Record<string, unknown>;
  const rust = run(() => wasm.strict(0, [file])) as Record<string, unknown>;
  compared++;
  let d = "";
  if ("trap" in rust) d = `trap: ${String(rust.trap)}`;
  else if ("handed" in rust) {
    handed++;
    return "";
  } else if ("error" in rust || "error" in ts) {
    d = rust.error === ts.error && "error" in rust && "error" in ts ? "" : `rust ${JSON.stringify(rust)} vs ts ${JSON.stringify(ts)}`;
  } else d = diffClouds(rust.model, ts.model);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
  return d;
}

// ---- building LAS files ------------------------------------------------------------------------------------------

const MIN = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];
const enc = new TextEncoder();

interface Vlr {
  user: string;
  id: number;
  data: Uint8Array;
}
interface Build {
  minor: number;
  format: number;
  n: number;
  /** point i: x, y, z in the stored integers' units (already scaled), with the fields of its format */
  pt: (i: number) => { x: number; y: number; z: number; intensity: number; ret: number; cls: number; flags: number; rgb?: [number, number, number] | undefined };
  recordLength?: number;
  scale?: number[];
  offset?: number[];
  vlrs?: Vlr[];
  evlrs?: Vlr[];
  count64?: boolean;
  legacyCount?: number;
  laz?: boolean;
  declared?: number[];
  headerSize?: number;
  vlrCountField?: number;
  sourceId?: number;
  globalEncoding?: number;
  project?: Uint8Array;
  system?: string;
  software?: string;
  day?: number;
  year?: number;
  pointFill?: number;
  /** random edits applied to the whole file afterwards */
  patches?: Array<[number, number]>;
}

function buildLas(b: Build): Uint8Array {
  const hdr = b.headerSize ?? (b.minor >= 4 ? 375 : b.minor >= 3 ? 235 : 227);
  const rl = b.recordLength ?? MIN[b.format]!;
  const scale = b.scale ?? [0.01, 0.01, 0.01];
  const offset = b.offset ?? [1000, 2000, 0];
  const vlrs = b.vlrs ?? [];
  const evlrs = b.evlrs ?? [];
  const pointsAt = hdr + vlrs.reduce((n, v) => n + 54 + v.data.length, 0);
  const evlrAt = pointsAt + b.n * rl;
  const total = evlrAt + evlrs.reduce((t, v) => t + 60 + v.data.length, 0);
  const out = new Uint8Array(Math.max(total, hdr, 400));
  const dv = new DataView(out.buffer);
  out.set(enc.encode("LASF"), 0);
  out[24] = 1;
  out[25] = b.minor;
  dv.setUint16(4, b.sourceId ?? 0, true);
  dv.setUint16(6, b.globalEncoding ?? 0, true);
  if (b.project) out.set(b.project.subarray(0, 16), 8);
  if (b.system) out.set(enc.encode(b.system).subarray(0, 32), 26);
  if (b.software) out.set(enc.encode(b.software).subarray(0, 32), 58);
  dv.setUint16(90, b.day ?? 0, true);
  dv.setUint16(92, b.year ?? 0, true);
  dv.setUint16(94, hdr, true);
  dv.setUint32(96, pointsAt, true);
  dv.setUint32(100, b.vlrCountField ?? vlrs.length, true);
  out[104] = b.format | (b.laz ? 0x80 : 0);
  dv.setUint16(105, rl, true);
  dv.setUint32(107, b.legacyCount ?? b.n, true);
  for (let k = 0; k < 3; k++) {
    dv.setFloat64(131 + 8 * k, scale[k]!, true);
    dv.setFloat64(155 + 8 * k, offset[k]!, true);
  }
  const declared = b.declared ?? [1, 0, 1, 0, 1, 0].map((v, k) => (k === 0 || k === 2 || k === 4 ? 10 : 0) * v);
  for (let k = 0; k < 6; k++) dv.setFloat64(179 + 8 * k, declared[k]!, true);
  if (b.minor >= 4) {
    dv.setBigUint64(235, BigInt(evlrs.length ? evlrAt : 0), true);
    dv.setUint32(243, evlrs.length, true);
    dv.setBigUint64(247, BigInt(b.count64 ? b.n : 0), true);
  }
  let at = hdr;
  for (const v of vlrs) {
    dv.setUint16(at + 18, v.id, true);
    out.set(enc.encode(v.user).subarray(0, 16), at + 2);
    dv.setUint16(at + 20, v.data.length, true);
    out.set(v.data, at + 54);
    at += 54 + v.data.length;
  }
  // a record shorter than the format's own fields is left empty: the file is a made-up one that the reader must refuse
  const writePoints = rl >= MIN[b.format]!;
  for (let i = 0; writePoints && i < b.n; i++) {
    const p = pointsAt + i * rl;
    const pt = b.pt(i);
    out.fill(b.pointFill ?? 0, p, p + rl);
    dv.setInt32(p, Math.round((pt.x - offset[0]!) / scale[0]!), true);
    dv.setInt32(p + 4, Math.round((pt.y - offset[1]!) / scale[1]!), true);
    dv.setInt32(p + 8, Math.round((pt.z - offset[2]!) / scale[2]!), true);
    dv.setUint16(p + 12, pt.intensity, true);
    out[p + 14] = pt.ret;
    if (b.format <= 5) out[p + 15] = (pt.cls & 0x1f) | (pt.flags & 0xe0);
    else {
      out[p + 15] = pt.flags & 0x0f;
      out[p + 16] = pt.cls;
    }
    const rgbAt = ({ 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 } as Record<number, number>)[b.format];
    if (rgbAt !== undefined && pt.rgb) for (let c = 0; c < 3; c++) dv.setUint16(p + rgbAt + 2 * c, pt.rgb[c]!, true);
    if (rl > MIN[b.format]!) out.fill(0xee, p + MIN[b.format]!, p + rl);
  }
  let e = evlrAt;
  for (const v of evlrs) {
    dv.setUint16(e + 18, v.id, true);
    out.set(enc.encode(v.user).subarray(0, 16), e + 2);
    dv.setBigUint64(e + 20, BigInt(v.data.length), true);
    out.set(v.data, e + 60);
    e += 60 + v.data.length;
  }
  for (const [where, value] of b.patches ?? []) if (where < out.length) out[where] = value;
  return out;
}

// ---- the check's own files --------------------------------------------------------------------------------------

const geoKeysBytes = (...keys: number[][]): Uint8Array => {
  const u = new Uint16Array(4 + keys.length * 4);
  u.set([1, 1, 0, keys.length]);
  keys.forEach((k, i) => u.set(k, 4 + i * 4));
  return new Uint8Array(u.buffer);
};
const text = (s: string): Uint8Array => enc.encode(s);
const flatPoints = (_n: number, step = 0.25) => (i: number) => ({
  x: 1000 + (i % 17) * step,
  y: 2000 + Math.floor(i / 17) * step,
  z: 5 + (i % 5) * 0.5,
  intensity: (i * 997) % 65536,
  ret: 1 + (i % 3),
  cls: i % 32,
  flags: (i % 4) * 32,
  rgb: [(i * 4099) % 65536, (i * 61) % 65536, 300] as [number, number, number],
});

const FIXED: Array<{ name: string; file: Uint8Array }> = [];
const addFixed = (name: string, file: Uint8Array) => FIXED.push({ name, file });
for (let f = 0; f <= 10; f++) {
  const minor = f >= 6 ? 4 : f >= 4 ? 3 : f >= 2 ? 2 : 0;
  addFixed(`format ${f} version 1.${minor}`, buildLas({ minor, format: f, n: 12, pt: flatPoints(12) }));
}
addFixed(
  "1.4 with WKT, unit, lookup, text, extra bytes, math and COPC",
  buildLas({
    minor: 4,
    format: 6,
    n: 8,
    pt: flatPoints(8),
    vlrs: [
      { user: "LASF_Projection", id: 2112, data: text('PROJCS["NAD83 / UTM zone 10N",UNIT["metre",1],VERT_CS["NAVD88",UNIT["US survey foot",0.3048006096012192]]]') },
      { user: "LASF_Spec", id: 0, data: new Uint8Array(16 * 3).map((_v, i) => (i % 16 === 0 ? [2, 9, 7][i / 16]! : i % 16 > 1 ? 65 + (i % 16) : 0)) },
      { user: "LASF_Spec", id: 3, data: text("text area   ") },
      { user: "LASF_Spec", id: 4, data: new Uint8Array(192) },
      { user: "LASF_Projection", id: 2111, data: text("MATH") },
      { user: "copc", id: 1, data: new Uint8Array(160) },
      { user: "copc", id: 1000, data: new Uint8Array(64) },
    ],
    evlrs: [{ user: "x", id: 9, data: new Uint8Array([1, 2, 3]) }],
    count64: true,
  }),
);
addFixed(
  "GeoTIFF keys, EPSG code and citation",
  buildLas({
    minor: 2,
    format: 1,
    n: 3,
    pt: flatPoints(3),
    vlrs: [
      { user: "LASF_Projection", id: 34735, data: geoKeysBytes([1024, 0, 1, 1], [3076, 0, 1, 9002], [3072, 0, 1, 32612], [1026, 34737, 5, 0]) },
      { user: "LASF_Projection", id: 34737, data: text("UTM 12N|") },
    ],
  }),
);
addFixed(
  "GeoTIFF keys without an EPSG code",
  buildLas({ minor: 2, format: 0, n: 1, pt: flatPoints(1), vlrs: [{ user: "LASF_Projection", id: 34735, data: geoKeysBytes([1024, 0, 1, 1]) }] }),
);
addFixed(
  "units in feet and a vertical unit that differs, a bounds error",
  buildLas({
    minor: 0,
    format: 0,
    n: 5,
    pt: flatPoints(5),
    declared: [1011, 1000, 2004, 2000, 9, 0],
    vlrs: [{ user: "LASF_Projection", id: 2112, data: text('PROJCS["x",UNIT["foot",0.3048]],VERT_CS["y",UNIT["US survey foot",0.3048006096012192]]') }],
  }),
);
addFixed(
  "colour scaled to 8 bits and an 8-bit file",
  buildLas({ minor: 2, format: 3, n: 4, pt: (i) => ({ ...flatPoints(4)(i), rgb: [i * 60, 255, 0] }) }),
);
addFixed(
  "extra bytes, waveform packets, NIR and a count that runs past the file",
  buildLas({ minor: 4, format: 10, n: 6, recordLength: 80, legacyCount: 1000, count64: false, pt: flatPoints(6), pointFill: 0xab }),
);
addFixed("a file with no points", buildLas({ minor: 1, format: 1, n: 0, pt: flatPoints(0) }));

const REFUSED: Array<{ name: string; file: Uint8Array }> = [];
const addRefused = (name: string, file: Uint8Array) => REFUSED.push({ name, file });
const base = buildLas({ minor: 2, format: 0, n: 3, pt: flatPoints(3) });
addRefused("too short", base.subarray(0, 100));
addRefused("no LASF signature", (() => { const c = base.slice(); c[1] = 0x58; return c; })());
addRefused("version 1.5", (() => { const c = base.slice(); c[25] = 5; return c; })());
addRefused("version 2.0", (() => { const c = base.slice(); c[24] = 2; return c; })());
addRefused("header size short", (() => { const c = base.slice(); new DataView(c.buffer).setUint16(94, 100, true); return c; })());
addRefused("compressed flag", (() => { const c = base.slice(); c[104] |= 0x80; return c; })());
addRefused("format 11", (() => { const c = base.slice(); c[104] = 11; return c; })());
addRefused("scale zero", (() => { const c = base.slice(); new DataView(c.buffer).setFloat64(131, 0, true); return c; })());
addRefused("scale NaN", (() => { const c = base.slice(); new DataView(c.buffer).setFloat64(139, NaN, true); return c; })());
addRefused("offset infinite", (() => { const c = base.slice(); new DataView(c.buffer).setFloat64(155, Infinity, true); return c; })());
addRefused("points past the file", (() => { const c = base.slice(); new DataView(c.buffer).setUint32(96, base.length + 10, true); return c; })());
addRefused("record length too short", (() => { const c = base.slice(); new DataView(c.buffer).setUint16(105, 10, true); return c; })());
addRefused("a LASzip record", buildLas({ minor: 2, format: 0, n: 1, pt: flatPoints(1), vlrs: [{ user: "laszip encoded", id: 22204, data: new Uint8Array(8) }] }));
addRefused("LAZ compressed flag", buildLas({ minor: 2, format: 0, n: 1, pt: flatPoints(1), laz: true }));
addRefused("1.4 extended record past the end", (() => {
  const c = buildLas({ minor: 4, format: 6, n: 1, pt: flatPoints(1), evlrs: [{ user: "a", id: 1, data: new Uint8Array(4) }] });
  const dv = new DataView(c.buffer);
  const evlrAt = Number(dv.getBigUint64(235, true));
  dv.setBigUint64(evlrAt + 20, 1000n, true);
  return c;
})());

// ---- made-up files ---------------------------------------------------------------------------------------------

let seed = 1812;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const WKTS = [
  'PROJCS["NAD83 / UTM zone 10N",GEOGCS["NAD83",DATUM["North_American_Datum_1983"]],UNIT["metre",1],AUTHORITY["EPSG","26910"]]',
  'COMPD_CS["x",PROJCS["y",UNIT["US survey foot",0.3048006096012192]],VERT_CS["NAVD88",UNIT["foot",0.3048]]]',
  'PROJCS["z",UNIT["degree",0.0174532925199433],UNIT["kilometre",1000]]',
  'PROJCS["a",UNIT["m",1e0]],VERTCRS["b",UNIT["feet", 0.3048]]',
  'PROJCS["c",UNIT["bad",abc]],VERT_CS ["d",UNIT["x",0]]',
  'PROJCS["e",UNIT["y",-1]],VERT_CS["f",unit["metre",1]]',
  'PROJCS["g",UNIT "h",2.5],VERTCS["i",UNIT["metre",1]]',
  'PROJCS["メートル",UNIT["メートル",1]],VERT_CS["j",UNIT["US survey foot",2]]',
  'LOCAL_CS["k",LENGTHUNIT["foot",0.3048]],VERT_CS["l",UNIT["  ",2]]',
  'PROJCS["m",UNIT[""," 3"],UNIT["n",1.5],VERT_CS[ "o" ,UNIT[ "feet" , 0.3048 ] ]',
  "",
  "VERT_CS",
  'PROJCS["p",UNIT["metre",1e400]]',
];
function randomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = int(256);
  return out;
}
function vlrData(user: string, id: number): Uint8Array {
  if (user === "LASF_Projection" && id === 2112) return text(pick(WKTS));
  if (user === "LASF_Projection" && id === 2111) return text(pick(["MATH", "", "mathé"]));
  if (user === "LASF_Projection" && id === 34737) return rand() < 0.3 ? randomBytes(int(40)) : text(pick(["UTM|", "", "EPSG|NAD83|", "日本|"]));
  if (user === "LASF_Projection" && id === 34735) {
    const keys: number[][] = [];
    const count = int(6);
    for (let k = 0; k < count; k++) {
      keys.push([pick([1024, 1026, 2048, 2050, 3072, 3076, 4099, 1, 65535]), pick([0, 0, 34737, 34736, 7]), int(3), pick([4326, 27700, 9001, 9002, 9003, 9036, 32767, 32612, 0, int(65536)])]);
    }
    if (rand() < 0.1) return new Uint8Array(int(9));
    return geoKeysBytes(...keys);
  }
  if (user === "LASF_Projection" && id === 34736) return randomBytes(int(24));
  if (user === "LASF_Spec" && id === 0) {
    const entries = int(20);
    const d = new Uint8Array(16 * entries + int(8));
    for (let k = 0; k < entries; k++) {
      d[16 * k] = int(256);
      const name = text(pick(["Unclassified", "Ground", "", "High Vegetation", "x", "Wire ", "Ünicode"])).subarray(0, 15);
      d.set(name, 16 * k + 1);
    }
    return d;
  }
  if (user === "LASF_Spec" && id === 3) return rand() < 0.2 ? randomBytes(int(64)) : text(pick(["free text ", "", "tile 7\0\0"]));
  if (user === "LASF_Spec" && id === 4) {
    const entries = int(4);
    const d = new Uint8Array(192 * entries + int(12));
    const dv = new DataView(d.buffer);
    for (let k = 0; k < entries; k++) {
      const at = 192 * k;
      d[at + 2] = pick([0, 1, 2, 3, 5, 10, 11, 20, 30, int(256)]);
      d.set(text(pick(["fudge", "", "scan_angle_x"])).subarray(0, 32), at + 4);
      d.set(text(pick(["a description", ""])).subarray(0, 32), at + 160);
      dv.setFloat64(at + 112, pick([1, 0.01, 0, NaN, rand() * 10]), true);
      dv.setFloat64(at + 136, pick([0, -5, 1e10]), true);
    }
    return d;
  }
  if (user === "copc" && id === 1) {
    const d = new DataView(new ArrayBuffer(pick([160, 40, 39, 0])));
    for (let at = 0; at + 8 <= d.byteLength; at += 8) d.setFloat64(at, pick([0, 1000, 12.5, -3, rand() * 50]), true);
    return new Uint8Array(d.buffer);
  }
  if (user === "copc" && id === 1000) {
    const entries = int(6);
    const d = new DataView(new ArrayBuffer(32 * entries + pick([0, 0, 5])));
    for (let k = 0; k < entries; k++) {
      d.setInt32(32 * k, int(5), true);
      d.setInt32(32 * k + 28, pick([int(1000), -1, 0, -1, int(9)]), true);
    }
    return new Uint8Array(d.buffer);
  }
  if (user === "laszip encoded") return randomBytes(20);
  return randomBytes(int(30));
}
const USERS = ["LASF_Projection", "LASF_Projection", "LASF_Spec", "LASF_Spec", "copc", "copc", "", "other", "(no user)", "LASF_Projection "];
const IDS = [0, 1, 3, 4, 1000, 2111, 2112, 34735, 34736, 34737, 2, 7, 65535];

function randomFile(): Uint8Array {
  const minor = pick([0, 1, 2, 3, 4, 4, 4, 4]);
  const format = int(11);
  const n = pick([0, 1, 2, 3, 5, 8, 12, 20, 40]);
  const vlrs: Vlr[] = [];
  const vlrCount = int(6);
  for (let k = 0; k < vlrCount; k++) {
    const user = pick(USERS);
    const id = rand() < 0.75 ? pick(IDS) : int(65536);
    vlrs.push({ user, id, data: vlrData(user, id) });
  }
  if (rand() < 0.03) vlrs.push({ user: "laszip encoded", id: 22204, data: randomBytes(12) });
  const evlrs: Vlr[] = [];
  if (minor >= 4) for (let k = int(3); k > 0; k--) evlrs.push({ user: pick(USERS), id: pick(IDS), data: vlrData(pick(USERS), pick(IDS)) });
  const scale = pick([[0.01, 0.01, 0.01], [1, 1, 1], [0.001, 0.001, 0.0001], [0, 1, 1], [NaN, 1, 1], [-0.5, 0.5, 2]]);
  const offset = pick([[1000, 2000, 0], [0, 0, 0], [-5, 3, 100], [NaN, 0, 0], [Infinity, 0, 0]]);
  const hdrDefault = minor >= 4 ? 375 : minor >= 3 ? 235 : 227;
  const rl = rand() < 0.85 ? MIN[format]! + int(3) * (rand() < 0.5 ? 0 : int(12)) : int(90);
  const rgbOK = rand() < 0.9;
  const points = (i: number) => {
    const p = flatPoints(n)(i);
    return { ...p, x: p.x + rand() * 3, y: p.y - rand() * 3, z: p.z + pick([0, rand() * 40, -40]), rgb: rgbOK ? p.rgb : undefined };
  };
  const file = buildLas({
    minor,
    format,
    n,
    pt: points,
    recordLength: rl,
    scale,
    offset,
    vlrs,
    evlrs,
    count64: rand() < 0.4,
    legacyCount: rand() < 0.1 ? int(100) : undefined,
    declared: rand() < 0.5 ? [2, 0, 2, 0, 2, 0].map((v, k) => (k % 2 === 0 ? 30 : 0) + v * (k + 1)) : undefined,
    headerSize: rand() < 0.05 ? int(400) : hdrDefault + (rand() < 0.05 ? 4 : 0),
    vlrCountField: rand() < 0.08 ? int(20) : undefined,
    sourceId: int(65536),
    globalEncoding: int(32),
    project: rand() < 0.5 ? randomBytes(16) : new Uint8Array(16),
    system: pick(["", "Riegl", "ALS"]),
    software: pick(["", "Rodeo test writer"]),
    day: pick([0, 0, 120]),
    year: pick([0, 2026]),
    pointFill: pick([0, 0xff, 0xee]),
    laz: rand() < 0.03,
  });
  return file;
}

function scramble(file: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.2) return file.subarray(0, int(file.length + 1));
  const c = file.slice();
  if (r < 0.6) {
    for (let k = 1 + int(4); k > 0; k--) c[int(c.length)] = int(256);
    return c;
  }
  // a header field replaced by a made-up value
  const where = pick([24, 25, 94, 96, 100, 104, 105, 107, 131, 155, 235, 243, 247, 255, 258, 96]);
  if (where + 8 <= c.length) new DataView(c.buffer).setFloat64(where, pick([0, -1, NaN, 1e300, Infinity, 3]), true);
  return c;
}

const rounds = Number(process.env.LAS_WASM_ROUNDS ?? 1);
const MADE = 4000 * rounds;
for (let k = 0; k < MADE; k++) {
  const file = scramble(randomFile());
  compare(file, `made-up file ${k}`);
}
check(!firstDiff, `${MADE.toLocaleString("en")} made-up files, whole, cut and scrambled, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (const { name, file } of FIXED) compare(file, name);
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the refusals: the same message from both
let refusalDiff = "";
for (const { name, file } of REFUSED) {
  if (!("error" in run(() => parseLasTs(file)))) refusalDiff ||= `${name}: read.ts reads it, it is meant to be refused`;
  const d = compare(file, name);
  if (d && !refusalDiff) refusalDiff = `${name}: ${d}`;
}
check(!refusalDiff, `${REFUSED.length} files refused with the same message${refusalDiff ? `: ${refusalDiff}` : ""}`);
firstDiff = "";

// ---- samples -----------------------------------------------------------------------------------------------------

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(las|laz)$/i.test(name)) out.push(p);
  }
  return out;
}
const SAMPLE_ROOT = process.env.LAS_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples`;
const sampleFiles = [join(SAMPLE_ROOT, "las"), join(SAMPLE_ROOT, "las-laz-twins")].filter(existsSync).flatMap((d) => walk(d, []));
let lasSamples = 0;
let lazSamples = 0;
let sampleDiff = "";
for (const p of sampleFiles) {
  const file = readFileSync(p);
  if (/\.laz$/i.test(p)) {
    lazSamples++;
    // a LAZ file is decoded in TypeScript (laz-perf, which may refuse one: that message must match too); the
    // decoded LAS is read by the module through readLasFile's parser, and compared with read.ts's reading of it
    const ts = await runAsync(() => readLasFileTs(file));
    const rust = await runAsync(() => readLasFileTs(file, undefined, (las) => wasm.strict(0, [las]) as LasCloud));
    const d = "error" in ts || "error" in rust ? ("error" in ts && "error" in rust && ts.error === rust.error ? "" : `${JSON.stringify(rust)} vs ${JSON.stringify(ts)}`) : "model" in rust && "model" in ts ? diffClouds(rust.model, ts.model) : `${JSON.stringify(rust)} vs ${JSON.stringify(ts)}`;
    if (d && !sampleDiff) sampleDiff = `${p}: ${d}`;
    continue;
  }
  lasSamples++;
  const d = compare(file, p);
  if (d && !sampleDiff) sampleDiff = `${p}: ${d}`;
}
check(!sampleDiff, `${lasSamples} LAS samples and ${lazSamples} LAZ samples read the same${sampleDiff ? `: ${sampleDiff}` : ""}`);
if (!sampleFiles.length) console.log("no LAS sample folder; samples not compared");

// ---- big, timed --------------------------------------------------------------------------------------------------

{
  const n = 1_000_000;
  const file = buildLas({
    minor: 2,
    format: 3,
    n,
    pt: (i) => ({
      x: 500 + (i % 1000) * 0.37,
      y: 800 + Math.floor(i / 1000) * 0.37,
      z: 12 + Math.sin(i / 300) * 4,
      intensity: (i * 31) % 65536,
      ret: 1,
      cls: i % 20,
      flags: 0,
      rgb: [(i * 257) % 65536, (i * 61) % 65536, (i * 7) % 65536],
    }),
    vlrs: [{ user: "LASF_Projection", id: 2112, data: text('PROJCS["big",UNIT["metre",1]]') }],
  });
  // each reader alone, twice (the first call warms it up; the second is the steady time); the results are compared once
  const times: number[] = [];
  let ts: LasCloud | undefined;
  let rust: LasCloud | undefined;
  for (const reader of ["ts", "wasm", "ts", "wasm"]) {
    const t = performance.now();
    const got = reader === "ts" ? parseLasTs(file) : (wasm.strict(0, [file]) as LasCloud);
    times.push(performance.now() - t);
    if (reader === "ts") ts = got;
    else rust = got;
  }
  const d = diffClouds(rust, ts);
  const [t1, w1, t2, w2] = times.map((x) => x.toFixed(0));
  check(!d, `a ${(file.length / 1e6).toFixed(1)} MB file of ${n.toLocaleString("en")} points reads the same: TypeScript ${t1} ms then ${t2} ms, las.wasm ${w1} ms then ${w2} ms${d ? `: ${d}` : ""}`);
}

// ---- routing -----------------------------------------------------------------------------------------------------

await wasm.use(null);
const routed = FIXED[0]!.file;
check(wasm.call(0, [routed]) === NO_WASM && !diffClouds(parseLas(routed), parseLasTs(routed)), "with no module, parseLas is read.ts's");
await wasm.use(bytes);
check(!diffClouds(parseLas(routed), parseLasTs(routed)) && wasm.inUse(), "with the module, parseLas gives the same cloud");
await wasm.use(null);

console.log(`\n${compared.toLocaleString("en")} files compared, ${handed} handed to the TypeScript`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
