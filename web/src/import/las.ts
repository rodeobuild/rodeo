// LAS point clouds (ASPRS, LAS 1.0 to 1.4), the reading side. parseLas reads the public header, the
// variable-length records (VLRs, and the extended ones at the end of a 1.4 file), and the point records
// in their point data format (0 to 10), each point's position scaled from its integers by the file's
// scale and offset. Colour is kept as 8-bit values; intensity and classification too. Waveform packets
// and near-infrared values are read past and counted, not kept. A compressed file (LAZ) is refused,
// since reading LAZ needs a LASzip decoder Rodeo does not have; the message says how to convert it.
// The coordinate system is kept as text: the WKT record when the file has one, else a summary of its
// GeoTIFF keys. Every byte offset here is from the ASPRS LAS specification (see docs/formats/las.md).

import type { PointCloud } from "./pointcloud.ts";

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

/** One record of variable-length metadata: its user ID, record ID and data. */
interface VlrRecord {
  user: string;
  id: number;
  data: Uint8Array;
}

/** The text in `bytes` at `at`, up to `len` bytes, with its NUL and space padding taken off. */
function text(bytes: Uint8Array, at: number, len: number): string {
  let end = at + len;
  while (end > at && (bytes[end - 1] === 0 || bytes[end - 1] === 32)) end--;
  return new TextDecoder().decode(bytes.subarray(at, end));
}

/** A 64-bit unsigned field as a number (exact below 2^53, which any real point count is). */
function u64(dv: DataView, at: number): number {
  return Number(dv.getBigUint64(at, true));
}

/** The GeoTIFF key directory as a short summary: the EPSG code of its projected or geographic system. */
function geoTiffSummary(keys: Uint8Array, ascii: Uint8Array | undefined): string | undefined {
  if (keys.length < 8) return undefined;
  const dv = new DataView(keys.buffer, keys.byteOffset, keys.byteLength);
  const numKeys = dv.getUint16(6, true);
  let projected: number | undefined;
  let geographic: number | undefined;
  let citation: string | undefined;
  for (let k = 0; k < numKeys && 8 + k * 8 + 8 <= keys.length; k++) {
    const at = 8 + k * 8;
    const id = dv.getUint16(at, true);
    const location = dv.getUint16(at + 2, true);
    const value = dv.getUint16(at + 6, true);
    if (location !== 0) {
      if (id === 1026 && location === GEO_ASCII && ascii) citation = text(ascii, value, 256);
      continue;
    }
    if (id === 3072 && value !== 32767) projected = value;
    if (id === 2048 && value !== 32767) geographic = value;
  }
  if (projected !== undefined) return `EPSG:${projected}`;
  if (geographic !== undefined) return `EPSG:${geographic}`;
  return citation ? `GeoTIFF: ${citation}` : undefined;
}

/**
 * Parses a LAS file (1.0 to 1.4, point formats 0 to 10) into a point cloud, in the file's own units with
 * its scale and offset applied. Throws an Error that says what is wrong with a file it cannot read,
 * including a compressed (LAZ) one.
 */
export function parseLas(bytes: Uint8Array): PointCloud {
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
    throw new Error("this LAS file is compressed (LAZ): Rodeo reads LAS only; convert it to .las with LAStools (las2las) or PDAL (pdal translate in.laz out.las)");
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
    throw new Error("this LAS file is compressed (LAZ, a LASzip record is in it): Rodeo reads LAS only; convert it to .las with LAStools (las2las) or PDAL (pdal translate in.laz out.las)");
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
  // x, y and z in the coordinate system's length unit (z is taken in the same unit; a separate vertical unit is not read)
  const unit = linearUnit(records);
  if (unit && unit.m !== 1) warnings.push(`lengths in ${unit.name}, from the coordinate system`);
  // The records not used for the coordinate system, counted by user ID and record ID.
  const unread = new Map<string, number>();
  for (const r of records) {
    if (r.user === "LASF_Projection" && (r.id === GEO_KEYS || r.id === GEO_DOUBLES || r.id === GEO_ASCII || r.id === WKT_RECORD)) continue;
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
  for (let i = 0; i < count; i++) {
    const p = offsetToPoints + i * recordLength;
    xyz[i * 3] = dv.getInt32(p, true) * scale[0] + offset[0];
    xyz[i * 3 + 1] = dv.getInt32(p + 4, true) * scale[1] + offset[1];
    xyz[i * 3 + 2] = dv.getInt32(p + 8, true) * scale[2] + offset[2];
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

  const cloud: PointCloud = { version, count, xyz, intensity, classification, mm: 1000 * (unit?.m ?? 1), warnings };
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

/** The GeoTIFF linear unit codes (EPSG unit of measure) Rodeo knows, in metres per unit. */
const GEO_LINEAR_UNITS: Record<number, { m: number; name: string }> = {
  9001: { m: 1, name: "metres" },
  9002: { m: 0.3048, name: "feet" },
  9003: { m: 1200 / 3937, name: "US survey feet" },
  9036: { m: 1000, name: "kilometres" },
};

/**
 * The length unit of x and y, from the coordinate system: the WKT record's first length UNIT (the
 * horizontal one; angular units are passed over), else the GeoTIFF ProjLinearUnitsGeoKey (3076).
 * Undefined when the file names none, and LAS then means metres. A US state plane file in feet is the
 * common case this is for (PDAL's autzen sample, EPSG:2992, is in international feet).
 */
function linearUnit(records: VlrRecord[]): { m: number; name: string } | undefined {
  const wkt = records.find((r) => r.user === "LASF_Projection" && r.id === WKT_RECORD);
  if (wkt) {
    for (const u of text(wkt.data, 0, wkt.data.length).matchAll(/(?:LENGTH)?UNIT\s*\[\s*"([^"]+)"\s*,\s*([0-9.eE+-]+)/g)) {
      if (/degree|radian|grad|arc|second|minute/i.test(u[1])) continue;
      const m = Number(u[2]);
      if (!(m > 0)) return undefined;
      return { m, name: /us survey/i.test(u[1]) ? "US survey feet" : /foot|feet/i.test(u[1]) ? "feet" : m === 1 ? "metres" : u[1] };
    }
    return undefined;
  }
  const keys = records.find((r) => r.user === "LASF_Projection" && r.id === GEO_KEYS)?.data;
  if (!keys || keys.length < 8) return undefined;
  const dv = new DataView(keys.buffer, keys.byteOffset, keys.byteLength);
  for (let k = 0; k < dv.getUint16(6, true) && 16 + k * 8 <= keys.length; k++) {
    const at = 8 + k * 8;
    if (dv.getUint16(at, true) === 3076 && dv.getUint16(at + 2, true) === 0) return GEO_LINEAR_UNITS[dv.getUint16(at + 6, true)];
  }
  return undefined;
}

/** The coordinate system the file names: its WKT record, else a summary of its GeoTIFF keys. */
function findCrs(records: VlrRecord[], warnings: string[]): string | undefined {
  const wkt = records.find((r) => r.user === "LASF_Projection" && r.id === WKT_RECORD);
  if (wkt) return text(wkt.data, 0, wkt.data.length) || undefined;
  const keys = records.find((r) => r.user === "LASF_Projection" && r.id === GEO_KEYS);
  if (!keys) return undefined;
  const ascii = records.find((r) => r.user === "LASF_Projection" && r.id === GEO_ASCII)?.data;
  const summary = geoTiffSummary(keys.data, ascii);
  if (summary === undefined) warnings.push("the GeoTIFF coordinate keys name no EPSG code");
  return summary;
}
