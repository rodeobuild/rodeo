// LAS point clouds (ASPRS, LAS 1.0 to 1.4), the reading side. parseLas reads the public header, the
// variable-length records (VLRs, and the extended ones at the end of a 1.4 file), and the point records in
// their point data format (0 to 10), each point's position scaled from its integers by the file's scale and
// offset. Colour is kept as 8-bit values; intensity and classification too. Waveform packets and
// near-infrared values are read past and counted, not kept. A compressed file (LAZ) is decoded first by
// readLasFile (laz.ts), which hands the uncompressed file to parseLas; parseLas itself refuses LAZ, since
// decoding is asynchronous. The header's other fields (project, system, software, dates, return counts), the
// coordinate system, the classification names, text, extra bytes descriptions and a COPC index are kept in
// `header`. Every byte offset here is from the ASPRS LAS specification (see docs/formats/las.md).

import type { PointCloud } from "@rodeo.build/vwx/pointcloud";
import { copcInfo, type CopcInfo } from "./copc.ts";
import { decompressLaz, findLaszip, isLaz, laszipOf, type LaszipInfo } from "./laz.ts";
import {
  CLASS_LOOKUP,
  EXTRA_BYTES,
  MATH_WKT,
  TEXT_AREA,
  classLookup,
  extraBytesDescriptions,
  vlrText,
  wktLinearUnit,
  type LasExtraByte,
  type VlrRecord,
} from "./lasVlr.ts";

/** The smallest point record each point data format takes (formats 0 to 10). */
const MIN_RECORD = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];
/** The formats that carry a waveform packet (4, 5, 9, 10): read past, counted. */
const WAVEFORM = new Set([4, 5, 9, 10]);
/** Where the 16-bit RGB sits in a record, for the formats that carry colour (2, 3, 5, 7, 8, 10). */
const RGB_AT: Readonly<Record<number, number>> = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 };
/** Where the near-infrared value sits, for formats 8 and 10. */
const NIR_AT: Readonly<Record<number, number>> = { 8: 36, 10: 36 };
/** The user ID of the LASzip VLR, which marks a file whose points are compressed. */
const LASZIP_USER = "laszip encoded";
/** The GeoTIFF key directory records (user LASF_Projection) and the WKT coordinate system record (2112). */
const GEO_KEYS = 34735;
const GEO_DOUBLES = 34736;
const GEO_ASCII = 34737;
const WKT_RECORD = 2112;
/** The GeoTIFF keys read here: the model type, the projected and geographic systems, the datum, and the units. */
const KEY_MODEL = 1024;
const KEY_GEOGRAPHIC = 2048;
const KEY_DATUM = 2050;
const KEY_CITATION = 1026;
const KEY_PROJECTED = 3072;
const KEY_LINEAR_UNITS = 3076;
const KEY_VERTICAL_UNITS = 4099;

/** A point cloud as the LAS reader gives it: the cloud, and the rest of the header it kept. */
export interface LasCloud extends PointCloud {
  header: LasHeader;
}

/** The header fields and records a read keeps, in the file's own terms (see the header's byte offsets in the ledger). */
export interface LasHeader {
  /** the file source ID (bytes 4 and 5), 0 when the file names none */
  sourceId: number;
  /** bit 0 of the global encoding: the GPS time is standard time (else GPS week time) */
  standardGpsTime: boolean;
  /** bit 4 of the global encoding: the coordinate system is WKT (else GeoTIFF keys) */
  wktCrs: boolean;
  /** the project ID (bytes 8 to 23) as a GUID, when it is not all zero */
  projectId?: string;
  /** the system identifier (bytes 26 to 57) and the generating software (58 to 89), when they are set */
  systemId?: string;
  software?: string;
  /** the creation day of the year and year (bytes 90 to 93), when the file names them */
  created?: { day: number; year: number };
  /** the point count by return, 1 to 5 (1.0 to 1.3) or 1 to 15 (1.4) */
  pointsByReturn: number[];
  /** the bounds the header declares, in the file's units: max X, min X, max Y, min Y, max Z, min Z */
  declaredBounds: number[];
  /** the coordinate system's length unit and the vertical unit, where they differ (heights are scaled to x and y's unit) */
  linearUnit?: string;
  verticalUnit?: string;
  /** the GeoTIFF keys the file has, by their names, when it has any */
  geoKeys?: { model?: number; projected?: number; geographic?: number; datum?: number; citation?: string };
  /** the classification names the file gives, by code (LASF_Spec record 0) */
  classNames?: Map<number, string>;
  /** the text area description (LASF_Spec record 3) */
  textArea?: string;
  /** the extra bytes the points carry, as described (LASF_Spec record 4); their values are skipped */
  extraBytes: LasExtraByte[];
  /** the OGC math transform WKT (LASF_Projection record 2111) */
  mathWkt?: string;
  /** the LASzip record of a compressed file, as readLasFile decoded it */
  laz?: LaszipInfo;
  /** the COPC index of a COPC file */
  copc?: CopcInfo;
}

/** The text in `bytes` at `at`, up to `len` bytes, with its NUL and space padding taken off. */
function text(bytes: Uint8Array, at: number, len: number): string {
  return vlrText(bytes, at, len);
}

/** A 64-bit unsigned field as a number (exact below 2^53, which any real point count is). */
function u64(dv: DataView, at: number): number {
  return Number(dv.getBigUint64(at, true));
}

/** A GUID as its text: the first three fields little-endian, the last eight bytes as they are. */
function guid(bytes: Uint8Array, at: number): string | undefined {
  if (bytes.subarray(at, at + 16).every((b) => b === 0)) return undefined;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hex = (n: number, digits: number) => n.toString(16).padStart(digits, "0");
  const tail = Array.from(bytes.subarray(at + 8, at + 16), (b) => hex(b, 2)).join("");
  return `${hex(dv.getUint32(at, true), 8)}-${hex(dv.getUint16(at + 4, true), 4)}-${hex(dv.getUint16(at + 6, true), 4)}-${tail.slice(0, 4)}-${tail.slice(4)}`;
}

/** The GeoTIFF keys of a key directory: the ones Rodeo names, with the citation text when the file has it. */
function geoKeysOf(keys: Uint8Array, ascii: Uint8Array | undefined): { values: Map<number, number>; citation?: string } {
  const values = new Map<number, number>();
  let citation: string | undefined;
  if (keys.length < 8) return { values };
  const dv = new DataView(keys.buffer, keys.byteOffset, keys.byteLength);
  const numKeys = dv.getUint16(6, true);
  for (let k = 0; k < numKeys && 8 + k * 8 + 8 <= keys.length; k++) {
    const at = 8 + k * 8;
    const id = dv.getUint16(at, true);
    const location = dv.getUint16(at + 2, true);
    const value = dv.getUint16(at + 6, true);
    if (location !== 0) {
      if (id === KEY_CITATION && location === GEO_ASCII && ascii) citation = text(ascii, value, 256);
      continue;
    }
    if (value !== 32767) values.set(id, value);
  }
  return { values, citation };
}

/** The EPSG unit codes Rodeo knows, in metres per unit. */
const GEO_LINEAR_UNITS: Record<number, { m: number; name: string }> = {
  9001: { m: 1, name: "metres" },
  9002: { m: 0.3048, name: "feet" },
  9003: { m: 1200 / 3937, name: "US survey feet" },
  9036: { m: 1000, name: "kilometres" },
};

/** The GeoTIFF keys of a file's records, or undefined when it has none. */
function geoKeyRecords(records: VlrRecord[]): { values: Map<number, number>; citation?: string } | undefined {
  const keys = records.find((r) => r.user === "LASF_Projection" && r.id === GEO_KEYS);
  if (!keys) return undefined;
  const ascii = records.find((r) => r.user === "LASF_Projection" && r.id === GEO_ASCII)?.data;
  return geoKeysOf(keys.data, ascii);
}

/** The part of a WKT text before its vertical system (VERT_CS), which holds the horizontal one. */
function horizontalPart(wkt: string): string {
  const v = wkt.search(/VERT(_CS|CRS)\s*\[/);
  return v < 0 ? wkt : wkt.slice(0, v);
}

/** The length unit of x and y, from the coordinate system: the WKT's first length UNIT, else the GeoTIFF ProjLinearUnitsGeoKey. */
function linearUnit(records: VlrRecord[]): { m: number; name: string } | undefined {
  const wkt = records.find((r) => r.user === "LASF_Projection" && r.id === WKT_RECORD);
  if (wkt) return wktLinearUnit(horizontalPart(text(wkt.data, 0, wkt.data.length)));
  const code = geoKeyRecords(records)?.values.get(KEY_LINEAR_UNITS);
  return code === undefined ? undefined : GEO_LINEAR_UNITS[code];
}

/** The unit of heights: the WKT's vertical system's UNIT, else the GeoTIFF VerticalUnitsGeoKey (4099). */
function verticalUnit(records: VlrRecord[]): { m: number; name: string } | undefined {
  const wkt = records.find((r) => r.user === "LASF_Projection" && r.id === WKT_RECORD);
  if (wkt) {
    const all = text(wkt.data, 0, wkt.data.length);
    const v = all.search(/VERT(_CS|CRS)\s*\[/);
    return v < 0 ? undefined : wktLinearUnit(all.slice(v));
  }
  const code = geoKeyRecords(records)?.values.get(KEY_VERTICAL_UNITS);
  return code === undefined ? undefined : GEO_LINEAR_UNITS[code];
}

/** The coordinate system the file names: its WKT record, else a summary of its GeoTIFF keys. */
function findCrs(records: VlrRecord[], warnings: string[]): string | undefined {
  const wkt = records.find((r) => r.user === "LASF_Projection" && r.id === WKT_RECORD);
  if (wkt) return text(wkt.data, 0, wkt.data.length) || undefined;
  const geo = geoKeyRecords(records);
  if (!geo) return undefined;
  const { values, citation } = geo;
  const projected = values.get(KEY_PROJECTED);
  const geographic = values.get(KEY_GEOGRAPHIC);
  if (projected !== undefined) return `EPSG:${projected}`;
  if (geographic !== undefined) return `EPSG:${geographic}`;
  if (citation) return `GeoTIFF: ${citation}`;
  warnings.push("the GeoTIFF coordinate keys name no EPSG code");
  return undefined;
}

/**
 * Parses a LAS file (1.0 to 1.4, point formats 0 to 10) into a point cloud, in the file's own units with
 * its scale and offset applied. Throws an Error that says what is wrong with a file it cannot read. A
 * compressed (LAZ) file is refused here: readLasFile decodes it first.
 */
export function parseLas(bytes: Uint8Array): LasCloud {
  if (bytes.length < 227) throw new Error(`not a LAS file: ${bytes.length} bytes is shorter than the 227-byte public header`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (text(bytes, 0, 4) !== "LASF") throw new Error("not a LAS file: there is no LASF signature at its start");
  const major = bytes[24];
  const minor = bytes[25];
  if (major !== 1 || minor > 4) throw new Error(`LAS ${major}.${minor} is not a version Rodeo reads (LAS 1.0 to 1.4)`);
  const headerSize = dv.getUint16(94, true);
  const minHeader = minor >= 4 ? 375 : minor >= 3 ? 235 : 227;
  if (headerSize < minHeader || headerSize > bytes.length) {
    throw new Error(`LAS ${major}.${minor} header says ${headerSize} bytes; a ${major}.${minor} header is ${minHeader} bytes and the file is ${bytes.length}`);
  }
  const formatByte = bytes[104];
  if (formatByte & 0x80) {
    throw new Error("this LAS file is compressed (LAZ): read it with readLasFile, which decodes LAZ");
  }
  const format = formatByte & 0x3f;
  if (format > 10) throw new Error(`LAS point data format ${format} is not one of the formats 0 to 10`);
  const recordLength = dv.getUint16(105, true);
  const legacyCount = dv.getUint32(107, true);
  const offsetToPoints = dv.getUint32(96, true);
  const vlrCount = dv.getUint32(100, true);
  const scale = [dv.getFloat64(131, true), dv.getFloat64(139, true), dv.getFloat64(147, true)];
  const offset = [dv.getFloat64(155, true), dv.getFloat64(163, true), dv.getFloat64(171, true)];
  for (const s of scale) {
    if (!Number.isFinite(s) || s === 0) throw new Error(`LAS scale factor ${s} is zero or not a number`);
  }
  for (const o of offset) {
    if (!Number.isFinite(o)) throw new Error("LAS offset is not a number");
  }

  // The variable-length records follow the header: 54 bytes of header each, then their data.
  // A record that runs past the end stops the list there: the points are found from the header's offset,
  // so they are still read, and the warning says the rest of the records are missing.
  const records: VlrRecord[] = [];
  const damaged: string[] = [];
  let at = headerSize;
  for (let i = 0; i < vlrCount; i++) {
    if (at + 54 > bytes.length || at + 54 + dv.getUint16(at + 20, true) > bytes.length) {
      damaged.push(`the header declares ${vlrCount} variable-length records but only ${i} fit in the file; the rest are skipped`);
      break;
    }
    const len = dv.getUint16(at + 20, true);
    records.push({ user: text(bytes, at + 2, 16), id: dv.getUint16(at + 18, true), data: bytes.subarray(at + 54, at + 54 + len) });
    at += 54 + len;
  }
  // The extended records at the end of a 1.4 file: a 60-byte header each, with a 64-bit length.
  if (minor >= 4) {
    const evlrAt = u64(dv, 235);
    const evlrCount = dv.getUint32(243, true);
    let e = evlrAt;
    for (let i = 0; i < evlrCount && evlrAt > 0; i++) {
      if (e + 60 > bytes.length) throw new Error("the file ends inside its extended variable-length records");
      const len = u64(dv, e + 20);
      if (e + 60 + len > bytes.length) throw new Error("an extended variable-length record runs past the end of the file");
      records.push({ user: text(bytes, e + 2, 16), id: dv.getUint16(e + 18, true), data: bytes.subarray(e + 60, e + 60 + len) });
      e += 60 + len;
    }
  }
  if (records.some((r) => r.user === LASZIP_USER)) {
    throw new Error("this LAS file is compressed (LAZ, a LASzip record is in it): read it with readLasFile, which decodes LAZ");
  }

  const declared = minor >= 4 && u64(dv, 247) > 0 ? u64(dv, 247) : legacyCount;
  if (offsetToPoints < headerSize || offsetToPoints > bytes.length) {
    throw new Error(`the header puts the points at byte ${offsetToPoints}, past the ${bytes.length} bytes of the file: the file is short or truncated`);
  }
  // A file cut short keeps the whole points it holds; the header's count is not trusted past the end.
  const held = Math.floor((bytes.length - offsetToPoints) / recordLength);
  const count = Math.min(declared, held);
  if (recordLength < MIN_RECORD[format]) {
    throw new Error(`point data format ${format} needs at least ${MIN_RECORD[format]} bytes per point; the header says ${recordLength}`);
  }

  const warnings: string[] = [...damaged];
  if (count < declared) warnings.push(`the header says ${declared} points but the file holds ${count}; the rest are missing`);
  const version = `LAS ${major}.${minor}`;
  const crs = findCrs(records, warnings);
  // x, y and z in the coordinate system's length unit; a vertical unit that differs scales z to it below.
  const unit = linearUnit(records);
  const vUnit = verticalUnit(records);
  const horizontalM = unit?.m ?? 1;
  const zFactor = vUnit ? vUnit.m / horizontalM : 1;
  if (unit && unit.m !== 1) warnings.push(`lengths in ${unit.name}, from the coordinate system`);
  if (vUnit && zFactor !== 1) warnings.push(`heights in ${vUnit.name} scaled to ${unit?.name ?? "metres"} to match x and y`);
  // The records not used, counted by user ID and record ID. Those read into the header are left out.
  const readRecord = (r: VlrRecord): boolean =>
    (r.user === "LASF_Projection" && (r.id === GEO_KEYS || r.id === GEO_DOUBLES || r.id === GEO_ASCII || r.id === WKT_RECORD || r.id === MATH_WKT)) ||
    (r.user === "LASF_Spec" && (r.id === CLASS_LOOKUP || r.id === TEXT_AREA || r.id === EXTRA_BYTES)) ||
    (r.user === "copc" && (r.id === 1 || r.id === 1000));
  const unread = new Map<string, number>();
  for (const r of records) {
    if (readRecord(r)) continue;
    const key = `"${r.user || "(no user)"}" ${r.id}`;
    unread.set(key, (unread.get(key) ?? 0) + 1);
  }
  if (unread.size > 0) {
    const total = [...unread.values()].reduce((a, b) => a + b, 0);
    const listed = [...unread].slice(0, 5).map(([k, n]) => `${k}${n > 1 ? ` x${n}` : ""}`);
    warnings.push(`${total} variable-length records not read (user and record ID): ${listed.join(", ")}${unread.size > 5 ? ", ..." : ""}`);
  }
  if (recordLength > MIN_RECORD[format]) warnings.push(`${recordLength - MIN_RECORD[format]} extra bytes per point skipped (extra bytes are not read)`);
  if (WAVEFORM.has(format) && count > 0) warnings.push(`waveform packets (point format ${format}) skipped on ${count} points`);
  if (NIR_AT[format] !== undefined && count > 0) warnings.push(`near-infrared values (point format ${format}) read past, not kept`);
  if (count === 0) warnings.push("the file has no points");

  const xyz = new Float64Array(count * 3);
  const intensity = new Uint16Array(count);
  const classification = new Uint8Array(count);
  const rgbAt = RGB_AT[format];
  const rgb16 = rgbAt !== undefined ? new Uint16Array(count * 3) : undefined;
  let maxChannel = 0;
  const legacy = format <= 5;
  // The extremes of the points in the file's own units (before the unit change), for the declared bounds check.
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const p = offsetToPoints + i * recordLength;
    const raw = [
      dv.getInt32(p, true) * scale[0] + offset[0],
      dv.getInt32(p + 4, true) * scale[1] + offset[1],
      dv.getInt32(p + 8, true) * scale[2] + offset[2],
    ];
    for (let a = 0; a < 3; a++) {
      if (raw[a] < lo[a]) lo[a] = raw[a];
      if (raw[a] > hi[a]) hi[a] = raw[a];
    }
    xyz[i * 3] = raw[0];
    xyz[i * 3 + 1] = raw[1];
    xyz[i * 3 + 2] = raw[2] * zFactor;
    intensity[i] = dv.getUint16(p + 12, true);
    classification[i] = legacy ? bytes[p + 15] & 0x1f : bytes[p + 16];
    if (rgb16 && rgbAt !== undefined) {
      for (let c = 0; c < 3; c++) {
        const v = dv.getUint16(p + rgbAt + c * 2, true);
        rgb16[i * 3 + c] = v;
        if (v > maxChannel) maxChannel = v;
      }
    }
  }

  // The declared bounds against the points: they should agree to a millimetre, else the file's header is wrong.
  const declaredBounds = [dv.getFloat64(179, true), dv.getFloat64(187, true), dv.getFloat64(195, true), dv.getFloat64(203, true), dv.getFloat64(211, true), dv.getFloat64(219, true)];
  if (count > 0 && count === declared) {
    const names = ["max X", "min X", "max Y", "min Y", "max Z", "min Z"];
    const axisOf = [0, 0, 1, 1, 2, 2];
    let worst = 0;
    let worstName = "";
    for (let k = 0; k < 6; k++) {
      const seen = k % 2 === 0 ? hi[axisOf[k]] : lo[axisOf[k]];
      const d = Math.abs(declaredBounds[k] - seen) * horizontalM * 1000;
      if (d > worst) {
        worst = d;
        worstName = names[k];
      }
    }
    if (worst > 1) warnings.push(`the header's bounds differ from the points by up to ${worst.toFixed(1)} mm (${worstName})`);
  }

  const cloud: LasCloud = {
    version,
    count,
    xyz,
    intensity,
    classification,
    mm: 1000 * horizontalM,
    warnings,
    header: headerFields(bytes, dv, records, minor, declaredBounds, unit, vUnit),
  };
  if (crs !== undefined) cloud.crs = crs;
  if (rgb16) {
    // Most writers scale colour to 0..65535, some to 0..255; a file whose largest value is 255 or less
    // is taken as 8-bit, anything else is scaled by its own largest value so its brightest reads 255.
    const rgb = new Uint8Array(count * 3);
    const factor = maxChannel <= 255 ? 1 : 255 / maxChannel;
    for (let k = 0; k < rgb16.length; k++) rgb[k] = Math.min(255, Math.round(rgb16[k] * factor));
    cloud.rgb = rgb;
  }
  return cloud;
}

/** The header fields and the records that describe the points, read from the file's own header and records. */
function headerFields(
  bytes: Uint8Array,
  dv: DataView,
  records: VlrRecord[],
  minor: number,
  declaredBounds: number[],
  unit: { m: number; name: string } | undefined,
  vUnit: { m: number; name: string } | undefined,
): LasHeader {
  const globalEncoding = dv.getUint16(6, true);
  const returns: number[] = [];
  if (minor >= 4) for (let i = 0; i < 15; i++) returns.push(u64(dv, 255 + i * 8));
  else for (let i = 0; i < 5; i++) returns.push(dv.getUint32(111 + i * 4, true));
  const day = dv.getUint16(90, true);
  const year = dv.getUint16(92, true);
  const geo = geoKeyRecords(records);
  const header: LasHeader = {
    sourceId: dv.getUint16(4, true),
    standardGpsTime: (globalEncoding & 1) !== 0,
    wktCrs: (globalEncoding & 16) !== 0,
    pointsByReturn: returns,
    declaredBounds,
    extraBytes: [],
  };
  const project = guid(bytes, 8);
  if (project !== undefined) header.projectId = project;
  const system = text(bytes, 26, 32);
  if (system !== "") header.systemId = system;
  const software = text(bytes, 58, 32);
  if (software !== "") header.software = software;
  if (day !== 0 || year !== 0) header.created = { day, year };
  if (unit) header.linearUnit = unit.name;
  if (vUnit) header.verticalUnit = vUnit.name;
  if (geo) {
    const g: NonNullable<LasHeader["geoKeys"]> = {};
    const model = geo.values.get(KEY_MODEL);
    const projected = geo.values.get(KEY_PROJECTED);
    const geographic = geo.values.get(KEY_GEOGRAPHIC);
    const datum = geo.values.get(KEY_DATUM);
    if (model !== undefined) g.model = model;
    if (projected !== undefined) g.projected = projected;
    if (geographic !== undefined) g.geographic = geographic;
    if (datum !== undefined) g.datum = datum;
    if (geo.citation !== undefined) g.citation = geo.citation;
    header.geoKeys = g;
  }
  const lookup = records.find((r) => r.user === "LASF_Spec" && r.id === CLASS_LOOKUP);
  if (lookup) header.classNames = classLookup(lookup.data);
  const area = records.find((r) => r.user === "LASF_Spec" && r.id === TEXT_AREA);
  if (area) header.textArea = text(area.data, 0, area.data.length);
  const extra = records.find((r) => r.user === "LASF_Spec" && r.id === EXTRA_BYTES);
  if (extra) header.extraBytes = extraBytesDescriptions(extra.data);
  const math = records.find((r) => r.user === "LASF_Projection" && r.id === MATH_WKT);
  if (math) header.mathWkt = text(math.data, 0, math.data.length);
  const laz = findLaszip(records);
  if (laz) header.laz = laz;
  const index = copcInfo(records);
  if (index) header.copc = index;
  return header;
}

/**
 * Reads a LAS or LAZ file into a point cloud: a LAZ file is decoded with laz-perf first (loaded only now),
 * then read as LAS. `wasm` is where the editor serves laz-perf's WebAssembly file in a browser (omit it under Node,
 * where laz-perf finds its own). Throws an Error that says what is wrong with a file it cannot read.
 */
export async function readLasFile(
  bytes: Uint8Array,
  wasm?: string,
  parse: (las: Uint8Array) => LasCloud = parseLas,
): Promise<LasCloud> {
  if (!isLaz(bytes)) return parse(bytes);
  const las = await decompressLaz(bytes, wasm);
  const cloud = parse(las);
  cloud.version = `${cloud.version} (LAZ)`;
  const laszip = laszipOf(bytes);
  if (laszip) cloud.header.laz = laszip;
  return cloud;
}
