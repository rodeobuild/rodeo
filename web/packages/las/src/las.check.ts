// Checks the LAS reader and the point cloud conversion under Node. Run from web/:
//   npx tsx packages/las/src/las.check.ts
// LAS files are built here in code, in every point format (0 to 10), with their scale and offset, their
// classification flags, colour, extra bytes and waveform packets; the versions 1.0 to 1.4 with their header
// sizes; the coordinate system records (WKT and GeoTIFF keys); 64-bit counts and extended records; and the
// files that must be refused (LAZ, a short file, a bad signature, a bad record length, a bad record). A
// seeded run of corrupted copies must each read or refuse with an Error and never hang. The cloud's
// conversion to a MeshFile (tags, the cap) is checked too.
// With LAS_SAMPLES set to a folder, each .las file in it is read and a row printed, and its counts, bounds,
// first point, classification and intensity sums are checked against the numbers laspy 2.7.0 gave for the
// same files (table below, keyed by file name). A .laz in the folder must be refused with the LAZ message.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseLas } from "./read.ts";
import { copcInfo } from "./copc.ts";
import { cloudToMeshFile, type PointCloud } from "@rodeo.build/vwx/pointcloud";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** The minimum record length of each point format (LAS 1.0 to 1.4). */
const MIN = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];
/** The version minor each format first appears in. */
const MINOR_FOR = [0, 0, 2, 2, 3, 3, 4, 4, 4, 4, 4];

interface Pt {
  x: number;
  y: number;
  z: number;
  intensity?: number;
  ret?: number;
  cls?: number;
  /** the synthetic, key-point and withheld bits (formats 0 to 5) or the flag nibble (6 to 10) */
  flags?: number;
  rgb?: [number, number, number];
}
interface Vlr {
  user: string;
  id: number;
  data: Uint8Array;
}
interface Build {
  minor: number;
  format: number;
  points: Pt[];
  recordLength?: number;
  scale?: [number, number, number];
  offset?: [number, number, number];
  vlrs?: Vlr[];
  evlrs?: Vlr[];
  /** the 1.4 64-bit count, written in its field (0 leaves it unset) */
  count64?: boolean;
  /** the legacy 32-bit count, when it differs from the points */
  legacyCount?: number;
  laz?: boolean;
}

const enc = new TextEncoder();
const bytesOf = (s: string): Uint8Array => enc.encode(s);

/** A LAS file of the given points, written the way the specification lays it out. */
function buildLas(b: Build): Uint8Array {
  const hdr = b.minor >= 4 ? 375 : b.minor >= 3 ? 235 : 227;
  const rl = b.recordLength ?? MIN[b.format];
  const scale = b.scale ?? [0.01, 0.01, 0.01];
  const offset = b.offset ?? [1000, 2000, 0];
  const vlrs = b.vlrs ?? [];
  const vlrBytes = vlrs.reduce((n, v) => n + 54 + v.data.length, 0);
  const pointsAt = hdr + vlrBytes;
  const n = b.points.length;
  const evlrs = b.evlrs ?? [];
  const evlrAt = pointsAt + n * rl;
  const evlrBytes = evlrs.reduce((t, v) => t + 60 + v.data.length, 0);
  const total = evlrAt + evlrBytes;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(bytesOf("LASF"), 0);
  out[24] = 1;
  out[25] = b.minor;
  dv.setUint16(94, hdr, true);
  dv.setUint32(96, pointsAt, true);
  dv.setUint32(100, vlrs.length, true);
  out[104] = b.format | (b.laz ? 0x80 : 0);
  dv.setUint16(105, rl, true);
  dv.setUint32(107, b.legacyCount ?? (n < 2 ** 32 ? n : 0), true);
  // The bounds the writer declares: the points' own, in the stored units.
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of b.points) {
    const c = [p.x, p.y, p.z];
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], c[k]);
      hi[k] = Math.max(hi[k], c[k]);
    }
  }
  for (let k = 0; k < 3; k++) {
    dv.setFloat64(131 + 8 * k, scale[k], true);
    dv.setFloat64(155 + 8 * k, offset[k], true);
  }
  if (n > 0) {
    dv.setFloat64(179, hi[0], true);
    dv.setFloat64(187, lo[0], true);
    dv.setFloat64(195, hi[1], true);
    dv.setFloat64(203, lo[1], true);
    dv.setFloat64(211, hi[2], true);
    dv.setFloat64(219, lo[2], true);
  }
  if (b.minor >= 4) {
    dv.setBigUint64(235, BigInt(evlrs.length ? evlrAt : 0), true);
    dv.setUint32(243, evlrs.length, true);
    dv.setBigUint64(247, BigInt(b.count64 ? n : 0), true);
  }
  // Each VLR: 54 bytes of header, then its data.
  let at = hdr;
  for (const v of vlrs) {
    dv.setUint16(at + 18, v.id, true);
    out.set(bytesOf(v.user).subarray(0, 16), at + 2);
    dv.setUint16(at + 20, v.data.length, true);
    out.set(v.data, at + 54);
    at += 54 + v.data.length;
  }
  // The points.
  for (let i = 0; i < n; i++) {
    const p = pointsAt + i * rl;
    const pt = b.points[i];
    const f = b.format;
    out.fill(0, p, p + rl);
    dv.setInt32(p, Math.round((pt.x - offset[0]) / scale[0]), true);
    dv.setInt32(p + 4, Math.round((pt.y - offset[1]) / scale[1]), true);
    dv.setInt32(p + 8, Math.round((pt.z - offset[2]) / scale[2]), true);
    dv.setUint16(p + 12, pt.intensity ?? 0, true);
    out[p + 14] = pt.ret ?? 1;
    if (f <= 5) {
      out[p + 15] = ((pt.cls ?? 0) & 0x1f) | ((pt.flags ?? 0) & 0xe0);
    } else {
      out[p + 15] = (pt.flags ?? 0) & 0x0f;
      out[p + 16] = pt.cls ?? 0;
    }
    const rgbAt = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 }[f];
    if (rgbAt !== undefined && pt.rgb) for (let c = 0; c < 3; c++) dv.setUint16(p + rgbAt + 2 * c, pt.rgb[c], true);
    // Whatever is past the format's own fields (waveform packets, extra bytes) is filled with 0xEE.
    if (rl > MIN[f]) out.fill(0xee, p + MIN[f], p + rl);
  }
  // The extended records.
  let e = evlrAt;
  for (const v of evlrs) {
    dv.setUint16(e + 18, v.id, true);
    out.set(bytesOf(v.user).subarray(0, 16), e + 2);
    dv.setBigUint64(e + 20, BigInt(v.data.length), true);
    out.set(v.data, e + 60);
    e += 60 + v.data.length;
  }
  return out;
}

/** The bytes of a GeoTIFF key directory: two keys, the model type and the projected EPSG code. */
function geoKeys(epsg: number): Uint8Array {
  const u = new Uint16Array([1, 1, 0, 2, 1024, 0, 1, 1, 3072, 0, 1, epsg]);
  return new Uint8Array(u.buffer);
}

/** Whether two numbers agree to a small tolerance (the file's scale is not exact in binary). */
const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

/** A seeded pseudo-random number in [0, 1), so the corrupted copies are the same on every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 1. Every point format, with its scale, its classification bits, colour and the waveform it carries.
const RGB_FORMATS = new Set([2, 3, 5, 7, 8, 10]);
for (let f = 0; f <= 10; f++) {
  const pts: Pt[] = [
    { x: 1000.25, y: 2000.5, z: -3.75, intensity: 300 + f, ret: 1, cls: f <= 5 ? 2 : 200, flags: f <= 5 ? 0x20 : 0, rgb: [1000, 30000, 65535] },
    { x: 1001.5, y: 2001.75, z: 12.0, intensity: 7, ret: 2, cls: f <= 5 ? 6 : 6, flags: 0 },
    { x: 1002.01, y: 1999.99, z: 0.5, intensity: 65535, ret: 3, cls: f <= 5 ? 31 : 255, flags: 0, rgb: [0, 0, 0] },
  ];
  const minor = MINOR_FOR[f];
  const file = parseLas(buildLas({ minor, format: f, points: pts }));
  const expectedCls = [f <= 5 ? 2 : 200, 6, f <= 5 ? 31 : 255];
  const okXyz = near(file.xyz[0], 1000.25) && near(file.xyz[1], 2000.5) && near(file.xyz[2], -3.75) && near(file.xyz[3], 1001.5) && near(file.xyz[4], 2001.75) && near(file.xyz[6], 1002.01, 1e-7);
  check(file.count === 3 && okXyz, `format ${f}: three points read with scale and offset (count ${file.count})`);
  check(file.classification !== undefined && expectedCls.every((c, i) => file.classification?.[i] === c), `format ${f}: classification ${f <= 5 ? "masks the flag bits (5 bits)" : "is a full byte"}`);
  check(file.intensity !== undefined && file.intensity[0] === 300 + f && file.intensity[2] === 65535, `format ${f}: intensity read`);
  if (RGB_FORMATS.has(f)) {
    // The file's largest channel is 65535, so 1000, 30000 and 65535 scale to 4, 117 and 255.
    const rgb = file.rgb;
    check(rgb !== undefined && rgb[0] === 4 && rgb[1] === 117 && rgb[2] === 255 && rgb[3] === 0, `format ${f}: 16-bit colour scaled to 8 bits by the file's largest value`);
  } else {
    check(file.rgb === undefined, `format ${f}: no colour when the format has none`);
  }
  const waveform = [4, 5, 9, 10].includes(f);
  check(file.warnings.some((w) => w.includes("waveform packets")) === waveform, `format ${f}: waveform packets ${waveform ? "counted as skipped" : "absent"}`);
}

// 2. Extra bytes after the format's fields are allowed and counted.
{
  const file = parseLas(buildLas({ minor: 2, format: 3, recordLength: 40, points: [{ x: 5, y: 6, z: 7, cls: 2, rgb: [255, 0, 0] }] }));
  check(file.count === 1 && file.xyz[0] === 5 && file.rgb?.[0] === 255, "format 3 with 6 extra bytes per point reads its fields from their place");
  check(file.warnings.some((w) => w.includes("6 extra bytes per point")), "extra bytes per point are reported");
}

// 3. Versions 1.0 to 1.4, each with its header size and the 64-bit count.
for (const minor of [0, 1, 2, 3, 4]) {
  const file = parseLas(buildLas({ minor, format: minor >= 4 ? 6 : minor >= 3 ? 4 : minor >= 2 ? 3 : 1, points: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }] }));
  check(file.version === `LAS 1.${minor}` && file.count === 2 && file.xyz[3] === 4, `LAS 1.${minor} reads its version and points`);
}
{
  const file = parseLas(buildLas({ minor: 4, format: 6, points: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { x: 7, y: 8, z: 9 }], legacyCount: 0, count64: true }));
  check(file.count === 3, "LAS 1.4 with the legacy count zero takes the 64-bit count");
}

// 4. The coordinate system: a WKT record, a GeoTIFF key summary, and an extended WKT record.
{
  const wkt = "PROJCRS[\"Test grid\"]";
  const file = parseLas(buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "LASF_Projection", id: 2112, data: bytesOf(wkt + "\0") }] }));
  check(file.crs === wkt, `WKT record read as the coordinate system: ${file.crs}`);
  const keys = parseLas(buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "LASF_Projection", id: 34735, data: geoKeys(32633) }] }));
  check(keys.crs === "EPSG:32633", `GeoTIFF keys summarised as EPSG code: ${keys.crs}`);
  const ext = parseLas(buildLas({ minor: 4, format: 6, points: [{ x: 1, y: 2, z: 3 }], evlrs: [{ user: "LASF_Projection", id: 2112, data: bytesOf("GEOGCRS[\"WGS 84\"]") }] }));
  check(ext.crs === "GEOGCRS[\"WGS 84\"]", "a 1.4 file's WKT in its extended records is read");
  const none = parseLas(buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "other", id: 9, data: new Uint8Array([1, 2, 3]) }] }));
  check(none.crs === undefined && none.warnings.some((w) => w.includes("\"other\" 9")), "a file with no coordinate system names none and counts its other records");
  // the length unit comes from the coordinate system: metres when it names none
  check(keys.mm === 1000 && none.mm === 1000, "a file whose coordinate system names no length unit is in metres");
  const feetKeys = new Uint8Array(new Uint16Array([1, 1, 0, 2, 3072, 0, 1, 2994, 3076, 0, 1, 9002]).buffer);
  const feet = parseLas(buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "LASF_Projection", id: 34735, data: feetKeys }] }));
  check(feet.mm === 304.8 && feet.warnings.some((w) => w.includes("lengths in feet")), "ProjLinearUnitsGeoKey 9002 makes the file's lengths feet");
  const usft = "PROJCS[\"NAD83(HARN) / New Mexico Central (ftUS)\",GEOGCS[\"NAD83(HARN)\",UNIT[\"degree\",0.0174532925199433]],PROJECTION[\"Transverse_Mercator\"],UNIT[\"US survey foot\",0.3048006096012192]]";
  const survey = parseLas(buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "LASF_Projection", id: 2112, data: bytesOf(usft + "\0") }] }));
  check(near(survey.mm, 304.8006096012192) && survey.warnings.some((w) => w.includes("US survey feet")), "a WKT's length UNIT (not its GEOGCS degrees) sets US survey feet");
}

// 5. Files that must be refused, with the reason in the message.
{
  const good = buildLas({ minor: 2, format: 1, points: [{ x: 1, y: 2, z: 3 }] });
  const laz = buildLas({ minor: 2, format: 1, points: [{ x: 1, y: 2, z: 3 }], laz: true });
  check(throwsWith(() => parseLas(laz), "compressed (LAZ)"), "a point format with bit 7 set is refused as LAZ");
  const lasZipped = buildLas({ minor: 2, format: 1, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "laszip encoded", id: 22204, data: new Uint8Array(4) }] });
  check(throwsWith(() => parseLas(lasZipped), "compressed (LAZ"), "a LASzip record marks the file as LAZ and it is refused");
  const cut3 = buildLas({ minor: 2, format: 1, points: [{ x: 1, y: 2, z: 3 }, { x: 4, y: 5, z: 6 }, { x: 7, y: 8, z: 9 }] });
  const cut = parseLas(cut3.subarray(0, cut3.length - 5));
  check(cut.count === 2 && cut.warnings.some((w) => w.includes("the header says 3 points but the file holds 2")), "a file cut short keeps the whole points it holds, with a warning");
  check(throwsWith(() => parseLas(good.subarray(0, 100)), "shorter than the 227-byte"), "a file shorter than its public header is refused");
  const badSig = good.slice();
  badSig[0] = 0x58;
  check(throwsWith(() => parseLas(badSig), "no LASF signature"), "a file without the LASF signature is refused");
  const v2 = good.slice();
  v2[24] = 2;
  check(throwsWith(() => parseLas(v2), "not a version Rodeo reads"), "LAS 2.0 is refused by version");
  const narrow = buildLas({ minor: 2, format: 3, recordLength: 20, points: [{ x: 1, y: 2, z: 3 }] });
  check(throwsWith(() => parseLas(narrow), "format 3 needs at least 34 bytes"), "a record shorter than its format is refused");
  const vlrOver = buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], vlrs: [{ user: "x", id: 1, data: new Uint8Array(8) }] });
  const vlrBad = vlrOver.slice();
  new DataView(vlrBad.buffer).setUint16(227 + 20, 60000, true);
  const vlrRead = parseLas(vlrBad);
  check(vlrRead.count === 1 && vlrRead.warnings.some((w) => w.includes("only 0 fit")), "a record longer than the file stops the list there; the points still read, with a warning");
  const zeroScale = buildLas({ minor: 2, format: 0, points: [{ x: 1, y: 2, z: 3 }], scale: [0, 0.01, 0.01] });
  check(throwsWith(() => parseLas(zeroScale), "scale factor 0"), "a zero scale factor is refused");
}

// 6. A seeded run of corrupted copies: each must read or refuse with an Error; none may hang or throw another kind.
{
  const base = buildLas({ minor: 4, format: 7, points: Array.from({ length: 40 }, (_, i) => ({ x: i, y: i * 2, z: i * 3, cls: i % 9, rgb: [i, i, i] })), vlrs: [{ user: "LASF_Projection", id: 2112, data: bytesOf("WKT") }] });
  const rand = rng(12345);
  let read = 0;
  let refused = 0;
  let other = 0;
  for (let t = 0; t < 600; t++) {
    const copy = base.slice(0, t % 5 === 0 ? Math.floor(rand() * base.length) : base.length);
    for (let k = 0; k < 4 && copy.length; k++) copy[Math.floor(rand() * copy.length)] = Math.floor(rand() * 256);
    try {
      parseLas(copy);
      read++;
    } catch (e) {
      if (e instanceof Error) refused++;
      else other++;
    }
  }
  check(other === 0 && read + refused === 600, `600 corrupted copies: ${read} read, ${refused} refused with a message, ${other} other errors`);
}

// 7. The cloud as a MeshFile: a cloud a classification, tagged by it, and a stride past the cap.
{
  const n = 250;
  const xyz = new Float64Array(n * 3);
  const classification = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    xyz[i * 3] = i;
    xyz[i * 3 + 1] = -i;
    xyz[i * 3 + 2] = 2;
    classification[i] = [2, 6, 7, 200][i % 4];
  }
  const cloud: PointCloud = { version: "LAS 1.2", count: n, xyz, classification, mm: 1000, warnings: [] };
  const mesh = cloudToMeshFile(cloud, 100);
  const clouds = mesh.tree?.top.clouds ?? [];
  const kept = clouds.reduce((k, c) => k + c.xyz.length / 3, 0);
  check(kept === 84, `cap 100 keeps every third of 250 points: ${kept} kept`);
  check(mesh.warnings?.some((w) => w === "kept 1 in 3 of the 250 points") === true, "the cap is reported as 'kept 1 in 3 of the 250 points'");
  check(clouds.length === 4 && clouds[1].xyz[0] === 3 && clouds[1].xyz[1] === -3 && clouds[1].xyz[2] === 2, "kept points are the file's own positions in its units, a cloud a classification");
  check(clouds[0].tag === "Ground" && clouds[1].tag === "Class 200" && clouds[2].tag === "Low Point (noise)" && clouds[3].tag === "Building", "each classification becomes its ASPRS name, or Class N, in the order they come");
  check(clouds.every((c) => c.classification?.every((k) => k === c.classification![0]) === true), "each cloud holds one classification");
  check(mesh.frame?.mm === 1000 && mesh.frame.yUp === false && mesh.parts.length === 0, "frame carries the cloud's millimetres per unit, z up, and no parts");
  const plain = cloudToMeshFile({ version: "E57 1.0", count: 2, xyz: new Float64Array([0, 0, 0, 1, 1, 1]), mm: 1000, warnings: [] });
  const one = plain.tree?.top.clouds ?? [];
  check(one.length === 1 && one[0].tag === "Points" && one[0].xyz.length === 6, "a cloud with no classification is one cloud under Points");
  const whole = cloudToMeshFile({ ...cloud, warnings: [] });
  check((whole.tree?.top.clouds ?? []).reduce((k, c) => k + c.xyz.length / 3, 0) === 250 && whole.warnings?.length === 0, "the default cap keeps every point and warns of nothing");
}

// 7b. The header fields, the records that describe the points, the vertical unit, the bounds and COPC. Each
//     file is built here with the record it tests, and its header read back.
{
  const pts: Pt[] = [
    { x: 1000, y: 2000, z: 10, intensity: 1, cls: 2 },
    { x: 1003, y: 2005, z: 14, intensity: 2, cls: 5 },
  ];
  const text = (s: string, n: number) => bytesOf(s.padEnd(n, "\0")).subarray(0, n);
  const stamp = (b: Uint8Array, at: number, s: string, n: number) => b.set(text(s, n), at);
  // A GUID as its file bytes: the first three fields little-endian, the last eight as they are.
  const guidBytes = new Uint8Array([0x78, 0x56, 0x34, 0x12, 0xbc, 0x9a, 0xf0, 0xde, 1, 2, 3, 4, 5, 6, 7, 8]);
  const head = buildLas({ minor: 2, format: 1, points: pts });
  stamp(head, 26, "Scanner 9", 32);
  stamp(head, 58, "Rodeo check", 32);
  head.set(guidBytes, 8);
  new DataView(head.buffer).setUint16(4, 77, true);
  new DataView(head.buffer).setUint16(6, 1, true);
  new DataView(head.buffer).setUint16(90, 300, true);
  new DataView(head.buffer).setUint16(92, 2024, true);
  new DataView(head.buffer).setUint32(111, 2, true);
  new DataView(head.buffer).setUint32(115, 7, true);
  const h = parseLas(head);
  check(h.header.projectId === "12345678-9abc-def0-0102-030405060708", `the project GUID reads as a GUID: ${h.header.projectId}`);
  check(h.header.systemId === "Scanner 9" && h.header.software === "Rodeo check", "system identifier and generating software read");
  check(h.header.created?.day === 300 && h.header.created?.year === 2024 && h.header.sourceId === 77, "creation day and year, and the source ID, read");
  check(h.header.pointsByReturn[0] === 2 && h.header.pointsByReturn[1] === 7, `points by return read (${h.header.pointsByReturn.slice(0, 2).join(",")})`);
  check(h.header.standardGpsTime === true && h.header.wktCrs === false, "global encoding bits 0 (standard GPS time) and 4 (WKT) read");
  const zeroGuid = parseLas(buildLas({ minor: 2, format: 1, points: pts }));
  check(zeroGuid.header.projectId === undefined && zeroGuid.header.systemId === undefined, "an unset GUID and system name are left out");

  // The declared bounds: the points' own (no warning); one a centimetre out (a warning); one within a millimetre (none).
  const off = buildLas({ minor: 2, format: 1, points: pts });
  new DataView(off.buffer).setFloat64(179, 1003.01, true);
  check(parseLas(off).warnings.some((w) => w.includes("bounds differ") && w.includes("max X")), "declared bounds 1 cm out from the points are reported (max X)");
  const near = buildLas({ minor: 2, format: 1, points: pts });
  new DataView(near.buffer).setFloat64(179, 1003.0004, true);
  check(!parseLas(near).warnings.some((w) => w.includes("bounds differ")), "declared bounds within a millimetre of the points are not reported");

  // Classification names, text area, extra bytes and the math transform, each as its record writes them.
  const names = new Uint8Array(32);
  names[0] = 2;
  names.set(text("Ground", 15), 1);
  names[16] = 5;
  names.set(text("High veg", 15), 17);
  const extra = new Uint8Array(192);
  const ev = new DataView(extra.buffer);
  extra[2] = 9;
  extra.set(text("Deviation", 32), 4);
  ev.setFloat64(112, 0.1, true);
  ev.setFloat64(136, -5, true);
  extra.set(text("scan angle deviation", 32), 160);
  const withRecords = buildLas({
    minor: 2,
    format: 1,
    points: pts,
    vlrs: [
      { user: "LASF_Spec", id: 0, data: names },
      { user: "LASF_Spec", id: 3, data: bytesOf("Survey text") },
      { user: "LASF_Spec", id: 4, data: extra },
      { user: "LASF_Projection", id: 2111, data: bytesOf("MATH_TRANSFORM[\"identity\"]") },
    ],
  });
  const r = parseLas(withRecords);
  check(r.header.classNames?.get(2) === "Ground" && r.header.classNames?.get(5) === "High veg" && r.header.classNames?.size === 2, "classification lookup read: codes 2 and 5 named");
  check(r.header.textArea === "Survey text", "text area description read");
  check(r.header.extraBytes.length === 1 && r.header.extraBytes[0].name === "Deviation" && r.header.extraBytes[0].type === 9 && r.header.extraBytes[0].description === "scan angle deviation" && r.header.extraBytes[0].scale === 0.1 && r.header.extraBytes[0].offset === -5, "extra bytes description read: name, type, description, scale, offset");
  check(r.header.mathWkt === 'MATH_TRANSFORM["identity"]', "OGC math transform WKT (2111) kept as text");
  check(!r.warnings.some((w) => w.includes("not read")), "records the header reads are not counted as unread");

  // Heights in metres in a file whose x and y are in feet (GeoTIFF keys): z is scaled to feet.
  const keys = new Uint8Array(new Uint16Array([1, 1, 0, 3, 3076, 0, 1, 9002, 4099, 0, 1, 9001]).buffer);
  const feetM = parseLas(buildLas({ minor: 2, format: 1, points: pts, vlrs: [{ user: "LASF_Projection", id: 34735, data: keys }] }));
  check(feetM.mm === 304.8 && Math.abs(feetM.xyz[2] - 10 / 0.3048) < 1e-9, `vertical unit metres, horizontal feet: z of 10 m is ${feetM.xyz[2].toFixed(3)} ft`);
  check(feetM.warnings.some((w) => w.includes("heights in metres scaled to feet")), "the heights' scaling is reported");
  // The same in WKT: horizontal in metres, vertical in US survey feet (the vertical system's UNIT).
  const wkt = 'COMPD_CS["mixed",PROJCS["UTM",GEOGCS["WGS 84"],UNIT["metre",1]],VERT_CS["NAVD88 height",VERT_DATUM["NAVD88",2005],UNIT["US survey foot",0.3048006096012192]]]';
  const wktCloud = parseLas(buildLas({ minor: 4, format: 1, points: pts, vlrs: [{ user: "LASF_Projection", id: 2112, data: bytesOf(wkt) }] }));
  check(Math.abs(wktCloud.xyz[2] - 10 * (0.3048006096012192 / 1)) < 1e-9 && wktCloud.mm === 1000, `WKT: horizontal metres, vertical US survey feet, z scaled to metres (${wktCloud.xyz[2].toFixed(4)})`);
  const sameUnits = parseLas(buildLas({ minor: 2, format: 1, points: pts, vlrs: [{ user: "LASF_Projection", id: 34735, data: new Uint8Array(new Uint16Array([1, 1, 0, 2, 3076, 0, 1, 9002, 4099, 0, 1, 9002]).buffer) }] }));
  check(sameUnits.xyz[2] === 10 && !sameUnits.warnings.some((w) => w.includes("heights")), "a vertical unit equal to the horizontal one leaves z as it is");

  // COPC: its info and hierarchy records are read (not counted as unread), and the hierarchy's entries are counted.
  const info = new Uint8Array(160);
  const iv = new DataView(info.buffer);
  iv.setFloat64(0, 1000, true);
  iv.setFloat64(8, 2000, true);
  iv.setFloat64(16, 0, true);
  iv.setFloat64(24, 500, true);
  iv.setFloat64(32, 1, true);
  const entry = (level: number, count: number) => {
    const e = new Uint8Array(32);
    const d = new DataView(e.buffer);
    d.setInt32(0, level, true);
    d.setInt32(28, count, true);
    return e;
  };
  const hier = new Uint8Array(96);
  hier.set(entry(0, 2), 0);
  hier.set(entry(1, 1), 32);
  hier.set(entry(1, -1), 64);
  const copc = parseLas(buildLas({ minor: 4, format: 1, points: pts, vlrs: [{ user: "copc", id: 1, data: info }], evlrs: [{ user: "copc", id: 1000, data: hier }] }));
  check(copc.header.copc?.nodes === 2 && copc.header.copc?.pages === 1 && copc.header.copc?.nodePoints === 3 && copc.header.copc?.maxLevel === 1, `COPC index read: ${copc.header.copc?.nodes} nodes, ${copc.header.copc?.pages} page, ${copc.header.copc?.nodePoints} points, depth ${copc.header.copc?.maxLevel}`);
  check(copc.header.copc?.center[0] === 1000 && copc.header.copc?.halfSize === 500 && copc.header.copc?.spacing === 1, "COPC centre, half size and spacing read");
  check(!copc.warnings.some((w) => w.includes("not read")), "the COPC records are not counted as unread");
  check(copcInfo([]) === undefined, "a file with no COPC info record is not COPC");
}

// 8. The real files, when LAS_SAMPLES names a folder (its subfolders too): counts, bounds, the first point and the
//    classification and intensity sums checked against laspy 2.7.0 (lazrs for the LAZ), keyed by path in the folder.
const EXPECTED: Record<string, { version: string; count: number; bounds: number[] | null; first: number[] | null; classSum: number; intensitySum: number; rgbMax?: number }> = {
  "laspy-generated/laspy-fmt10-1.4.las": { version: "LAS 1.4", count: 500, bounds: [1000.43, 1599.73, 2000.34, 2599.88, -5.0, 4.994], first: [1266.93, 2143.94, -4.659], classSum: 64144, intensitySum: 15684275, rgbMax: 255 },
  "laspy-generated/laspy-fmt2-1.2.las": { version: "LAS 1.2", count: 500, bounds: [1003.18, 1598.81, 2002.62, 2599.46, -4.988, 4.987], first: [1053.55, 2068.23, 3.083], classSum: 7571, intensitySum: 15852843, rgbMax: 255 },
  "laspy-generated/laspy-fmt3-1.2.las": { version: "LAS 1.2", count: 500, bounds: [1002.77, 1599.29, 2001.88, 2599.5299999999997, -4.995, 4.988], first: [1347.38, 2533.86, 2.4290000000000003], classSum: 7598, intensitySum: 16023327, rgbMax: 255 },
  "laspy-generated/laspy-fmt4-1.3.las": { version: "LAS 1.3", count: 500, bounds: [1001.62, 1598.93, 2000.59, 2599.63, -4.992, 4.994], first: [1089.54, 2528.48, 1.834], classSum: 7794, intensitySum: 16254135,  },
  "laspy-generated/laspy-fmt5-1.3.las": { version: "LAS 1.3", count: 500, bounds: [1000.81, 1599.3200000000002, 2001.15, 2599.42, -4.996, 4.994], first: [1542.7, 2338.44, -3.3850000000000002], classSum: 7644, intensitySum: 17189703, rgbMax: 255 },
  "laspy-generated/laspy-fmt6-1.4.las": { version: "LAS 1.4", count: 500, bounds: [1004.12, 1599.8200000000002, 2001.92, 2599.21, -4.997, 4.994], first: [1175.17, 2349.82, 0.21], classSum: 63189, intensitySum: 16687873,  },
  "laspy-generated/laspy-fmt7-1.4.las": { version: "LAS 1.4", count: 500, bounds: [1003.35, 1598.0, 2000.25, 2598.23, -4.976, 4.994], first: [1407.4, 2092.7, 4.5200000000000005], classSum: 60016, intensitySum: 16388157, rgbMax: 255 },
  "laspy-generated/laspy-fmt8-1.4.las": { version: "LAS 1.4", count: 500, bounds: [1003.38, 1599.5500000000002, 2002.08, 2599.98, -4.987, 4.99], first: [1584.95, 2395.67, -1.581], classSum: 64532, intensitySum: 16453046, rgbMax: 255 },
  "laspy-generated/laspy-fmt9-1.4.las": { version: "LAS 1.4", count: 500, bounds: [1001.12, 1598.06, 2001.46, 2596.95, -4.947, 4.9750000000000005], first: [1520.25, 2351.84, -0.219], classSum: 63224, intensitySum: 16203619,  },
  "pdal-extra/1.2-empty-geotiff-vlrs.las": { version: "LAS 1.2", count: 43, bounds: [-25.79175, 211.08525, -15.9695, 81.46075, -13.112500000000004, 3.2832500000000024], first: [-19.928999999999995, -14.840250000000001, -12.148999999999994], classSum: 0, intensitySum: 0,  },
  "pdal-extra/1.2-with-color-clipped.las": { version: "LAS 1.2", count: 1064, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1340, intensitySum: 81245, rgbMax: 249 },
  "pdal-extra/100-points.las": { version: "LAS 1.2", count: 100, bounds: [635717.85, 638944.9500000001, 848953.74, 853483.3, 409.19, 530.61], first: [636782.3200000001, 849043.18, 426.41], classSum: 127, intensitySum: 7322, rgbMax: 229 },
  "pdal-extra/4_1.las": { version: "LAS 1.4", count: 198975, bounds: [1639502.93, 1639999.99, 1454313.08, 1455000.0, 7068.01, 7144.37], first: [1639999.69, 1454397.5, 7090.54], classSum: 280777, intensitySum: 4378088,  },
  "pdal-extra/4_6.las": { version: "LAS 1.4", count: 198975, bounds: [1639502.93, 1639999.99, 1454313.08, 1455000.0, 7068.01, 7144.37], first: [1639999.69, 1454397.5, 7090.54], classSum: 280777, intensitySum: 4378088,  },
  "pdal-extra/autzen_trim.las": { version: "LAS 1.2", count: 110000, bounds: [636001.76, 637179.22, 848935.2000000001, 849497.9, 406.26, 520.51], first: [637177.98, 849393.9500000001, 411.19], classSum: 136107, intensitySum: 11220547, rgbMax: 236 },
  "pdal-extra/bad-geotiff-keys.las": { version: "LAS 1.0", count: 10, bounds: [289814.15, 289818.5, 4320978.61, 4320980.59, 170.58, 170.76], first: [289814.15, 4320978.61, 170.76], classSum: 20, intensitySum: 2660,  },
  "pdal-extra/bad_vlr_count.las": { version: "LAS 1.2", count: 10, bounds: [289814.15, 289818.5, 4320978.61, 4320980.59, 170.58, 170.76], first: [289814.15, 4320978.61, 170.76], classSum: 20, intensitySum: 2660, rgbMax: 0 },
  "pdal-extra/epsg_4326.las": { version: "LAS 1.2", count: 5380, bounds: [-94.68346539999999, -94.66063109999999, 31.0367341, 31.0473291, 39.0810002, 78.1190002], first: [-94.6639387, 31.0367341, 47.8700002], classSum: 0, intensitySum: 352578300,  },
  "pdal-extra/extrabytes.las": { version: "LAS 1.4", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "pdal-extra/gps-time-nan.las": { version: "LAS 1.2", count: 1, bounds: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0], first: [0.0, 0.0, 0.0], classSum: 0, intensitySum: 0,  },
  "pdal-extra/hextest.las": { version: "LAS 1.2", count: 8, bounds: [0.0, 2.0, 0.0, 2.31, 0.0, 0.0], first: [0.0, 0.0, 0.0], classSum: 0, intensitySum: 0,  },
  "pdal-extra/interesting.las": { version: "LAS 1.2", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "pdal-extra/lots_of_vlr.las": { version: "LAS 1.1", count: 1, bounds: [715001.346, 715001.346, 839349.171, 839349.171, 17.275000000000002, 17.275000000000002], first: [715001.346, 839349.171, 17.275000000000002], classSum: 1, intensitySum: 105,  },
  "pdal-extra/mvk-thin.las": { version: "LAS 1.2", count: 6280, bounds: [2045001.76, 2049993.9200000002, 1267501.19, 1272499.79, 95.79, 228.73000000000002], first: [2045008.1700000002, 1272222.6400000001, 106.61], classSum: 51726, intensitySum: 314753,  },
  "pdal-extra/no-points.las": { version: "LAS 1.2", count: 0, bounds: null, first: null, classSum: 0, intensitySum: 0, rgbMax: 0 },
  "pdal-extra/noise-dirty.las": { version: "LAS 1.2", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "pdal-extra/perm-1.2_1.las": { version: "LAS 1.2", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0,  },
  "pdal-extra/perm-1.2_2.las": { version: "LAS 1.2", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0, rgbMax: 255 },
  "pdal-extra/prec3.las": { version: "LAS 1.2", count: 110, bounds: [636034.83, 637177.98, 848941.72, 849442.38, 407.32, 496.19], first: [637177.98, 849393.9500000001, 411.19], classSum: 127, intensitySum: 12366, rgbMax: 218 },
  "pdal-extra/sample_c_thin.las": { version: "LAS 1.2", count: 2732, bounds: [674521.9200134277, 674605.3200134278, 1206740.0800170898, 1206814.45001709, 627.530029296875, 656.130029296875], first: [674522.0000134277, 1206771.7500170898, 627.590029296875], classSum: 15142, intensitySum: 5572043, rgbMax: 255 },
  "pdal-extra/spec_3.las": { version: "LAS 1.2", count: 10, bounds: [289814.15, 289818.5, 4320978.61, 4320980.59, 170.58, 170.76], first: [289814.15, 4320978.61, 170.76], classSum: 20, intensitySum: 2660, rgbMax: 0 },
  "pdal-extra/spurious.las": { version: "LAS 1.2", count: 1065, bounds: [-124.0687348, -123.0625001, 44.0500086, 44.062497199999996, 123.93, 178.73], first: [-124.0687348, 44.0502429, 131.57], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "pdal-extra/test_epsg_4326x3.las": { version: "LAS 1.2", count: 30, bounds: [-83.4276, -83.42750000000001, 39.0126, 39.0126, 170.58, 170.76000000000002], first: [-83.4276, 39.0126, 170.76000000000002], classSum: 60, intensitySum: 7980, rgbMax: 0 },
  "pdal-extra/utm15.las": { version: "LAS 1.2", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0, rgbMax: 255 },
  "pdal-extra/warsaw_small.las": { version: "LAS 1.2", count: 3000, bounds: [639913.26, 639946.75, 485143.14, 485175.91, 84.7, 104.55], first: [639944.97, 485154.44, 84.82000000000001], classSum: 8151, intensitySum: 7534588, rgbMax: 255 },
  "pdal-extra/wontcompress3.las": { version: "LAS 1.4", count: 1000, bounds: [768321.06, 768376.937, 2028734.533, 2028768.078, 104.98, 113.03], first: [768323.751, 2028765.291, 105.58000000000001], classSum: 1086, intensitySum: 52584,  },
  "1.0/PDAL-permutations-1.0_0.las": { version: "LAS 1.0", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0,  },
  "1.0/PDAL-permutations-1.0_1.las": { version: "LAS 1.0", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0,  },
  "1.1/PDAL-permutations-1.1_0.las": { version: "LAS 1.1", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0,  },
  "1.1/laspy-simple1_1.las": { version: "LAS 1.1", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361,  },
  "laspy-extra/autzen.las": { version: "LAS 1.2", count: 106, bounds: [635616.31, 638864.6, 848977.79, 853362.37, 407.35, 536.84], first: [636083.3, 849398.65, 407.35], classSum: 130, intensitySum: 7510,  },
  "laspy-extra/autzen_geo_proj.las": { version: "LAS 1.2", count: 106, bounds: [635616.31, 638864.6, 848977.79, 853362.37, 407.35, 536.84], first: [636083.3, 849398.65, 407.35], classSum: 130, intensitySum: 7510,  },
  "laspy-extra/extrabytes.las": { version: "LAS 1.4", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "laspy-extra/file_with_both_wkt_and_geotiff_vlrs.las": { version: "LAS 1.4", count: 25408, bounds: [2445180.0, 2445239.99, 604300.0, 604339.98, 1352.7, 1403.96], first: [2445180.75, 604324.04, 1354.22], classSum: 100363, intensitySum: 556207820,  },
  "laz/pdal/basefile.las": { version: "LAS 1.2", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "laspy-extra/simple.las": { version: "LAS 1.2", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "laspy-extra/unregistered_extra_bytes.las": { version: "LAS 1.4", count: 4, bounds: [1.0, 4.0, 1.0, 4.0, 1.0, 4.0], first: [1.0, 1.0, 1.0], classSum: 0, intensitySum: 0,  },
  "1.4/laspy-1_4_w_evlr.las": { version: "LAS 1.4", count: 1000, bounds: [1694038.4456374517, 1694539.677014474, 1816492.7062700584, 1816497.9762624602, 5592.7499174683535, 5599.069686751426], first: [1694510.3869346841, 1816497.966263977, 5598.3596128149675], classSum: 2000, intensitySum: 38007,  },
  "1.4/laspy-simple1_4.las": { version: "LAS 1.4", count: 22600, bounds: [1.0, 226.00000000000003, 1.0, 100.00000000000003, 44.0, 254.0], first: [1.0, 1.0, 100.0], classSum: 0, intensitySum: 0, rgbMax: 255 },
  "1.4/laspy-test1_4.las": { version: "LAS 1.4", count: 1000, bounds: [1694038.4456374517, 1694539.677014474, 1816492.7062700584, 1816497.9762624602, 5592.7499174683535, 5599.069686751426], first: [1694510.3869346841, 1816497.966263977, 5598.3596128149675], classSum: 2000, intensitySum: 38007,  },
  "1.3/laspy-simple1_3.las": { version: "LAS 1.3", count: 999, bounds: [-235434.519, -234935.84100000001, 5800843.145, 5800946.249, 265.094, 273.811], first: [-234935.84100000001, 5800843.145, 265.094], classSum: 999, intensitySum: 102386,  },
  "1.3/laspy-vegetation_1_3.las": { version: "LAS 1.3", count: 10683, bounds: [-98451.205, -98447.447, -55975.417, -55969.405, -81460.091, -81455.203], first: [-98449.688, -55970.553, -81458.594], classSum: 117513, intensitySum: 87645995,  },
  "1.2/PDAL-1.2-with-color.las": { version: "LAS 1.2", count: 1065, bounds: [635619.85, 638982.55, 848899.7000000001, 853535.43, 406.59000000000003, 586.38], first: [637012.24, 849028.31, 431.66], classSum: 1341, intensitySum: 81361, rgbMax: 249 },
  "1.2/PDAL-permutations-1.2_0.las": { version: "LAS 1.2", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0,  },
  "1.2/PDAL-permutations-1.2_3.las": { version: "LAS 1.2", count: 1, bounds: [470692.44, 470692.44, 4602888.9, 4602888.9, 16.0, 16.0], first: [470692.44, 4602888.9, 16.0], classSum: 2, intensitySum: 0, rgbMax: 255 },
};
/** A file laspy cannot read (it loops over the declared VLR count, over a billion): ours must refuse it. */
const READ_WITH_WARNING: Record<string, number> = { "pdal-extra/garbage_nVariableLength.las": 718 };

const dir = process.env.LAS_SAMPLES;
if (dir) {
  const files = readdirSync(dir, { recursive: true }).map(String).sort();
  for (const rel of files) {
    if (/\.laz$/i.test(rel)) {
      const bytes = readFileSync(join(dir, rel));
      check(throwsWith(() => parseLas(new Uint8Array(bytes)), "compressed (LAZ"), `${rel}: LAZ refused with the conversion message`);
      continue;
    }
    if (!/\.las$/i.test(rel)) continue;
    const bytes = new Uint8Array(readFileSync(join(dir, rel)));
    if (rel in READ_WITH_WARNING) {
      // laspy loops over the declared billion records and never finishes; ours stops at the first that does not fit.
      const g = parseLas(bytes);
      check(g.count === READ_WITH_WARNING[rel] && g.warnings.some((w) => w.includes("the rest are skipped")), `${rel}: ${g.count} points read, the bad record count reported`);
      continue;
    }
    let cloud: PointCloud;
    try {
      cloud = parseLas(bytes);
    } catch (e) {
      check(false, `${rel}: ${(e as Error).message}`);
      continue;
    }
    const n = cloud.count;
    const b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const v = cloud.xyz[i * 3 + k];
        b[k * 2] = Math.min(b[k * 2], v);
        b[k * 2 + 1] = Math.max(b[k * 2 + 1], v);
      }
    }
    const cls = cloud.classification ? cloud.classification.reduce((a, c) => a + c, 0) : 0;
    const ints = cloud.intensity ? cloud.intensity.reduce((a, c) => a + c, 0) : 0;
    const rgbMax = cloud.rgb ? cloud.rgb.reduce((a, c) => Math.max(a, c), 0) : undefined;
    console.log(`     ${rel}: ${cloud.version}, ${n} points${cloud.rgb ? ", colour" : ""}, crs ${cloud.crs ? cloud.crs.slice(0, 40) : "none"}${cloud.warnings.length ? `; ${cloud.warnings.join("; ")}` : ""}`);
    const exp = EXPECTED[rel];
    if (!exp) {
      check(false, `${rel}: no laspy reference in this check's table`);
      continue;
    }
    // laspy and this reader compute the same doubles, so the numbers agree to a micrometre at 5 million.
    const okBounds = exp.bounds === null ? n === 0 : exp.bounds.every((v, i) => Math.abs(b[i] - v) <= 1e-6);
    const okFirst = exp.first === null ? n === 0 : exp.first.every((v, i) => Math.abs(cloud.xyz[i] - v) <= 1e-6);
    check(cloud.version === exp.version && n === exp.count, `${rel}: ${exp.version}, ${exp.count} points as laspy reads them`);
    check(okBounds && okFirst, `${rel}: bounds and first point match laspy`);
    check(cls === exp.classSum && ints === exp.intensitySum, `${rel}: classification and intensity sums match laspy`);
    if (exp.rgbMax !== undefined) check(rgbMax === exp.rgbMax, `${rel}: colour scaled to 8 bits, largest channel ${rgbMax} (expected ${exp.rgbMax})`);
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) FAILED`);
if (failures > 0) process.exit(1);
